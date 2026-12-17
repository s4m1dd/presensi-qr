'use strict';
// Tes lanjutan: plaintext -> kunci -> enkripsi -> dekripsi -> gambar QR.
// Jalankan: npm run test:qr
const assert = require('assert');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { makeCipher } = require('./transposition');

const KUNCI = 'UPGRIS';
const c = makeCipher(KUNCI);
let lulus = 0;
const cek = (nama, fn) => { fn(); lulus++; process.stdout.write('  ok  ' + nama + '\n'); };

/* 1. Contoh dari materi tetap sama */
cek('contoh materi INFORMATIKAOKE -> FIXRAXNTEOKXMOXIAK', () => {
  assert.strictEqual(c.encrypt('INFORMATIKAOKE'), 'FIXRAXNTEOKXMOXIAK');
});

/* 2. Padding: panjang ciphertext selalu kelipatan panjang kunci */
for (const kunci of ['QR', 'KUL', 'MAMAH', 'UPGRIS', 'SEMARANG', 'PRESENSIQR']) {
  const ci = makeCipher(kunci);
  const w = kunci.length;
  cek('padding kunci ' + w + ' huruf, plaintext 1-50 huruf', () => {
    for (let n = 1; n <= 50; n++) {
      const p = 'A'.repeat(n);
      const ct = ci.encrypt(p);
      assert.strictEqual(ct.length % w, 0, 'panjang ' + ct.length + ' bukan kelipatan ' + w);
      assert.strictEqual(ct.length, Math.ceil(n / w) * w);
      const balik = ci.decrypt(ct);
      assert.strictEqual(balik.slice(0, n), p, 'round-trip gagal pada panjang ' + n);
      assert.strictEqual(balik.length, ct.length);
    }
  });
}

/* 3. Round-trip 200 payload acak berbentuk QR */
cek('200 payload acak bolak-balik', () => {
  const abjad = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789|#';
  for (let i = 0; i < 200; i++) {
    const n = 1 + (i % 40);
    let p = '';
    for (let j = 0; j < n; j++) p += abjad[crypto.randomInt(abjad.length)];
    const ct = c.encrypt(p);
    assert.strictEqual(c.decrypt(ct).slice(0, p.length), p);
  }
});

/* 4. Permutasi harus sah: tiap indeks muncul tepat sekali */
cek('permutasi tidak menggandakan/hilang indeks', () => {
  const { colPerm } = require('./transposition');
  for (const kunci of ['QR', 'MAMAH', 'UPGRIS', 'SEMARANG']) {
    for (const n of [kunci.length, kunci.length * 2, kunci.length * 7]) {
      const p = colPerm(n, kunci);
      assert.strictEqual(p.length, n);
      assert.deepStrictEqual([...p].sort((a, b) => a - b), [...Array(n).keys()]);
    }
  }
});

/* 5. Kunci tidak sah harus ditolak */
cek('kunci tidak sah ditolak', () => {
  for (const buruk of ['', 'A', 'upgris', 'UPGRIS1', 'UP GRIS', 'UPGRIS_A', 'ÜPGRIS']) {
    assert.throws(() => makeCipher(buruk), /A-Z/, 'kunci ' + JSON.stringify(buruk) + ' seharusnya ditolak');
  }
});

/* 6. Ciphertext rusak harus ditolak */
cek('ciphertext tidak sah ditolak', () => {
  assert.throws(() => c.decrypt(''), /tidak valid/);
  assert.throws(() => c.decrypt('ABC'), /tidak valid/);        // 3 huruf, bukan kelipatan 6
  assert.throws(() => c.decrypt('ABCDEFG'), /tidak valid/);    // 7 huruf
});

/* 7. Kunci berbeda menghasilkan ciphertext berbeda */
cek('kunci berbeda -> ciphertext berbeda', () => {
  const p = '7|TQ6NVK|A1B2C3D4#';
  const hasil = ['UPGRIS', 'KULIAH', 'SEMARANG'].map(k => makeCipher(k).encrypt(p));
  assert.strictEqual(new Set(hasil).size, 3);
});

/* 8. Enkripsi deterministik: input sama, hasil sama */
cek('enkripsi deterministik (3 kali)', () => {
  const p = '7|TQ6NVK|A1B2C3D4#';
  assert.strictEqual(c.encrypt(p), c.encrypt(p));
  assert.strictEqual(c.encrypt(p), makeCipher(KUNCI).encrypt(p));
});

/* 9. Format payload QR terbaca kembali setelah dekripsi */
cek('payload QR utuh setelah bolak-balik', () => {
  const sesiId = 7, exp = 1797500000, nonce = 'A1B2C3D4';
  const plain = sesiId + '|' + exp.toString(36).toUpperCase() + '|' + nonce + '#';
  const balik = c.decrypt(c.encrypt(plain)).slice(0, plain.length);
  const bagian = balik.slice(0, balik.indexOf('#')).split('|');
  assert.deepStrictEqual(bagian, ['7', 'TQ6NVK', 'A1B2C3D4']);
  assert.strictEqual(parseInt(bagian[1], 36), exp);
  assert.ok(balik.endsWith('#'));
});

/* 10. Gambar QR benar-benar terbentuk */
(async () => {
  for (const [nama, teks] of [
    ['payload pendek', c.encrypt('7|TQ6NVK|A1B2C3D4#')],
    ['payload panjang', c.encrypt('12|MJ3K9A|A1B2C3D4#')],
  ]) {
    const url = await QRCode.toDataURL(teks, { width: 320, margin: 2 });
    assert.ok(url.startsWith('data:image/png;base64,'), 'bukan data URL PNG');
    const isi = Buffer.from(url.split(',')[1], 'base64');
    assert.deepStrictEqual([...isi.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'header PNG salah');
    assert.ok(isi.length > 300, 'gambar terlalu kecil: ' + isi.length);
    lulus++;
    process.stdout.write('  ok  QR PNG ' + nama + ' (' + isi.length + ' byte)\n');
  }
  console.log('Tes lanjutan lulus: ' + lulus + ' pemeriksaan.');
})().catch(e => { console.error('GAGAL:', e.message); process.exit(1); });
