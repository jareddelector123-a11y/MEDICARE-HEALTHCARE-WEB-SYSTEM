'use strict';
const detail = a => { const c = a.consultation || {}; return h('div', {},
  h('div', { class: 'row' }, kv('Patient', `${a.name}, ${a.age}, ${a.gender}`), kv('Appointment', `${fmtDate(a.date)} ${a.time}`), kv('Phone', a.phone), kv('Email', a.email)),
  kv('Main Concern', a.concern), h('div', { class: 'row' }, kv('Started', a.started), kv('Symptoms', a.symptoms)), kv('Additional Details', a.details || a.reason), h('hr', { class: 'hr' }),
  h('div', { class: 'row' }, kv('Temperature', c.temperature), kv('Blood Pressure', c.blood_pressure), kv('Pulse Rate', c.pulse)),
  kv('Consultation Notes', c.notes), kv('Assessment', c.assessment), kv('Recommendation', c.recommendation)); };

// ---------- nurse / doctor / intern ----------
VIEWS.clinic.records = function () {
  const wrap = h('div'), search = searchBox('Search patient or code...', 'Search records');
  $('#content').replaceChildren(head('Records', 'Completed consultations and patient notes'), h('div', { style: 'margin:16px 0' }, search), wrap);
  const view = async code => { try { const a = await api('/staff/appointments/' + code); modal(`${a.name} (#${a.code})`, detail(a), [{ label: 'Close' }]); } catch (e) { handleAuth(e); } };
  async function load() {
    try {
      const rows = await api('/staff/records?q=' + enc(search.value));
      wrap.replaceChildren(cols([{ title: 'Date', cell: r => fmtShort(r.date) }, { title: 'Code', cell: r => '#' + r.code }, { title: 'Patient', grow: true, cell: r => r.name }, { title: 'Main Concern', grow: true, cell: r => r.concern }, { title: 'Assessment', grow: true, cell: r => r.assessment || '-' },
        { title: 'Record', cell: r => h('button', { class: 'btn sm', type: 'button', onclick: () => view(r.code) }, 'View') }], rows, 'No completed consultations yet.'));
    } catch (e) { handleAuth(e); }
  }
  search.addEventListener('input', debounce(load)); every(load, 15000);
};

function invForm(item, reload) {
  const name = h('input', { id: 'i_name', value: item ? item.name : '', maxlength: '60' }), cat = h('select', { id: 'i_cat' }, ['Medicine', 'Equipment', 'Supply'].map(c => h('option', {}, c)));
  const units = h('input', { id: 'units', type: 'number', min: '0', step: '1', value: item ? String(item.units) : '0' }), low = h('input', { id: 'low_at', type: 'number', min: '0', step: '1', value: item ? String(item.low_at) : '50' });
  cat.value = item ? item.category : 'Medicine';
  const body = h('div', {}, fld('i_name', 'Medicine / Equipment', name), fld('i_cat', 'Category', cat), fld('units', 'Units in stock', units), fld('low_at', 'Low-stock level (Low Stock shows at or below this)', low), h('p', { class: 'err', role: 'alert', 'data-e': '_' }));
  const acts = [{ label: 'Cancel' }, { label: 'Save', primary: true, onclick: async d => {
    const b = { name: name.value, category: cat.value, units: units.value, low_at: low.value };
    try { await api(item ? '/admin/inventory/' + item.id : '/admin/inventory', { method: item ? 'PUT' : 'POST', body: b }); reload(); } catch (e) { setErrs(d, { ...e.fields, name: e.fields.name, _: e.message }); return false; }
  } }];
  if (item) acts.unshift({ label: 'Remove', onclick: async d => { if (!confirm(`Remove ${item.name} from the inventory?`)) return false; try { await api(`/admin/inventory/${item.id}/remove`, { method: 'POST' }); reload(); } catch (e) { setErrs(d, { _: e.message }); return false; } } });
  modal(item ? 'Edit Inventory' : 'Add Inventory', body, acts);
}
function inventoryView(editable) {
  const wrap = h('div'), search = searchBox('Search...', 'Search inventory');
  $('#content').replaceChildren(head(editable ? 'Edit Inventory' : 'Check Inventory', editable ? 'Edit and manage medicines, equipments and other necessities' : 'List of available medicine and equipments'), h('div', { style: 'margin:16px 0' }, search), wrap,
    editable ? h('div', { style: 'margin:16px 0' }, h('button', { class: 'btn', type: 'button', onclick: () => invForm(null, load) }, 'Add Inventory')) : null);
  async function load() {
    try {
      const rows = await api('/staff/inventory?q=' + enc(search.value));
      const spec = [{ title: 'Unit', cell: r => String(r.units) }, { title: 'Medicine/Equipment', grow: true, cell: r => r.name }, { title: 'Status', cell: r => dotLabel(INV[r.status]) }];
      if (editable) spec.push({ title: 'Action', cell: r => h('button', { class: 'btn sm', type: 'button', onclick: () => invForm(r, load) }, 'Edit') });
      wrap.replaceChildren(cols(spec, rows, 'No inventory items found.'));
    } catch (e) { handleAuth(e); }
  }
  search.addEventListener('input', debounce(load)); every(load, 15000);
}
VIEWS.clinic.inventory = () => inventoryView(false);
VIEWS.admin.inventory = () => inventoryView(true);

