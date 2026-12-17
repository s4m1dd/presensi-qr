'use strict';
// Batas radius lokasi kelas (meter). Dipakai saat menyimpan pengaturan
// dan saat membuat sesi, supaya keduanya tidak pernah berbeda.

const RADIUS_MIN = 20;
const RADIUS_MAX = 1000;

const radiusSah = n => {
  n = Number(n);
  return Number.isFinite(n) && n >= RADIUS_MIN && n <= RADIUS_MAX;
};

// Selalu menghasilkan radius yang sah; nilai tersimpan yang lama/aneh ikut dijepit
// agar dosen tidak gagal membuat sesi gara-gara pengaturan lama.
const radiusAman = (n, cadangan = 100) => {
  const v = Number(n);
  const pakai = Number.isFinite(v) && v > 0 ? v : Number(cadangan);
  return Math.min(RADIUS_MAX, Math.max(RADIUS_MIN, Math.round(pakai) || RADIUS_MIN));
};

// Toleransi jarak (meter): ketidakpastian GPS mahasiswa + titik acuan dosen,
// masing-masing dibatasi 50 m supaya akurasi buruk tidak membuka batas terlalu lebar.
const ACC_MAX = 50;
const toleransiJarak = (accMahasiswa, accDosen) => {
  const a = Number(accMahasiswa), b = Number(accDosen);
  return (Number.isFinite(a) && a > 0 ? Math.min(a, ACC_MAX) : 0) +
         (Number.isFinite(b) && b > 0 ? Math.min(b, ACC_MAX) : 0);
};

module.exports = { RADIUS_MIN, RADIUS_MAX, ACC_MAX, radiusSah, radiusAman, toleransiJarak };
