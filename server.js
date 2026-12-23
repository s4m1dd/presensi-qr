'use strict';
const express = require('express');
const session = require('express-session');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const QRCode = require('qrcode');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');
const ExcelJS = require('exceljs');
const { jarak } = require('./geo');
const { makeCipher } = require('./transposition');
const { ipDiizinkan, rapikanIp } = require('./ip');
const { radiusSah, radiusAman, toleransiJarak, RADIUS_MIN, RADIUS_MAX } = require('./aturan');

const cipher = makeCipher(cfg.key); // kunci & algoritma hanya ada di server

const db = new DatabaseSync(path.join(__dirname, 'presensi.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, nama TEXT NOT NULL,
  password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('dosen','mahasiswa')));
CREATE TABLE IF NOT EXISTS sesi(
  id INTEGER PRIMARY KEY, dosen_id INTEGER NOT NULL, kelas TEXT NOT NULL, pertemuan INTEGER NOT NULL,
  aktif INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tokens(
  id INTEGER PRIMARY KEY, sesi_id INTEGER NOT NULL, nonce TEXT NOT NULL, exp INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS presensi(
  id INTEGER PRIMARY KEY, sesi_id INTEGER NOT NULL, user_id INTEGER NOT NULL, waktu INTEGER NOT NULL,
  UNIQUE(sesi_id, user_id));
`);
// Migrasi untuk database lama: kolom lokasi pada tabel sesi
{
  const cols = db.prepare('PRAGMA table_info(sesi)').all().map(c => c.name);
  for (const [n, t] of [['lat', 'REAL'], ['lng', 'REAL'], ['radius', 'INTEGER'], ['acc', 'REAL']]) {
    if (!cols.includes(n)) db.exec(`ALTER TABLE sesi ADD COLUMN ${n} ${t}`);
  }
}

{
  const pc = db.prepare('PRAGMA table_info(presensi)').all().map(c => c.name);
  for (const [n, t] of [['ip', 'TEXT'], ['ua', 'TEXT'], ['dev', 'TEXT'], ['lat', 'REAL'], ['lng', 'REAL'], ['acc', 'REAL'], ['jarak', 'REAL']]) {
    if (!pc.includes(n)) db.exec(`ALTER TABLE presensi ADD COLUMN ${n} ${t}`);
  }
}

db.exec(`
CREATE TABLE IF NOT EXISTS peserta(
  id INTEGER PRIMARY KEY, dosen_id INTEGER NOT NULL, kelas TEXT NOT NULL, nim TEXT NOT NULL, nama TEXT NOT NULL,
  UNIQUE(dosen_id, kelas, nim));
CREATE TABLE IF NOT EXISTS kehadiran_manual(
  id INTEGER PRIMARY KEY, sesi_id INTEGER NOT NULL, nim TEXT NOT NULL, nama TEXT,
  status TEXT NOT NULL CHECK(status IN ('hadir','izin','sakit','alpa')), waktu INTEGER NOT NULL,
  UNIQUE(sesi_id, nim));
`);

const clientIp = req => rapikanIp(req.ip);

const app = express();
app.set('trust proxy', cfg.trustProxy);
app.use(express.json({ limit: '300kb' }));
app.use(session({
  secret: cfg.secret, resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 8 * 3600 * 1000 }
}));
app.use('/vendor', express.static(path.join(__dirname, 'node_modules/html5-qrcode')));
app.use(express.static(path.join(__dirname, 'public')));

const now = () => Math.floor(Date.now() / 1000);
const need = role => (req, res, next) => {
  if (!req.session.user) return res.status(401).json({ error: 'Silakan login dulu.' });
  if (role && req.session.user.role !== role) return res.status(403).json({ error: 'Tidak punya akses.' });
  if (req.session.user.role === 'mahasiswa' && db.prepare('SELECT aktif FROM users WHERE id=?').get(req.session.user.id)?.aktif === 0) {
    req.session.destroy(() => {});
    return res.status(401).json({ error: 'Akunmu dinonaktifkan. Hubungi dosen pengampu.' });
  }
  next();
};
const wrap = fn => (req, res) => fn(req, res).catch(e => { console.error(e); res.status(500).json({ error: 'Kesalahan server.' }); });


/* ---------- Log aktivitas & pengaturan ---------- */
db.exec(`
CREATE TABLE IF NOT EXISTS log(
  id INTEGER PRIMARY KEY, waktu INTEGER NOT NULL, dosen_id INTEGER, username TEXT, nama TEXT,
  aksi TEXT NOT NULL, detail TEXT, ip TEXT);
CREATE TRIGGER IF NOT EXISTS log_u BEFORE UPDATE ON log BEGIN SELECT RAISE(ABORT,'log hanya bisa ditambah'); END;
CREATE TRIGGER IF NOT EXISTS log_d BEFORE DELETE ON log BEGIN SELECT RAISE(ABORT,'log hanya bisa ditambah'); END;
CREATE TABLE IF NOT EXISTS pengaturan(dosen_id INTEGER PRIMARY KEY, radius INTEGER, ttl INTEGER, min_hadir INTEGER);
`);
{
  const cu = db.prepare('PRAGMA table_info(users)').all().map(x => x.name);
  if (!cu.includes('aktif')) db.exec('ALTER TABLE users ADD COLUMN aktif INTEGER NOT NULL DEFAULT 1');
  const cl = db.prepare('PRAGMA table_info(log)').all().map(x => x.name);
  if (!cl.includes('kelas')) db.exec('ALTER TABLE log ADD COLUMN kelas TEXT');
}
const atur = id => {
  const r = db.prepare('SELECT * FROM pengaturan WHERE dosen_id=?').get(id) || {};
  return { radius: r.radius || cfg.defaultRadius, ttl: r.ttl || cfg.ttl, minHadir: r.min_hadir || cfg.minHadir };
};
// Dicatat setelah respons terkirim, sehingga handler lain tidak perlu diubah.
app.use('/api', (req, res, next) => {
  const path_ = req.path, awal = req.session.user, json = res.json.bind(res);
  let galat = '', perluLokasi = false;
  res.json = d => { galat = (d && d.error) || ''; perluLokasi = !!(d && d.needLocation); return json(d); };
  res.on('finish', () => {
    try {
      const ok = res.statusCode < 400, m = req.method;
      let aksi, detail = path_;
      if (path_ === '/login' && !ok) { aksi = 'Login gagal'; detail = galat; }
      else if (path_ === '/presensi' && !ok) { if (perluLokasi) return; aksi = 'Presensi ditolak'; detail = galat; }
      else if (!ok) return;
      else if (path_ === '/sesi' && m === 'POST') { aksi = 'Sesi dibuat'; detail = `${String(req.body.kelas).toUpperCase()} pertemuan ${req.body.pertemuan}`; }
      else if (/\/manual(\/|$)/.test(path_)) { aksi = 'Status diubah'; detail = m === 'DELETE' ? `Catatan manual dihapus: ${path_}` : `${path_}: ${req.body.nim} → ${req.body.status}`; }
      else if (/\/peserta\/[^/]+\/reset$/.test(path_)) { aksi = 'Password direset'; detail = decodeURIComponent(path_.split('/')[4]); }
      else if (/\/peserta\/[^/]+\/aktif$/.test(path_)) { aksi = 'Status akun diubah'; detail = decodeURIComponent(path_.split('/')[4]) + ': ' + (req.body.aktif ? 'diaktifkan' : 'dinonaktifkan'); }
      else if (/\/export\./.test(path_)) aksi = 'Ekspor data';
      else if (/\/peserta/.test(path_) && m !== 'GET') aksi = 'Peserta diubah';
      else if (/\/kode$/.test(path_) && m === 'POST') aksi = 'Kode kelas diganti';
      else if (path_ === '/password') { aksi = 'Password diubah'; detail = ''; }
      else return;
      let kelas = res.locals.kelas || null;
      const mk = path_.match(/^\/kelas\/([^/]+)/), ms = path_.match(/^\/sesi\/(\d+)/);
      if (!kelas && mk) kelas = decodeURIComponent(mk[1]).toUpperCase();
      else if (!kelas && path_ === '/sesi' && m === 'POST') kelas = String(req.body.kelas || '').toUpperCase() || null;
      else if (!kelas && ms) kelas = db.prepare('SELECT kelas FROM sesi WHERE id=?').get(+ms[1])?.kelas || null;
      const u = awal || req.session?.user;
      const nim = u ? u.username : String((req.body || {}).username || '').slice(0, 20);
      db.prepare('INSERT INTO log(waktu,dosen_id,username,nama,aksi,detail,ip,kelas) VALUES(?,?,?,?,?,?,?,?)')
        .run(now(), u && u.role === 'dosen' ? u.id : null, nim, u ? u.nama : null, aksi, detail, clientIp(req), kelas);
    } catch (e) { console.error(e); }
  });
  next();
});

// Milik dosen ini, atau kejadian mahasiswa di daftar pesertanya / yang pernah presensi di sesinya.
app.get('/api/log', need('dosen'), (req, res) => {
  const { id, username } = req.session.user;
  res.json(db.prepare(`SELECT waktu,username,nama,aksi,detail,ip,kelas FROM log WHERE dosen_id=?1 OR (dosen_id IS NULL AND (
      username=?2 OR username IN (SELECT nim FROM peserta WHERE dosen_id=?1)
      OR username IN (SELECT u.username FROM presensi p JOIN sesi s ON s.id=p.sesi_id JOIN users u ON u.id=p.user_id WHERE s.dosen_id=?1)))
    ORDER BY id DESC LIMIT 200`).all(id, username));
});
app.get('/api/pengaturan', need('dosen'), (req, res) => res.json({ ...atur(req.session.user.id), nama: req.session.user.nama, username: req.session.user.username, ipFilter: cfg.allowedIps.length > 0 }));
app.post('/api/pengaturan', need('dosen'), (req, res) => {
  const b = req.body || {}, r = +b.radius, t = +b.ttl, h = +b.minHadir;
  if (!(Number.isInteger(r) && radiusSah(r))) return res.status(400).json({ error: `Radius ${RADIUS_MIN}–${RADIUS_MAX} meter.` });
  if (![30, 45, 60].includes(t)) return res.status(400).json({ error: 'Masa berlaku QR: 30, 45, atau 60 detik.' });
  if (!(Number.isInteger(h) && h >= 1 && h <= 100)) return res.status(400).json({ error: 'Batas kehadiran 1–100 persen.' });
  db.prepare('INSERT OR REPLACE INTO pengaturan VALUES(?,?,?,?)').run(req.session.user.id, r, t, h);
  res.json({ ok: true });
});
app.post('/api/password', need(), wrap(async (req, res) => {
  const { lama, baru } = req.body || {}, id = req.session.user.id;
  const u = db.prepare('SELECT password_hash h FROM users WHERE id=?').get(id);
  if (!(await bcrypt.compare(String(lama || ''), u.h))) return res.status(400).json({ error: 'Password saat ini salah.' });
  if (typeof baru !== 'string' || baru.length < 8) return res.status(400).json({ error: 'Password minimal 8 karakter.' });
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await bcrypt.hash(baru, 10), id);
  res.json({ ok: true });
}));

db.exec(`CREATE TABLE IF NOT EXISTS kode_kelas(kode TEXT PRIMARY KEY, dosen_id INTEGER NOT NULL, kelas TEXT NOT NULL, UNIQUE(dosen_id, kelas));`);
{
  const c = db.prepare('PRAGMA table_info(sesi)').all().map(x => x.name);
  for (const n of ['matkul', 'ruangan']) if (!c.includes(n)) db.exec(`ALTER TABLE sesi ADD COLUMN ${n} TEXT`);
}

/* ---------- Akun ---------- */
app.post('/api/register', wrap(async (req, res) => {
  const { username, nama, password, role, kode } = req.body || {};
  if (!/^[A-Za-z0-9_.-]{3,20}$/.test(username || '')) return res.status(400).json({ error: 'Username/NIM 3-20 karakter (huruf, angka, _ . -).' });
  if (!nama || nama.trim().length < 2 || nama.length > 60) return res.status(400).json({ error: 'Nama tidak valid.' });
  if (!password || password.length < 8) return res.status(400).json({ error: 'Password minimal 8 karakter.' });
  if (!['dosen', 'mahasiswa'].includes(role)) return res.status(400).json({ error: 'Role tidak valid.' });
  if (role === 'dosen' && kode !== cfg.dosenCode) return res.status(403).json({ error: 'Kode dosen salah.' });
  const kk = role === 'mahasiswa' ? db.prepare('SELECT * FROM kode_kelas WHERE kode=?').get(String(kode || '').trim().toUpperCase()) : null;
  if (role === 'mahasiswa' && !kk) return res.status(403).json({ error: 'Kode aktivasi kelas salah.' });
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) return res.status(409).json({ error: 'Username/NIM sudah terdaftar.' });
  const hash = await bcrypt.hash(password, 10);
  db.prepare('INSERT INTO users(username,nama,password_hash,role) VALUES(?,?,?,?)').run(username, nama.trim(), hash, role);
  // Hanya ditambahkan bila kelas sudah punya daftar; daftar kosong berarti kelas masih terbuka.
  if (kk && db.prepare('SELECT 1 FROM peserta WHERE dosen_id=? AND kelas=?').get(kk.dosen_id, kk.kelas)) {
    db.prepare('INSERT OR IGNORE INTO peserta(dosen_id,kelas,nim,nama) VALUES(?,?,?,?)').run(kk.dosen_id, kk.kelas, username, nama.trim());
  }
  res.json({ ok: true });
}));

app.post('/api/login', wrap(async (req, res) => {
  const { username, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(String(username || ''));
  if (!u || !(await bcrypt.compare(String(password || ''), u.password_hash))) return res.status(401).json({ error: 'Username atau password salah.' });
  if (u.aktif === 0) return res.status(403).json({ error: 'Akun dinonaktifkan. Hubungi dosen pengampu.' });
  req.session.user = { id: u.id, username: u.username, nama: u.nama, role: u.role };
  res.json(req.session.user);
}));
app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get('/api/me', need(), (req, res) => res.json(req.session.user));
app.get('/api/config', need('dosen'), (req, res) => res.json({ requireLocation: cfg.requireLocation, defaultRadius: atur(req.session.user.id).radius, ttl: atur(req.session.user.id).ttl, ipFilter: cfg.allowedIps.length > 0 }));

/* ---------- Dosen ---------- */ //1. dosen membuat sesi, menampilkan rekap, mengubah status peserta, dll.
app.post('/api/sesi', need('dosen'), (req, res) => {
  const kelas = String((req.body || {}).kelas || '').trim().toUpperCase();
  const pert = parseInt((req.body || {}).pertemuan, 10);
  if (!/^[A-Z0-9 _-]{1,20}$/.test(kelas) || !(pert > 0 && pert < 100)) return res.status(400).json({ error: 'Kelas atau pertemuan tidak valid.' });
  const b = req.body || {};
  let lat = null, lng = null, radius = null, acc = null;
  if (cfg.requireLocation && (b.lat == null || b.lat === '')) return res.status(400).json({ error: 'Lokasi kelas wajib diatur. Izinkan akses lokasi di browser dosen.' });
  if (b.lat != null && b.lat !== '') {
    if (b.lng == null || b.lng === '') return res.status(400).json({ error: 'Koordinat lokasi tidak lengkap. Izinkan akses lokasi di browser dosen.' });
    lat = Number(b.lat); lng = Number(b.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !(lat >= -90 && lat <= 90) || !(lng >= -180 && lng <= 180)) {
      return res.status(400).json({ error: 'Koordinat lokasi tidak valid.' });
    }
    // Jangan gagal hanya karena pengaturan radius lama/aneh: jepit ke batas yang sah.
    radius = radiusAman(Number(b.radius) || atur(req.session.user.id).radius);
    // Akurasi GPS dosen: dipakai sebagai toleransi karena titik acuan pun bisa meleset.
    const a = Number(b.acc);
    acc = Number.isFinite(a) && a >= 0 ? Math.min(a, 99999) : null;
  }
  const r = db.prepare('INSERT INTO sesi(dosen_id,kelas,pertemuan,created_at,lat,lng,radius,acc,matkul,ruangan) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(req.session.user.id, kelas, pert, now(), lat, lng, radius, acc, String(b.matkul || '').trim().slice(0, 60), String(b.ruangan || '').trim().slice(0, 40));
  res.json({ id: Number(r.lastInsertRowid) });
});

app.get('/api/sesi', need('dosen'), (req, res) => {
  res.json(db.prepare(`SELECT s.id,s.kelas,s.pertemuan,s.aktif,s.created_at,s.lat IS NOT NULL AS lokasi,
    (SELECT COUNT(*) FROM presensi p WHERE p.sesi_id=s.id) AS jumlah
    FROM sesi s WHERE dosen_id=? ORDER BY s.id DESC LIMIT 50`).all(req.session.user.id));
});

function ownSesi(req, res) {
  const s = db.prepare('SELECT * FROM sesi WHERE id=? AND dosen_id=?').get(parseInt(req.params.id, 10), req.session.user.id);
  if (!s) res.status(404).json({ error: 'Sesi tidak ditemukan.' });
  return s;
}
// 2. Server membuat token qr
app.get('/api/sesi/:id/qr', need('dosen'), wrap(async (req, res) => {
  const s = ownSesi(req, res); if (!s) return;
  if (!s.aktif) return res.status(400).json({ error: 'Sesi sudah dihentikan.' });
  const { ttl } = atur(req.session.user.id);
  const exp = now() + ttl;
  const nonce = crypto.randomBytes(4).toString('hex').toUpperCase();
  db.prepare('INSERT INTO tokens(sesi_id,nonce,exp) VALUES(?,?,?)').run(s.id, nonce, exp);
  db.prepare('DELETE FROM tokens WHERE exp < ?').run(now() - 120);

  //4. chipertext diubah menjadi QR code, lalu dikirim ke dosen. Klien mahasiswa akan memindai QR code ini.
  const plain = `${s.id}|${exp.toString(36).toUpperCase()}|${nonce}#`;
  const ct = cipher.encrypt(plain);
  const out = { dataUrl: await QRCode.toDataURL(ct, { width: 320, margin: 2 }), exp, ttl };
  if (cfg.showDebug) { out.plain = plain; out.cipher = ct; }
  res.json(out);
}));

