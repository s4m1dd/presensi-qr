const assert = require('node:assert/strict');
const presenceDetails = require('./public/presence-details');

const desktop = presenceDetails({ manual: false, nim: '23001', ip: '192.168.1.25', jarak: 42 }, true);
assert.match(desktop, /IP: 192\.168\.1\.25/);
assert.match(desktop, /Jarak: ±42 m dari titik kelas/);
assert.match(desktop, /<details class="presence-details" data-presence-nim="23001" open>/);

const mobile = presenceDetails({ manual: false, nim: '23001', ip: '192.168.1.25', jarak: 42 }, false);
assert.match(mobile, /<summary><span class="ms" aria-hidden="true">info<\/span>Detail presensi<\/summary>/);
assert.doesNotMatch(mobile, /presence-details" open/);

const noLocation = presenceDetails({ manual: false, ip: '10.0.0.2', jarak: null }, true);
assert.match(noLocation, /Lokasi tidak direkam/);

assert.equal(presenceDetails({ manual: true, ip: '192.168.1.25', jarak: 42 }, true), '');

const escapedIp = presenceDetails({ manual: false, ip: '<img src=x>', jarak: null }, true);
assert.match(escapedIp, /&lt;img src=x&gt;/);
assert.doesNotMatch(escapedIp, /<img src=x>/);

console.log('Tes detail presensi lulus.');