function reportsView() {
  const sel = (label, opts) => h('select', { 'aria-label': label, style: 'max-width:240px' }, opts.map(([v, l]) => h('option', { value: v }, l)));
  const period = sel('Report period', [['today', 'Today'], ['week', 'This Week'], ['lastweek', 'Last Week'], ['month', 'This Month']]), type = sel('Report type', [['appointments', 'Appointments'], ['inventory', 'Inventory']]), body = h('div');
  period.value = 'week';
  $('#content').replaceChildren(head('Reports & Analytics', 'Generate and review clinic performance reports'), h('h2', { style: 'font-size:24px;margin-top:18px' }, 'Report Period'), h('div', { style: 'display:flex;gap:16px;flex-wrap:wrap' }, period, type), body);
  async function load() {
    try {
      const r = await api(`/staff/reports?period=${period.value}&type=${type.value}`); period.disabled = r.type === 'inventory';
      body.replaceChildren(h('div', { class: 'stats' }, r.cards.map(([l, n]) => h('div', { class: 'stat lg' }, h('b', {}, String(n)), l))),
        h('h2', { style: 'font-size:26px;margin:8px 0 0' }, r.type === 'inventory' ? 'Inventory Report' : 'Appointment Report'),
        h('i', {}, r.type === 'inventory' ? 'Current stock levels' : `Summary for ${period.options[period.selectedIndex].text.toLowerCase()} (${fmtShort(r.from)} - ${fmtShort(r.to)})`), chart(r.chart));
    } catch (e) { handleAuth(e); }
  }
  period.onchange = type.onchange = load; every(load, 30000);
}
VIEWS.clinic.reports = VIEWS.admin.reports = reportsView;

function settingsView() {
  const cur = h('input', { id: 'pw_cur', type: 'password', autocomplete: 'current-password' }), nxt = h('input', { id: 'pw_new', type: 'password', autocomplete: 'new-password' }), cf = h('input', { id: 'pw_cf', type: 'password', autocomplete: 'new-password' }), out = h('p', { class: 'err', role: 'alert' });
  $('#content').replaceChildren(head('Settings', 'Account and password'), h('div', { class: 'card', style: 'max-width:460px;margin-top:16px' }, h('h2', {}, 'Change Password'), h('p', {}, `Signed in as ${greetName(me)}.`),
    h('label', { for: 'pw_cur' }, 'Current password'), cur, h('label', { for: 'pw_new' }, 'New password (8+ characters)'), nxt, h('label', { for: 'pw_cf' }, 'Confirm new password'), cf, out,
    h('button', { class: 'btn blue', type: 'button', style: 'margin-top:10px', onclick: async () => {
      if (nxt.value !== cf.value) return toast(out, 'New passwords do not match.', false);
      try { await api('/me/password', { method: 'POST', body: { current: cur.value, next: nxt.value } }); cur.value = nxt.value = cf.value = ''; toast(out, 'Password changed.', true); } catch (e) { toast(out, e.message, false); }
    } }, 'Save Password')));
}

