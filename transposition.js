'use strict';
// Transposition Cipher (Transposisi Kolom).
// Plaintext ditulis per baris selebar panjang kata kunci, lalu kolom dibaca
// berdasarkan urutan abjad huruf kata kunci. Kekurangan kolom diisi huruf bantu "X".
// Dinyatakan sebagai permutasi indeks: cipher[i] = plain[perm[i]].

function colPerm(n, key) {
  const w = key.length;
  const order = [...Array(w).keys()].sort((a, b) => (key[a] < key[b] ? -1 : key[a] > key[b] ? 1 : a - b));
  const p = [];
  for (const c of order) for (let r = 0; r < n / w; r++) p.push(r * w + c);
  return p;
}

function makeCipher(key) { //3. Token dienkripsi dengan transposisi kolom. K
  if (!/^[A-Z]{2,}$/.test(key || '')) throw new Error('KEY harus berupa huruf A-Z minimal 2 karakter');
  const w = key.length;
  return {
    encrypt(plain) {
      let s = plain;
      while (s.length % w) s += 'X';
      return colPerm(s.length, key).map(i => s[i]).join('');
    },
    decrypt(cipher) {
      if (!cipher.length || cipher.length % w) throw new Error('panjang ciphertext tidak valid');
      const p = colPerm(cipher.length, key), o = new Array(cipher.length);
      p.forEach((src, i) => { o[src] = cipher[i]; });
      return o.join('');
    }
  };
}

module.exports = { makeCipher, colPerm };
