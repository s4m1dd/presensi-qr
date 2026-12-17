'use strict';
// Jarak dua titik koordinat (meter), rumus haversine.
function jarak(lat1, lng1, lat2, lng2) {
  const R = 6371000, rad = x => (x * Math.PI) / 180;
  const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  // Pembulatan float bisa membuat a sedikit > 1 (titik hampir antipodal) sehingga asin = NaN.
  return 2 * R * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}
module.exports = { jarak };