// ---------- administrator ----------
const ICON = { appointment: '\u{1F4C5}', consultation: '\u2714', inventory: '\u{1F4E6}', staff: '\u{1F464}' };
VIEWS.admin.dashboard = function () {
  const hr = new Date().getHours(), g = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening', stats = h('div', { class: 'stats' }), tr = h('div'), act = h('div');
  $('#content').replaceChildren(head(`${g}, Administrator!`, "Here's the overview of the clinic operations"),
    h('div', { class: 'head', style: 'margin-top:20px' }, h('h2', { style: 'font-size:24px;margin:0' }, 'Weekly Report'), h('a', { class: 'btn sm', href: '#reports' }, 'Show complete report')), stats,
    h('div', { class: 'card', style: 'margin:8px 0 20px' }, h('h3', {}, 'Appointment Trends'), tr), h('h2', {}, 'Recent Activity'), h('div', { class: 'card' }, act));
  every(async () => {
    try {
      const o = await api('/admin/overview'), max = Math.max(1, ...o.trends.map(t => t.n));
      stats.replaceChildren(...[['Appointments', o.week.total], ['Completed', o.week.completed], ['Cancelled', o.week.cancelled]].map(([l, n]) => h('div', { class: 'stat lg' }, h('b', {}, String(n)), l)));
      tr.replaceChildren(...o.trends.map(t => h('div', { class: 'trend' }, h('span', {}, t.label), h('div', { class: 'tbar' }, h('i', { style: `width:${t.n / max * 100}%` })), h('span', {}, String(t.n)))));
      act.replaceChildren(...(o.activity.length ? o.activity.map(a => h('div', { class: 'act' }, h('span', { class: 'ico', 'aria-hidden': 'true' }, ICON[a.kind] || '\u2022'), h('div', {}, h('b', {}, a.title), h('div', {}, a.detail)),
        h('span', {}, new Date(a.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })))) : [h('div', {}, 'No activity yet.')]));
    } catch (e) { handleAuth(e); }
  }, 10000);
};

VIEWS.admin.appointments = function () {
  const wrap = h('div'), search = searchBox('Search...', 'Search appointments'), month = h('select', { 'aria-label': 'Month', style: 'max-width:240px' });
  $('#content').replaceChildren(head('Appointments', 'Manage patients appointments'), h('div', { style: 'display:flex;gap:16px;flex-wrap:wrap;margin:16px 0' }, search, month), wrap);
  let months = '';
  async function load() {
    try {
      const data = await api(`/admin/appointments?month=${month.value}&q=${enc(search.value)}`);
      if (months !== data.months.join()) { months = data.months.join(); month.replaceChildren(...data.months.map(m => h('option', { value: m }, monthLabel(m)))); }
      month.value = month.value || data.month;
      wrap.replaceChildren(cols([{ title: 'Code', cell: r => '#' + r.code }, { title: 'Patient', grow: true, cell: r => r.name }, { title: 'Date', cell: r => `${fmtShort(r.date)}, ${r.time}` }, { title: 'Status', cell: r => statusEl(r.status) },
        { title: 'Action', cell: r => h('button', { class: 'btn sm', type: 'button', onclick: () => editAppt(r) }, 'Edit') }], data.rows, 'No appointments in this month.'));
    } catch (e) { handleAuth(e); }
  }
  async function editAppt(r) {
    let slots = []; try { slots = (await api('/staff/slots')).map(s => s.time); } catch {} if (!slots.includes(r.time)) slots.push(r.time);
    const today = new Date(), min = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const date = h('input', { id: 'e_date', type: 'date', value: r.date, min }), time = h('select', { id: 'e_time' }, slots.map(t => h('option', {}, t))), type = h('select', { id: 'e_type' }, ['General', 'Follow-up'].map(t => h('option', {}, t)));
    const status = h('select', { id: 'e_status' }, [['upcoming', 'Pending / Upcoming (not arrived)'], ['waiting', 'Waiting (arrived)'], ['serving', 'Now serving'], ['completed', 'Completed'], ['cancelled', 'Cancelled']].map(([v, l]) => h('option', { value: v }, l)));
    time.value = r.time; type.value = r.type; status.value = ['pending', 'upcoming', 'missed'].includes(r.status) ? 'upcoming' : r.status;
    modal('Edit Appointment', h('div', {}, h('p', {}, h('b', {}, `${r.name} (#${r.code})`)), fld('e_date', 'Date', date), fld('e_time', 'Time', time), fld('e_type', 'Type', type), fld('e_status', 'Status', status), h('p', { class: 'err', role: 'alert', 'data-e': '_' })),
      [{ label: 'Cancel' }, { label: 'Save', primary: true, onclick: async d => {
        try { await api('/admin/appointments/' + r.code, { method: 'PUT', body: { date: date.value, time: time.value, type: type.value, status: status.value } }); load(); } catch (e) { setErrs(d, { _: e.message }); return false; }
      } }]);
  }
  search.addEventListener('input', debounce(load)); month.onchange = load; every(load, 15000);
};