app.post('/api/sesi/:id/stop', need('dosen'), (req, res) => {
  const s = ownSesi(req, res); if (!s) return;
  db.prepare('UPDATE sesi SET aktif=0 WHERE id=?').run(s.id);
  res.json({ ok: true });
});

function ringkasUA(ua = '') {
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '?';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '?';
  return os + ' / ' + br;
}
function rekapRows(id) {
  const rows = db.prepare(`SELECT u.username AS nim, u.nama, p.waktu, p.ip, p.ua, p.dev, p.acc, p.jarak FROM presensi p
    JOIN users u ON u.id=p.user_id WHERE p.sesi_id=? ORDER BY p.waktu`).all(id);
  const byDev = {}, byIp = {};
  rows.forEach(r => {
    if (r.dev) (byDev[r.dev] ||= []).push(r.nim);
    if (r.ip) (byIp[r.ip] ||= []).push(r.nim);
  });
  return rows.map(r => {
    const flags = [];
    if (r.dev && byDev[r.dev].length > 1) flags.push({ lv: 'warn', t: 'Perangkat sama dengan ' + byDev[r.dev].filter(n => n !== r.nim).join(', ') });
    if (r.acc != null && r.acc <= 1) flags.push({ lv: 'warn', t: 'Akurasi lokasi tidak wajar (' + r.acc + ' m), kemungkinan lokasi palsu' });
    if (r.ip && byIp[r.ip].length > 1) flags.push({ lv: 'info', t: 'IP sama dengan ' + (byIp[r.ip].length - 1) + ' akun lain' });
    return { nim: r.nim, nama: r.nama, waktu: r.waktu, ip: r.ip || '', perangkat: ringkasUA(r.ua || ''), jarak: r.jarak == null ? null : Math.round(r.jarak), flags };
  });
}

