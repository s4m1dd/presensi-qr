// Semua pengaturan bisa diubah lewat environment variable.
// Contoh: KEY=SEMARANG npm start
module.exports = {
  port: +process.env.PORT || 3000,
  key: (process.env.KEY || 'UPGRIS').toUpperCase(),       // kata kunci transposisi kolom (huruf A-Z)
  ttl: +process.env.QR_TTL || 45,                         // masa berlaku QR (detik)
  defaultRadius: +process.env.RADIUS || 100,             // radius lokasi default (meter)
  minHadir: +process.env.MIN_HADIR || 75,                 // batas minimal kehadiran (persen)
  grace: +process.env.GRACE || 10,                        // toleransi keterlambatan scan (detik)
  requireLocation: process.env.REQUIRE_LOCATION !== 'false', // sesi wajib memakai pembatasan lokasi
  // Daftar IP/awalan IP yang diizinkan, pisahkan koma. Contoh: 10.20.,103.12.34.56  (awalan diakhiri titik)
  allowedIps: (process.env.ALLOWED_IPS || '').split(',').map(x => x.trim()).filter(Boolean),
  // Jumlah hop proxy yang dipercaya saat membaca IP asli (X-Forwarded-For).
  // true = 1 hop (ngrok/nginx tunggal). Jangan "percaya semua": header bisa dipalsukan klien.
  // Bisa juga angka: 2 bila ada Cloudflare + nginx.
  trustProxy: (() => {
    const v = String(process.env.TRUST_PROXY || '').trim().toLowerCase();
    if (!v || v === 'false' || v === '0') return false;
    if (v === 'true') return 1;
    if (/^\d+$/.test(v)) return +v;
    return false;
  })(),
  dosenCode: process.env.DOSEN_CODE || 'dosen123',        // kode rahasia untuk daftar akun dosen
  showDebug: process.env.SHOW_DEBUG !== 'false',          // tampilkan plaintext/ciphertext di panel dosen
  secret: process.env.SESSION_SECRET || require('crypto').randomBytes(24).toString('hex')
};
