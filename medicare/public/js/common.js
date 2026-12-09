'use strict';
const $ = (s, r = document) => r.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {            // safe DOM builder: strings become text nodes (no innerHTML)
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k);
  return e;
};
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed.'), { status: res.status, fields: data.fields || {} });
  return data;
}
const fmtDate = s => new Date(s + 'T00:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const fmtTime = t => t.replace(' ', '');
const STATUS = { upcoming: ['grey', 'Upcoming'], pending: ['yellow', 'Pending'], missed: ['grey', 'Missed'], waiting: ['green', 'Waiting'], serving: ['green', 'Now serving'], completed: ['tick', 'Completed'], cancelled: ['red', 'Cancelled'] };
const statusEl = s => { const [c, l] = STATUS[s] || ['grey', s]; return h('span', { class: 'status' }, c === 'tick' ? h('span', { class: 'tick', 'aria-hidden': 'true' }, '✓') : h('span', { class: 'dot ' + c, 'aria-hidden': 'true' }), l); };
(async () => {                                   // warn clearly if the page is not served by the Node backend
  try { const r = await fetch('/api/clinic'); if (!(r.headers.get('content-type') || '').includes('json')) throw 0; }
  catch { document.body.prepend(h('div', { role: 'alert', style: 'background:#b00020;color:#fff;padding:10px 16px;font:600 15px Arial,sans-serif' }, 'Backend not reachable. Run "npm start" in the project folder and open http://localhost:3000 (do not use Live Server or open the HTML file directly).')); }
})();