function staffForm(u, reload) {
  const edit = !!u, self = edit && u.id === me.id;
  const un = h('input', { id: 'username', value: edit ? u.username : '', maxlength: '30', autocomplete: 'off', disabled: edit ? '' : null }), nm = h('input', { id: 'full_name', value: edit ? u.full_name : '', maxlength: '60' });
  const role = h('select', { id: 's_role', disabled: self ? '' : null }, ['nurse', 'doctor', 'intern', 'admin'].map(r => h('option', { value: r }, ROLE[r]))); role.value = edit ? u.role : 'nurse';
  const pw = h('input', { id: 'password', value: edit ? '' : 'medicare2026', placeholder: edit ? 'Leave blank to keep the current password' : '', autocomplete: 'off' });
  const act = h('input', { id: 's_act', type: 'checkbox', style: 'width:auto', checked: !edit || u.active ? '' : null, disabled: self ? '' : null });
  modal(edit ? 'Edit Permissions' : 'Add User', h('div', {}, fld('username', 'Username', un), fld('full_name', 'Full name', nm), fld('s_role', 'Role (permission)', role), fld('password', edit ? 'Reset password (optional)' : 'Password', pw),
    h('label', { for: 's_act', style: 'font-weight:400' }, act, ' Account active (can log in)'), h('p', { class: 'err', role: 'alert', 'data-e': '_' })),
    [{ label: 'Cancel' }, { label: 'Save', primary: true, onclick: async d => {
      const b = { full_name: nm.value, role: role.value, password: pw.value }; if (!edit) b.username = un.value; else if (!self) b.active = act.checked;
      try { await api(edit ? '/admin/staff/' + u.id : '/admin/staff', { method: edit ? 'PUT' : 'POST', body: b }); reload(); } catch (e) { setErrs(d, { ...e.fields, _: e.message }); return false; }
    } }]);
}
VIEWS.admin.staff = function () {
  const wrap = h('div'), search = searchBox('Search...', 'Search staff');
  $('#content').replaceChildren(head('Staff Management', 'Edit and manage staff permissions'), h('div', { style: 'margin:16px 0' }, search), wrap, h('div', { style: 'margin:16px 0' }, h('button', { class: 'btn', type: 'button', onclick: () => staffForm(null, load) }, 'Add User')));
  async function load() {
    try {
      const rows = await api('/admin/staff?q=' + enc(search.value));
      wrap.replaceChildren(cols([{ title: 'Role', cell: u => ROLE[u.role] }, { title: 'Staff', grow: true, cell: u => u.full_name + (u.active ? '' : ' (inactive)') }, { title: 'Status', cell: u => dotLabel(PRES[u.status]) },
        { title: 'Permission', cell: u => h('button', { class: 'btn sm', type: 'button', onclick: () => staffForm(u, load) }, 'Edit') }], rows, 'No staff found.'));
    } catch (e) { handleAuth(e); }
  }
  search.addEventListener('input', debounce(load)); every(load, 15000);
};
