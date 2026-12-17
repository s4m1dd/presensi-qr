'use strict';
// Tes aturan IP dan radius. Jalankan: npm run test:aturan
const assert = require('assert');
const { rapikanIp, ipDiizinkan } = require('./ip');
const { RADIUS_MIN, RADIUS_MAX, radiusSah, radiusAman, toleransiJarak } = require('./aturan');
const { jarak } = require('./geo');

let lulus = 0;
const cek = (nama, fn) => { fn(); lulus++; process.stdout.write('  ok  ' + nama + '\n'); };

/* ---------- IP ---------- */
cek('normalisasi IPv4-mapped, localhost IPv6, dan port', () => {
  assert.strictEqual(rapikanIp('::ffff:10.20.1.5'), '10.20.1.5');
  assert.strictEqual(rapikanIp('::1'), '127.0.0.1');
  assert.strictEqual(rapikanIp('[::1]:3000'), '127.0.0.1');
  assert.strictEqual(rapikanIp('10.20.1.5:3000'), '10.20.1.5');
  assert.strictEqual(rapikanIp(null), '');
  assert.strictEqual(rapikanIp(undefined), '');
});

cek('awalan jaringan dengan titik akhir cocok', () => {
  const daftar = ['10.20.'];
  assert.ok(ipDiizinkan('10.20.1.5', daftar));
  assert.ok(ipDiizinkan('10.20.9.200', daftar));
  assert.ok(ipDiizinkan('::ffff:10.20.9.200', daftar));
  assert.ok(!ipDiizinkan('10.200.1.5', daftar), '10.200.x tidak boleh cocok dengan 10.20.');
  assert.ok(!ipDiizinkan('110.20.1.5', daftar));
  assert.ok(!ipDiizinkan('', daftar));
});

cek('IP persis, daftar kosong, dan ::1 setara 127.0.0.1', () => {
  assert.ok(ipDiizinkan('103.12.34.56', ['103.12.34.56']));
  assert.ok(!ipDiizinkan('103.12.34.57', ['103.12.34.56']));
  assert.ok(!ipDiizinkan('10.20.1.5', []));
  assert.ok(ipDiizinkan('127.0.0.1', ['::1']));
  assert.ok(ipDiizinkan('103.12.34.56', [' 103.12.34.56 ']), 'spasi di daftar harus diabaikan');
});

/* ---------- Radius ---------- */
cek('batas radius sah 20-1000', () => {
  assert.ok(radiusSah(20));
  assert.ok(radiusSah(1000));
  assert.ok(!radiusSah(19));
  assert.ok(!radiusSah(1001));
  assert.ok(!radiusSah('abc'));
  assert.ok(!radiusSah(NaN));
  assert.strictEqual(RADIUS_MIN, 20);
  assert.strictEqual(RADIUS_MAX, 1000);
});

cek('radius lama/aneh dijepit, bukan menggagalkan sesi', () => {
  assert.strictEqual(radiusAman(5000), 1000);   // pengaturan lama 10-5000
  assert.strictEqual(radiusAman(5), 20);
  assert.strictEqual(radiusAman(100), 100);
  assert.strictEqual(radiusAman(0, 150), 150);  // kosong -> cadangan
  assert.strictEqual(radiusAman(NaN, 100), 100);
  assert.strictEqual(radiusAman('250'), 250);
  assert.strictEqual(radiusAman(null, 80), 80);
});

/* ---------- Toleransi jarak ---------- */
cek('toleransi akurasi dibatasi 50 m per pihak', () => {
  assert.strictEqual(toleransiJarak(5, 40), 45);
  assert.strictEqual(toleransiJarak(null, 40), 40);
  assert.strictEqual(toleransiJarak(10, null), 10);
  assert.strictEqual(toleransiJarak(0, 0), 0);
  assert.strictEqual(toleransiJarak(-3, 40), 40);
  assert.strictEqual(toleransiJarak(80, 90), 100, 'tiap pihak maksimal 50 m');
  assert.strictEqual(toleransiJarak('25', '15'), 40);
});

/* ---------- Haversine tidak boleh NaN ---------- */
cek('jarak selalu angka, termasuk titik antipodal', () => {
  assert.ok(Number.isFinite(jarak(0, 0, 0, 180)));
  assert.ok(Number.isFinite(jarak(10, 20, -10, 200)));
  assert.ok(Number.isFinite(jarak(-90, 0, 90, 180)));
  assert.strictEqual(Math.round(jarak(-6.9932, 110.4203, -6.9932, 110.4203)), 0);
});

console.log('Tes aturan IP & radius lulus: ' + lulus + ' pemeriksaan.');
