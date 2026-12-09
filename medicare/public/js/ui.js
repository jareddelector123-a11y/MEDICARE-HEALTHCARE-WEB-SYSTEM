'use strict';
// Shared staff-side UI helpers: boxed-column tables (as in the prototype), modal dialogs, form fields.
const VIEWS = { clinic: {}, admin: {} };
const enc = encodeURIComponent;
const INV = { available: ['green', 'Available'], low: ['yellow', 'Low Stock'], unavailable: ['grey', 'Unavailable'] };
const PRES = { online: ['green', 'Online'], sleep: ['yellow', 'Sleep'], offline: ['grey', 'Offline'] };
const dotLabel = ([c, l]) => h('span', { class: 'status' }, h('span', { class: 'dot ' + c, 'aria-hidden': 'true' }), l);
const fmtShort = d => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const monthLabel = m => new Date(m + '-01T00:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
const debounce = (fn, ms = 250) => { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; };
const kv = (l, v) => h('div', {}, h('span', { class: 'lbl' }, l), h('div', { class: 'ro' }, v || '-'));
const fld = (id, label, el) => h('div', {}, h('label', { for: id }, label), el, h('p', { class: 'err', 'data-e': id }));
const setErrs = (d, f = {}) => d.querySelectorAll('[data-e]').forEach(p => { p.textContent = f[p.dataset.e] || ''; });
const searchBox = (ph, label) => h('input', { type: 'search', placeholder: ph, 'aria-label': label, style: 'max-width:420px' });
const handleAuth = e => { if (e.status === 401) { me = null; loginView(); } };

// spec: [{ title, cell(row) -> string | Node, grow? }]  ->  one rounded box per column, one row per record
function cols(spec, rows, empty = 'Nothing to show.') {
  if (!rows.length) return h('div', { class: 'card' }, empty);
  return h('div', { class: 'cols' }, spec.map(s => h('div', { class: 'col' + (s.grow ? ' grow' : '') }, h('h3', {}, s.title),
    rows.map(r => { const v = s.cell(r); return h('div', { class: 'cell' }, typeof v === 'string' ? h('span', { class: 't', title: v }, v) : v); }))));
}
// actions: [{ label, primary?, onclick(dialog) }]  - onclick may return false to keep the dialog open
function modal(title, body, actions = []) {
  const d = h('dialog', {}, h('h2', {}, title), body, h('div', { class: 'actions', style: 'gap:14px;margin:18px 0 0;flex-wrap:wrap' },
    actions.map(a => h('button', { class: 'btn' + (a.primary ? ' blue' : ''), type: 'button', onclick: async () => { if (a.onclick && (await a.onclick(d)) === false) return; d.close(); } }, a.label))));
  d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal(); return d;
}
function chart(c) {
  const top = Math.max(5, Math.ceil(Math.max(0, ...c.bars.map(b => b.n)) / 5) * 5);
  return h('div', { class: 'card chart' }, h('div', { class: 'plot' },
    h('div', { class: 'yax' }, [5, 4, 3, 2, 1, 0].map(i => h('span', {}, String(Math.round(top * i / 5))))),
    h('div', { class: 'bars', role: 'img', 'aria-label': `${c.yLabel} by ${c.xLabel}` }, c.bars.map(b => h('div', { class: 'bcol' }, h('div', { class: 'bar', 'data-n': String(b.n), style: `height:${b.n / top * 100}%` })))),
    h('div'), h('div', { class: 'xl' }, c.bars.map(b => h('span', {}, b.label)))), h('div', { class: 'xt' }, c.xLabel + '  (' + c.yLabel + ')'));
}
