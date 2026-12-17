'use strict';
// Normalisasi alamat IP + pencocokan dengan daftar izin.
// Entri daftar yang diakhiri titik berarti awalan jaringan (mis. "10.20.").

function rapikanIp(ip) {
  let s = String(ip == null ? '' : ip).trim();
  s = s.replace(/^::ffff:/i, '');                 // ::ffff:10.20.1.5 -> 10.20.1.5
  const m = s.match(/^\[([^\]]+)\](?::\d+)?$/) || s.match(/^([\d.]+):\d+$/);
  if (m) s = m[1];                                 // buang port bila ada
  if (s === '::1') s = '127.0.0.1';                // localhost IPv6 = localhost IPv4
  return s;
}

function ipDiizinkan(ip, daftar) {
  const s = rapikanIp(ip);
  if (!s) return false;
  return (daftar || []).some(entri => {
    const p = rapikanIp(entri);
    return !!p && (s === p || (p.endsWith('.') && s.startsWith(p)));
  });
}

module.exports = { rapikanIp, ipDiizinkan };
