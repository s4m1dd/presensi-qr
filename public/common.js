const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = t => new Date(t * 1000).toLocaleString('id-ID');
async function api(url, body, method) {
  const r = await fetch(url, {
    method: method || (body ? 'POST' : 'GET'),
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  let d = {}; try { d = await r.json(); } catch (e) {}
  if (!r.ok) { const err = new Error(d.error || 'Terjadi kesalahan'); err.status = r.status; err.data = d; throw err; }
  return d;
}
async function guard(role) {
  try {
    const me = await api('/api/me');
    if (me.role !== role) { location.href = '/'; return null; }
    if ($('who')) $('who').textContent = me.nama + ' (' + me.username + ')';
    document.querySelectorAll('.top-avatar').forEach(avatar => { avatar.textContent = (me.nama || me.username).trim()[0] || '?'; });
    return me;
  } catch (e) { location.href = '/'; return null; }
}
async function logout() { await api('/api/logout', {}); location.href = '/'; }
function msg(el, ok, t) { el.innerHTML = '<div class="msg ' + (ok ? 'ok' : 'er') + '">' + esc(t) + '</div>'; }
