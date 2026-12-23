(function (root) {
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  function presenceDetails(row, expanded = false) {
    if (row.manual) return '';
    const ip = row.ip ? 'IP: ' + escapeHtml(row.ip) : 'IP tidak tersedia';
    const location = row.jarak == null
      ? 'Lokasi tidak direkam'
      : 'Jarak: ±' + Math.round(row.jarak) + ' m dari titik kelas';
    return '<details class="presence-details" data-presence-nim="' + escapeHtml(row.nim || '') + '"' + (expanded ? ' open' : '') + '>' +
      '<summary><span class="ms" aria-hidden="true">info</span>Detail presensi</summary>' +
      '<div class="presence-details-content"><span>' + ip + '</span><span>' + location + '</span></div>' +
      '</details>';
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = presenceDetails;
  root.presenceDetails = presenceDetails;
})(typeof globalThis !== 'undefined' ? globalThis : this);
