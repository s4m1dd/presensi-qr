const assert = require('assert');
const { makeCipher } = require('./transposition');

// Contoh dari materi PDF: kunci UPGRIS (huruf bantu X)
const c = makeCipher('UPGRIS');
assert.strictEqual(c.encrypt('INFORMATIKAOKE'), 'FIXRAXNTEOKXMOXIAK');
assert.ok(c.decrypt('FIXRAXNTEOKXMOXIAK').startsWith('INFORMATIKAOKE'));

// Bolak-balik data sesi
const t = '12|MJ3K9A|A1B2C3D4#';
assert.ok(c.decrypt(c.encrypt(t)).startsWith(t));
console.log('Tes transposisi kolom lulus.');

// Jarak (haversine): 0,001 derajat lintang kira-kira 111 meter
const { jarak } = require('./geo');
const d = jarak(-6.9932, 110.4203, -6.9922, 110.4203);
assert.ok(d > 105 && d < 117, 'jarak salah: ' + d);
assert.strictEqual(Math.round(jarak(1, 1, 1, 1)), 0);
console.log('Tes jarak lulus.');