const K = x => String(x).toUpperCase();
const STATUS = ['hadir', 'izin', 'sakit', 'alpa'];
const PRIO = { hadir: 4, izin: 3, sakit: 2, alpa: 1 };
const KELAS_RE = /^[A-Z0-9 _-]{1,20}$/;

function namaDari(dosenId, kelas, nim) {
  const p = db.prepare('SELECT nama FROM peserta WHERE dosen_id=? AND kelas=? AND nim=?').get(dosenId, kelas, nim);
  if (p) return p.nama;
  const u = db.prepare("SELECT nama FROM users WHERE UPPER(username)=? AND role='mahasiswa'").get(nim);
  return u ? u.nama : null;
}

function sesiData(s) {
  const man = new Map(db.prepare('SELECT nim,nama,status,waktu FROM kehadiran_manual WHERE sesi_id=?').all(s.id).map(m => [K(m.nim), m]));
  const rows = rekapRows(s.id).map(r => {
    const m = man.get(K(r.nim)); man.delete(K(r.nim));
    return { ...r, status: m ? m.status : 'hadir', manual: !!m };
  });
  for (const m of man.values()) {
    rows.push({ nim: m.nim, nama: m.nama || '', waktu: m.waktu, ip: '', perangkat: '', jarak: null, flags: [], status: m.status, manual: true });
  }
  rows.sort((a, b) => a.waktu - b.waktu);
  const peserta = db.prepare('SELECT nim,nama FROM peserta WHERE dosen_id=? AND kelas=? ORDER BY nim').all(s.dosen_id, s.kelas);
  const nm = new Map(peserta.map(p => [K(p.nim), p.nama]));
  rows.forEach(r => { if (nm.has(K(r.nim))) r.nama = nm.get(K(r.nim)); }); // utamakan nama dari daftar peserta
  const have = new Set(rows.map(r => K(r.nim)));
  return { sesi: s, rows, belum: peserta.filter(p => !have.has(K(p.nim))), adaPeserta: peserta.length > 0 };
}

app.get('/api/sesi/:id/rekap', need('dosen'), (req, res) => {
  const s = ownSesi(req, res); if (!s) return;
  res.json(sesiData(s));
});

app.get('/api/sesi/:id/export.csv', need('dosen'), (req, res) => {
  const s = ownSesi(req, res); if (!s) return;
  const d = sesiData(s);
  const cell = v => { v = String(v); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  const lines = ['NIM,Nama,Status,Sumber,Waktu,Kelas,Pertemuan,IP,Perangkat,Jarak (m),Catatan']
    .concat(d.rows.map(r => [cell(r.nim), cell(r.nama), cell(r.status), cell(r.manual ? 'Manual' : 'QR'),
      cell(new Date(r.waktu * 1000).toLocaleString('id-ID')), cell(s.kelas), s.pertemuan, cell(r.ip), cell(r.perangkat),
      r.jarak == null ? '' : r.jarak, cell(r.flags.map(f => f.t).join('; '))].join(',')))
    .concat(d.belum.map(p => [cell(p.nim), cell(p.nama), cell('alpa'), cell('Belum presensi'), '', cell(s.kelas), s.pertemuan, '', '', '', ''].join(',')));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="rekap-${s.kelas}-pert${s.pertemuan}.csv"` });
  res.send('\ufeff' + lines.join('\n'));
});

/* ---------- Presensi manual oleh dosen ---------- */
app.post('/api/sesi/:id/manual', need('dosen'), (req, res) => {
  const s = ownSesi(req, res); if (!s) return;
  const nim = K((req.body || {}).nim || '').trim(), st = (req.body || {}).status;
  if (!/^[A-Z0-9_.-]{3,20}$/.test(nim) || !STATUS.includes(st)) return res.status(400).json({ error: 'NIM atau status tidak valid.' });
  const nama = namaDari(s.dosen_id, s.kelas, nim);
  if (!nama) return res.status(404).json({ error: 'NIM tidak ditemukan di daftar peserta maupun akun mahasiswa. Impor daftar peserta dulu.' });
  db.prepare(`INSERT INTO kehadiran_manual(sesi_id,nim,nama,status,waktu) VALUES(?,?,?,?,?)
    ON CONFLICT(sesi_id,nim) DO UPDATE SET status=excluded.status, waktu=excluded.waktu`).run(s.id, nim, nama, st, now());
  res.json({ ok: true });
});
app.delete('/api/sesi/:id/manual/:nim', need('dosen'), (req, res) => {
  const s = ownSesi(req, res); if (!s) return;
  db.prepare('DELETE FROM kehadiran_manual WHERE sesi_id=? AND nim=?').run(s.id, K(req.params.nim));
  res.json({ ok: true });
});

/* ---------- Daftar peserta kelas ---------- */
function parsePeserta(text) {
  const out = [], bad = [];
  String(text || '').replace(/^\ufeff/, '').split(/\r?\n/).forEach((line, i) => {
    line = line.trim(); if (!line) return;
    const m = line.match(/^([^;,\t]+)[;,\t](.+)$/);
    const nim = m ? m[1].trim().replace(/^"|"$/g, '') : '';
    const nama = m ? m[2].trim().replace(/^"|"$/g, '').trim() : '';
    if (i === 0 && /^(nim|npm|username)$/i.test(nim)) return; // baris judul
    if (!/^[A-Za-z0-9_.-]{3,20}$/.test(nim) || nama.length < 2 || nama.length > 60) { bad.push('Baris ' + (i + 1) + ': ' + line.slice(0, 40)); return; }
    out.push({ nim: K(nim), nama });
  });
  return { out, bad };
}
function kelasParam(req, res) {
  const k = String(req.params.kelas || '').toUpperCase();
  if (!KELAS_RE.test(k)) { res.status(400).json({ error: 'Kelas tidak valid.' }); return null; }
  return k;
}
app.post('/api/kelas/:kelas/peserta', need('dosen'), wrap(async (req, res) => {
  const k = kelasParam(req, res); if (!k) return;
  const b = req.body || {}, did = req.session.user.id;
  const { out, bad } = parsePeserta(b.csv);
  if (!out.length) return res.status(400).json({ error: 'Tidak ada baris valid. Format per baris: NIM,Nama', dilewati: bad });
  if (out.length > 500) return res.status(400).json({ error: 'Maksimal 500 peserta per impor.' });
  db.exec('BEGIN');
  try {
    if (b.mode === 'ganti') db.prepare('DELETE FROM peserta WHERE dosen_id=? AND kelas=?').run(did, k);
    const st = db.prepare(`INSERT INTO peserta(dosen_id,kelas,nim,nama) VALUES(?,?,?,?)
      ON CONFLICT(dosen_id,kelas,nim) DO UPDATE SET nama=excluded.nama`);
    out.forEach(p => st.run(did, k, p.nim, p.nama));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  const total = db.prepare('SELECT COUNT(*) AS n FROM peserta WHERE dosen_id=? AND kelas=?').get(did, k).n;
  res.json({ ok: true, diimpor: out.length, dilewati: bad, total });
}));
app.get('/api/kelas/:kelas/kode', need('dosen'), (req, res) => {
  const k = kelasParam(req, res); if (!k) return;
  const id = req.session.user.id;
  db.prepare('INSERT OR IGNORE INTO kode_kelas VALUES(?,?,?)').run(crypto.randomBytes(4).toString('hex').toUpperCase(), id, k);
  res.json({ kode: db.prepare('SELECT kode FROM kode_kelas WHERE dosen_id=? AND kelas=?').get(id, k).kode });
});

app.post('/api/kelas/:kelas/kode', need('dosen'), (req, res) => {
  const k = kelasParam(req, res); if (!k) return;
  const kode = crypto.randomBytes(4).toString('hex').toUpperCase();
  // Satu baris per kelas: kode lama langsung tidak berlaku.
  db.prepare('INSERT OR REPLACE INTO kode_kelas VALUES(?,?,?)').run(kode, req.session.user.id, k);
  res.json({ kode });
});

app.post('/api/gabung', need('mahasiswa'), (req, res) => {
  const { username, nama } = req.session.user;
  const kk = db.prepare('SELECT * FROM kode_kelas WHERE kode=?').get(String((req.body || {}).kode || '').trim().toUpperCase());
  if (!kk) return res.status(400).json({ error: 'Kode aktivasi kelas salah.' });
  const ada = db.prepare('SELECT nim FROM peserta WHERE dosen_id=? AND kelas=?').all(kk.dosen_id, kk.kelas);
  if (!ada.length) return res.json({ pesan: `Kelas ${kk.kelas} tidak membatasi peserta, kamu bisa langsung scan QR.` });
  if (ada.some(p => K(p.nim) === K(username))) return res.json({ pesan: `Kamu sudah terdaftar di kelas ${kk.kelas}.` });
  db.prepare('INSERT INTO peserta(dosen_id,kelas,nim,nama) VALUES(?,?,?,?)').run(kk.dosen_id, kk.kelas, username, nama);
  res.json({ pesan: `Berhasil bergabung ke kelas ${kk.kelas}.` });
});

app.get('/api/kelas/:kelas/peserta', need('dosen'), (req, res) => {
  const k = kelasParam(req, res); if (!k) return;
  const akun = new Map(db.prepare("SELECT username,aktif FROM users WHERE role='mahasiswa'").all().map(u => [K(u.username), u.aktif !== 0]));
  res.json(db.prepare('SELECT nim,nama FROM peserta WHERE dosen_id=? AND kelas=? ORDER BY nim').all(req.session.user.id, k)
    .map(p => ({ ...p, akun: akun.has(K(p.nim)), aktif: akun.get(K(p.nim)) !== false })));
});
app.delete('/api/kelas/:kelas/peserta/:nim', need('dosen'), (req, res) => {
  const k = kelasParam(req, res); if (!k) return;
  db.prepare('DELETE FROM peserta WHERE dosen_id=? AND kelas=? AND nim=?').run(req.session.user.id, k, K(req.params.nim));
  res.json({ ok: true });
});

// Akun mahasiswa hanya boleh diubah dosen yang memiliki mahasiswa itu di daftar pesertanya.
function akunPeserta(req, res) {
  const k = kelasParam(req, res); if (!k) return null;
  const nim = K(req.params.nim);
  if (!db.prepare('SELECT 1 FROM peserta WHERE dosen_id=? AND kelas=? AND nim=?').get(req.session.user.id, k, nim)) {
    res.status(404).json({ error: 'Mahasiswa tidak ada di daftar peserta kelas ini.' }); return null;
  }
  const u = db.prepare("SELECT id FROM users WHERE role='mahasiswa' AND UPPER(username)=?").get(nim);
  if (!u) { res.status(404).json({ error: 'Mahasiswa ini belum punya akun.' }); return null; }
  return u;
}
app.post('/api/kelas/:kelas/peserta/:nim/reset', need('dosen'), wrap(async (req, res) => {
  const u = akunPeserta(req, res); if (!u) return;
  const sandi = crypto.randomBytes(5).toString('hex');
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await bcrypt.hash(sandi, 10), u.id);
  res.set('Cache-Control', 'no-store').json({ sandi });
}));
app.post('/api/kelas/:kelas/peserta/:nim/aktif', need('dosen'), (req, res) => {
  const u = akunPeserta(req, res); if (!u) return;
  db.prepare('UPDATE users SET aktif=? WHERE id=?').run((req.body || {}).aktif ? 1 : 0, u.id);
  res.json({ ok: true });
});

/* ---------- Rekap per kelas ---------- */
function kelasRekap(dosenId, kelas) {
  const pertemuan = db.prepare('SELECT DISTINCT pertemuan FROM sesi WHERE dosen_id=? AND kelas=? ORDER BY pertemuan')
    .all(dosenId, kelas).map(r => r.pertemuan);
  const pertOf = new Map(db.prepare('SELECT id,pertemuan FROM sesi WHERE dosen_id=? AND kelas=?').all(dosenId, kelas).map(r => [r.id, r.pertemuan]));
  const people = new Map();
  const get = (nim, nama) => {
    const key = K(nim);
    if (!people.has(key)) people.set(key, { nim, nama: nama || '', st: new Map() });
    const p = people.get(key); if (nama && !p.nama) p.nama = nama; return p;
  };
  const peserta = db.prepare('SELECT nim,nama FROM peserta WHERE dosen_id=? AND kelas=? ORDER BY nim').all(dosenId, kelas);
  peserta.forEach(p => get(p.nim, p.nama));
  db.prepare(`SELECT u.username AS nim, u.nama, p.sesi_id FROM presensi p JOIN sesi s ON s.id=p.sesi_id
    JOIN users u ON u.id=p.user_id WHERE s.dosen_id=? AND s.kelas=?`).all(dosenId, kelas)
    .forEach(r => get(r.nim, r.nama).st.set(r.sesi_id, 'hadir'));
  db.prepare(`SELECT m.nim, m.nama, m.status, m.sesi_id FROM kehadiran_manual m JOIN sesi s ON s.id=m.sesi_id
    WHERE s.dosen_id=? AND s.kelas=?`).all(dosenId, kelas)
    .forEach(r => get(r.nim, r.nama).st.set(r.sesi_id, r.status)); // catatan dosen menimpa hasil scan QR
  const rows = [...people.values()].sort((a, b) => K(a.nim).localeCompare(K(b.nim))).map(p => {
    const status = pertemuan.map(pt => {
      let best = 'alpa';
      for (const [sid, st] of p.st) if (pertOf.get(sid) === pt && PRIO[st] > PRIO[best]) best = st;
      return best;
    });
    const c = { hadir: 0, izin: 0, sakit: 0, alpa: 0 };
    status.forEach(x => c[x]++);
    return { nim: p.nim, nama: p.nama, status, ...c, persen: pertemuan.length ? Math.round((c.hadir / pertemuan.length) * 100) : 0 };
  });
  return { kelas, pertemuan, rows, min: atur(dosenId).minHadir, adaPeserta: peserta.length > 0 };
}
app.get('/api/kelas', need('dosen'), (req, res) => {
  const id = req.session.user.id;
  res.json(db.prepare('SELECT kelas FROM sesi WHERE dosen_id=? UNION SELECT kelas FROM peserta WHERE dosen_id=? ORDER BY kelas').all(id, id).map(r => r.kelas));
});
app.get('/api/kelas/:kelas/rekap', need('dosen'), (req, res) => {
  const k = kelasParam(req, res); if (!k) return;
  res.json(kelasRekap(req.session.user.id, k));
});
app.get('/api/kelas/:kelas/export.xlsx', need('dosen'), wrap(async (req, res) => {
  const k = kelasParam(req, res); if (!k) return;
  const d = kelasRekap(req.session.user.id, k);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(('Rekap ' + k).replace(/[\\/*?:\[\]]/g, '').slice(0, 31));
  ws.columns = [
    { header: 'NIM', key: 'nim', width: 14 }, { header: 'Nama', key: 'nama', width: 28 },
    ...d.pertemuan.map(p => ({ header: 'P' + p, key: 'p' + p, width: 6 })),
    { header: 'Hadir', key: 'hadir', width: 8 }, { header: 'Izin', key: 'izin', width: 8 },
    { header: 'Sakit', key: 'sakit', width: 8 }, { header: 'Alpa', key: 'alpa', width: 8 },
    { header: 'Persen (%)', key: 'persen', width: 12 }
  ];
  d.rows.forEach(r => {
    const row = { nim: r.nim, nama: r.nama, hadir: r.hadir, izin: r.izin, sakit: r.sakit, alpa: r.alpa, persen: r.persen };
    d.pertemuan.forEach((p, i) => { row['p' + p] = r.status[i][0].toUpperCase(); });
    const added = ws.addRow(row);
    if (r.persen < d.min) added.getCell('persen').font = { color: { argb: 'FFB91C1C' }, bold: true };
  });
  const head = ws.getRow(1);
  head.font = { bold: true };
  head.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E7FF' } }; });
  ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 2 }];
  res.set({
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="kehadiran-${k.replace(/ /g, '_')}.xlsx"`
  });
  await wb.xlsx.write(res);
  res.end();
}));

//6. server mendekripsi dan mevalidasi QR code yang dipindai mahasiswa, lalu mencatat presensi mahasiswa di database.
/* ---------- Mahasiswa ---------- */
app.post('/api/presensi', need('mahasiswa'), (req, res) => {
  const bad = msg => res.status(400).json({ error: msg });
  const c = String((req.body || {}).cipher || '').trim();
  if (!c || c.length > 200) return bad('QR tidak valid.');
  let plain;
  try { plain = cipher.decrypt(c); } catch (e) { return bad('QR tidak valid: bukan QR dari sistem ini.'); }
  const end = plain.indexOf('#');
  const parts = end < 0 ? [] : plain.slice(0, end).split('|');
  if (parts.length !== 3) return bad('QR tidak valid: bukan QR dari sistem ini.');
  const sesiId = parseInt(parts[0], 10), exp = parseInt(parts[1], 36), nonce = parts[2];
  const tok = db.prepare('SELECT 1 FROM tokens WHERE sesi_id=? AND nonce=? AND exp=?').get(sesiId, nonce, exp);
  if (!tok) return bad('QR tidak dikenali.');
  if (now() > exp + cfg.grace) return bad('QR kedaluwarsa. Scan QR yang terbaru.');
  const s = db.prepare('SELECT * FROM sesi WHERE id=?').get(sesiId);
  if (s) res.locals.kelas = s.kelas;
  if (!s || !s.aktif) return bad('Sesi presensi sudah ditutup.');
  const uname = req.session.user.username.toUpperCase();
  if (db.prepare('SELECT 1 FROM peserta WHERE dosen_id=? AND kelas=? LIMIT 1').get(s.dosen_id, s.kelas)
      && !db.prepare('SELECT 1 FROM peserta WHERE dosen_id=? AND kelas=? AND nim=?').get(s.dosen_id, s.kelas, uname)) {
    return bad('Kamu tidak terdaftar sebagai peserta kelas ' + s.kelas + '. Hubungi dosen.');
  }
  const man = db.prepare('SELECT status FROM kehadiran_manual WHERE sesi_id=? AND nim=?').get(s.id, uname);
  if (man) return res.status(409).json({ error: 'Kehadiranmu sudah dicatat dosen sebagai ' + man.status + '.' });
  const b = req.body || {};
  const ip = clientIp(req);
  if (cfg.allowedIps.length && !ipDiizinkan(ip, cfg.allowedIps)) {
    return bad('Presensi hanya dapat dilakukan dari jaringan kampus.');
  }
  let la = null, ln = null, accRaw = null, dist = null;
  if (s.lat != null) {
    if (b.lat == null || b.lat === '' || b.lng == null || b.lng === '') {
      return res.status(400).json({ error: 'Presensi ini memakai pembatasan lokasi. Izinkan akses lokasi di browser.', needLocation: true });
    }
    la = Number(b.lat); ln = Number(b.lng); accRaw = Number(b.acc);
    if (!Number.isFinite(la) || !Number.isFinite(ln) || la < -90 || la > 90 || ln < -180 || ln > 180) {
      return bad('Koordinat lokasi tidak valid.');
    }
    accRaw = Number.isFinite(accRaw) && accRaw >= 0 ? Math.min(accRaw, 99999) : null;
    dist = jarak(s.lat, s.lng, la, ln);
    if (!Number.isFinite(dist)) return bad('Koordinat lokasi tidak valid.');
    // Toleransi jarak: akurasi GPS mahasiswa + akurasi GPS dosen + 10 m (untuk mengantisipasi perbedaan titik acuan).
    const toleransi = toleransiJarak(accRaw, s.acc);
    if (dist > s.radius + toleransi) return bad(`Kamu berada sekitar ${Math.round(dist)} m dari lokasi kelas (batas ${s.radius} m).`);
  }
  const dev = /^[A-Za-z0-9-]{8,64}$/.test(String(b.dev || '')) ? String(b.dev) : null;
  try {
    db.prepare('INSERT INTO presensi(sesi_id,user_id,waktu,ip,ua,dev,lat,lng,acc,jarak) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(s.id, req.session.user.id, now(), ip, String(req.get('user-agent') || '').slice(0, 300), dev, la, ln, accRaw, dist);
  } catch (e) {
    // Hanya pelanggaran UNIQUE(sesi_id,user_id) yang berarti sudah presensi.
    if (e && e.errcode === 2067) return res.status(409).json({ error: 'Kamu sudah presensi di pertemuan ini.' });
    console.error(e);
    return res.status(500).json({ error: 'Kesalahan server.' });
  }
  res.json({ ok: true, kelas: s.kelas, pertemuan: s.pertemuan });
});

app.get('/api/riwayat', need('mahasiswa'), (req, res) => {
  res.json(db.prepare(`SELECT s.kelas,s.pertemuan,p.waktu FROM presensi p JOIN sesi s ON s.id=p.sesi_id
    WHERE p.user_id=? ORDER BY p.waktu DESC LIMIT 100`).all(req.session.user.id));
});

/* Ringkasan kehadiran mahasiswa: aturan status sama dengan rekap kelas
   (catatan dosen menimpa scan QR; pertemuan di kelas terdaftar yang sudah selesai dan tak tercatat = alpa). */
app.get('/api/saya', need('mahasiswa'), (req, res) => {
  const u = req.session.user, nim = K(u.username);
  const perSesi = new Map(); // sesi_id -> { status, waktu }
  db.prepare('SELECT sesi_id,waktu FROM presensi WHERE user_id=?').all(u.id)
    .forEach(r => perSesi.set(r.sesi_id, { status: 'hadir', waktu: r.waktu }));
  db.prepare('SELECT sesi_id,status,waktu FROM kehadiran_manual WHERE UPPER(nim)=?').all(nim)
    .forEach(r => perSesi.set(r.sesi_id, { status: r.status, waktu: r.waktu }));
  const per = new Map(); // dosen|kelas|pertemuan -> status terbaik
  const put = (s, st, waktu) => {
    const key = s.dosen_id + '|' + s.kelas + '|' + s.pertemuan, cur = per.get(key);
    if (!cur || PRIO[st] > PRIO[cur.status]) per.set(key, { kelas: s.kelas, pertemuan: s.pertemuan, status: st, waktu });
  };
  const sesiOf = db.prepare('SELECT id,dosen_id,kelas,pertemuan,created_at,aktif FROM sesi WHERE id=?');
  for (const [sid, v] of perSesi) { const s = sesiOf.get(sid); if (s) put(s, v.status, v.waktu); }
  const kelasSaya = db.prepare('SELECT dosen_id,kelas FROM peserta WHERE UPPER(nim)=?').all(nim);
  const selesai = db.prepare('SELECT id,dosen_id,kelas,pertemuan,created_at FROM sesi WHERE dosen_id=? AND kelas=? AND aktif=0');
  for (const k of kelasSaya) for (const s of selesai.all(k.dosen_id, k.kelas)) put(s, 'alpa', s.created_at);
  const riwayat = [...per.values()].sort((a, b) => b.waktu - a.waktu).slice(0, 100);
  const stats = { hadir: 0, izin: 0, sakit: 0, alpa: 0 };
  per.forEach(v => stats[v.status]++);
  res.json({ username: u.username, nama: u.nama, stats, riwayat });
});

/* Ringkasan dashboard dosen: sesi berjalan, kelas, dan kehadiran minggu ini (Senin-Minggu, WIB). */
app.get('/api/dashboard', need('dosen'), (req, res) => {
  const did = req.session.user.id, t = now(), WIB = 7 * 3600;
  const hari = Math.floor((t + WIB) / 86400);
  const weekStart = (hari - (hari + 3) % 7) * 86400 - WIB; // Senin 00:00 WIB
  const semua = db.prepare('SELECT * FROM sesi WHERE dosen_id=? ORDER BY id DESC').all(did);
  const info = new Map();
  const hitung = s => {
    if (!info.has(s.id)) {
      const d = sesiData(s);
      info.set(s.id, { hadir: d.rows.filter(r => r.status === 'hadir').length, total: d.rows.length + d.belum.length,
        warn: d.rows.filter(r => r.flags.some(f => f.lv === 'warn')).length, adaPeserta: d.adaPeserta });
    }
    return info.get(s.id);
  };
  const kelasNames = db.prepare('SELECT kelas FROM sesi WHERE dosen_id=? UNION SELECT kelas FROM peserta WHERE dosen_id=? ORDER BY kelas').all(did, did).map(r => r.kelas);
  const rekap = new Map(kelasNames.map(k => [k, kelasRekap(did, k)]));
  const minggu = semua.filter(s => s.created_at >= weekStart);
  let hadirM = 0, denM = 0, warnM = 0;
  const perKelasM = new Map();
  minggu.forEach(s => {
    const i = hitung(s), orang = rekap.get(s.kelas).rows.length;
    hadirM += i.hadir; denM += orang; warnM += i.warn;
    const a = perKelasM.get(s.kelas) || { h: 0, d: 0 }; a.h += i.hadir; a.d += orang; perKelasM.set(s.kelas, a);
  });
  const pct = (h, d) => d > 0 ? Math.round(h / d * 100) : null;
  res.json({
    nama: req.session.user.nama, min: atur(req.session.user.id).minHadir,
    minggu: {
      persen: pct(hadirM, denM), hadir: hadirM, perluDiperiksa: warnM, sesi: minggu.length,
      hari: ['S', 'S', 'R', 'K', 'J', 'S', 'M'].map((l, i) => {
        const a = weekStart + i * 86400;
        return { label: l, ada: semua.some(s => s.created_at >= a && s.created_at < a + 86400), hariIni: t >= a && t < a + 86400 };
      })
    },
    aktif: semua.filter(s => s.aktif).map(s => ({ id: s.id, kelas: s.kelas, pertemuan: s.pertemuan, matkul: s.matkul, ruangan: s.ruangan, created_at: s.created_at,
      lokasi: s.lat != null, radius: s.radius, ...hitung(s) })),
    kelas: kelasNames.map(k => {
      const r = rekap.get(k), pm = perKelasM.get(k);
      return { kelas: k, mahasiswa: r.rows.length, adaPeserta: r.adaPeserta,
        persen: r.rows.length ? Math.round(r.rows.reduce((a, x) => a + x.persen, 0) / r.rows.length) : null,
        pertemuan: r.pertemuan.length ? Math.max(...r.pertemuan) : 0,
        aktif: semua.some(s => s.kelas === k && s.aktif), mingguPersen: pm ? pct(pm.h, pm.d) : null };
    })
  });
});

app.listen(cfg.port, () => {
  console.log(`Presensi QR berjalan di http://localhost:${cfg.port}`);
  console.log(`Transposisi Kolom, kunci: ${cfg.key} | Kode daftar dosen: ${cfg.dosenCode}`);
});
