'use strict';
const ROLE = { admin: 'Administrator', nurse: 'Nurse', doctor: 'Doctor', intern: 'Intern' };
const greetName = u => u.role === 'admin' ? 'Administrator' : `${ROLE[u.role]} ${u.name.split(' ')[0]}`;
let me = null, timers = [], selected = null, loadedFor = null;
const every = (fn, ms) => { fn(); timers.push(setInterval(fn, ms)); };
const stopAll = () => { timers.forEach(clearInterval); timers = []; };
const toast = (el, msg, ok) => { el.textContent = msg; el.style.color = ok ? '#0a6b2d' : '#b00020'; };

function loginView() {
  stopAll(); $('#who').replaceChildren();
  const err = h('p', { class: 'err', role: 'alert' });
  const u = h('input', { id: 'u', autocomplete: 'username', required: '' }), p = h('input', { id: 'p', type: 'password', autocomplete: 'current-password', required: '' });
  $('#app').replaceChildren(h('form', { class: 'login card', onsubmit: async e => {
    e.preventDefault();
    try { await api('/login', { method: 'POST', body: { username: u.value, password: p.value } }); await boot(); } catch (x) { err.textContent = x.message; }
  } }, h('h2', {}, 'Staff Login'), h('label', { for: 'u' }, 'Username'), u, h('label', { for: 'p' }, 'Password'), p, err, h('button', { class: 'btn', type: 'submit', style: 'margin-top:12px' }, 'Login')));
}

const NAV = {
  clinic: [['dashboard', 'Dashboard'], ['appointments', 'Appointments'], ['records', 'Records'], ['inventory', 'Check Inventory'], ['reports', 'Reports']],
  admin: [['dashboard', 'Dashboard'], ['appointments', 'Appointments'], ['staff', 'Staff Management'], ['inventory', 'Edit Inventory'], ['reports', 'Reports'], ['slots', 'Time Slots']],
};
const group = () => me.role === 'admin' ? 'admin' : 'clinic';
async function logout() { await api('/logout', { method: 'POST' }).catch(() => {}); me = null; loginView(); }
function shell() {
  $('#who').replaceChildren(h('span', {}, 'Hello, ' + greetName(me)), h('span', { 'aria-hidden': 'true', style: 'font-size:30px' }, '\u{1F9D1}\u200D\u2695\uFE0F'));
  $('#app').replaceChildren(h('div', { class: 'layout' },
    h('aside', { class: 'side staff' }, h('ul', { class: 'menu' }, NAV[group()].map(([id, label]) => h('li', {}, h('a', { href: '#' + id, 'data-v': id }, label)))),
      h('div', { class: 'tools' }, h('a', { href: '#settings', class: 'icon', 'data-v': 'settings', title: 'Settings', 'aria-label': 'Settings' }, '\u2699'), h('button', { class: 'icon', type: 'button', title: 'Log out', 'aria-label': 'Log out', onclick: logout }, '\u{1F6AA}'))),
    h('main', { class: 'main', style: 'max-width:none', id: 'content' })));
  route();
}
function head(title, sub) {
  const t = h('b', {}), dot = h('span', { class: 'dot grey' }), txt = h('span', {}, 'Clinic status');
  every(() => { t.textContent = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); }, 1000);
  every(async () => { try { const c = await api('/clinic'); dot.className = 'dot ' + (c.open ? 'green' : 'grey'); txt.textContent = c.open ? 'Clinic is open' : 'Clinic is closed'; } catch {} }, 30000);
  return h('div', { class: 'head' }, h('div', {}, h('h1', {}, title), h('i', {}, sub)), h('div', { class: 'clock' }, t, txt, ' ', dot));
}
function route() {
  stopAll(); const g = group(), hv = location.hash.slice(1);
  const v = hv === 'settings' || NAV[g].some(n => n[0] === hv) ? hv : 'dashboard';
  document.querySelectorAll('[data-v]').forEach(a => a.classList.toggle('on', a.dataset.v === v));
  (v === 'settings' ? settingsView : VIEWS[g][v])();
}
window.addEventListener('hashchange', () => me && route());

// ---------- dashboard ----------
function dashboardView() {
  const hr = new Date().getHours(), g = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  const sTotal = h('b', {}, '-'), sWait = h('b', {}, '-'), sDone = h('b', {}, '-');
  const servingBox = h('div', {}), queueBox = h('div', {}), notes = h('div', { class: 'card' }, 'Select a patient from the queue.'), msg = h('p', { class: 'err', role: 'alert' });
  selected = null; loadedFor = null;
  $('#content').replaceChildren(head(`${g}, ${greetName(me)}!`, "Here's what happening at the clinic today"),
    h('div', { class: 'stats' }, h('div', { class: 'stat' }, sTotal, 'Appointments today'), h('div', { class: 'stat' }, sWait, 'Now waiting'), h('div', { class: 'stat' }, sDone, 'Completed today')),
    h('div', { class: 'two' }, h('div', {}, h('h2', {}, 'Current Queue'), h('div', { class: 'card', style: 'text-align:center' }, servingBox)),
      h('div', {}, h('h2', {}, 'On Queue'), h('div', { class: 'card' }, queueBox))), msg,
    h('h2', { style: 'text-align:center;margin-top:20px' }, 'Patient Notes'), notes);

  const act = async (path, code) => { try { await api(path, { method: 'POST' }); msg.textContent = ''; if (code) selected = code; loadedFor = null; await refresh(); } catch (e) { toast(msg, e.message, false); } };
  async function refresh() {
    let o; try { o = await api('/staff/overview'); } catch (e) { if (e.status === 401) { me = null; loginView(); } return; }
    sTotal.textContent = o.total; sWait.textContent = o.waiting; sDone.textContent = o.completed;
    servingBox.replaceChildren(o.serving
      ? h('div', {}, h('div', {}, 'Now Serving'), h('div', { class: 'big', style: 'font-size:30px;font-weight:700' }, '#' + o.serving.code), h('div', {}, o.serving.name),
          h('button', { class: 'btn blue sm', type: 'button', style: 'margin-top:12px', onclick: () => act(`/staff/queue/${o.serving.code}/complete`, o.serving.code) }, 'Complete'))
      : h('div', {}, 'Nobody is being served.'));
    queueBox.replaceChildren(...(o.queue.length ? o.queue.map(q => h('div', { class: 'qrow' + (q.code === selected ? ' sel' : '') },
      h('span', {}, '#' + q.code), h('span', { class: 'nm', tabindex: '0', role: 'button', onclick: () => { selected = q.code; loadedFor = null; refresh(); }, onkeydown: e => { if (e.key === 'Enter') { selected = q.code; loadedFor = null; refresh(); } } }, q.name),
      h('span', { class: 'tm' }, fmtTime(q.time)), h('button', { class: 'btn blue sm', type: 'button', disabled: o.serving ? '' : null, onclick: () => act(`/staff/queue/${q.code}/call`, q.code) }, 'Call')))
      : [h('div', {}, 'No patients waiting.')]));
    if (!selected && o.serving) selected = o.serving.code;
    if (selected && loadedFor !== selected) { loadedFor = selected; await loadNotes(); }
  }
  async function loadNotes() {
    let a; try { a = await api('/staff/appointments/' + selected); } catch (e) { notes.textContent = e.message; return; }
    const c = a.consultation || {}, editable = a.status === 'serving' || a.status === 'completed';
    const ro = (l, v) => h('div', {}, h('span', { class: 'lbl' }, l), h('div', { class: 'ro' }, v || '-'));
    const inp = (id, l, v) => h('div', {}, h('label', { for: id }, l), h('input', { id, value: v || '', maxlength: '20', disabled: editable ? null : '' }));
    const ta = (id, l, v) => h('div', {}, h('label', { for: id }, l), h('textarea', { id, maxlength: '2000', disabled: editable ? null : '' }, v || ''));
    const out = h('p', { class: 'err', role: 'alert' });
    notes.replaceChildren(
      h('div', { class: 'head' }, h('span', {}, h('b', {}, 'Selected Patient: '), a.name), h('span', {}, h('b', {}, 'Queue: '), '#' + a.code), h('span', {}, h('b', {}, 'Appointment: '), a.time)),
      h('hr', { class: 'hr' }), ro('Main Concern', a.concern), h('div', { class: 'row' }, ro('Started...', a.started), ro('Symptoms', a.symptoms)), ro('Add. Details', a.details || a.reason),
      h('hr', { class: 'hr' }), h('h3', {}, 'Vital Signs'), h('div', { class: 'row' }, inp('temperature', 'Temperature', c.temperature), inp('blood_pressure', 'Blood Pressure', c.blood_pressure), inp('pulse', 'Pulse Rate', c.pulse)),
      h('hr', { class: 'hr' }), ta('notes', 'Consultation Notes', c.notes), ta('assessment', 'Assessment', c.assessment), ta('recommendation', 'Recommendation', c.recommendation), out,
      editable ? h('div', { class: 'actions' }, h('button', { class: 'btn blue', type: 'button', onclick: async () => {
        const body = Object.fromEntries(['temperature', 'blood_pressure', 'pulse', 'notes', 'assessment', 'recommendation'].map(k => [k, $('#' + k).value]));
        try { await api('/staff/consultations/' + a.code, { method: 'PUT', body }); toast(out, 'Consultation saved.', true); } catch (e) { toast(out, e.message, false); }
      } }, 'Save Consultation')) : h('p', { class: 'sub' }, 'Call the patient to start the consultation.'));
  }
  every(refresh, 8000);
}

// ---------- appointments (nurse / doctor / intern): today, upcoming, or all dates ----------
function appointmentsView() {
  const wrap = h('div'), msg = h('p', { class: 'err', role: 'alert' }), search = searchBox('Search...', 'Search appointments');
  const scope = h('select', { 'aria-label': 'Show appointments for', style: 'max-width:260px' }, [['upcoming', 'Today and upcoming'], ['today', 'Today only'], ['all', 'All dates']].map(([v, l]) => h('option', { value: v }, l)));
  $('#content').replaceChildren(head('Appointments', 'List of appointments at the clinic'), h('div', { style: 'display:flex;gap:16px;flex-wrap:wrap;margin:16px 0' }, search, scope), msg, wrap);
  const act = async path => { try { await api(path, { method: 'POST' }); msg.textContent = ''; load(); } catch (e) { toast(msg, e.message, false); } };
  async function load() {
    try {
      const rows = await api(`/staff/appointments?scope=${scope.value}&q=${enc(search.value)}`);
      $('#content h1').textContent = scope.value === 'today' ? "Today's Appointments" : 'Appointments';
      const spec = [scope.value === 'today' ? { title: 'Time', cell: r => r.time } : { title: 'Date & Time', cell: r => `${fmtShort(r.date)}, ${r.time}` }, { title: 'Code', cell: r => '#' + r.code }, { title: 'Patient', grow: true, cell: r => r.name }, { title: 'Type', cell: r => r.type }, { title: 'Status', cell: r => statusEl(r.status) },
        { title: 'Action', cell: r => h('span', {}, r.status === 'pending' ? h('button', { class: 'btn blue sm', type: 'button', onclick: () => act(`/staff/appointments/${r.code}/checkin`) }, 'Check in') : null, ' ',
          ['pending', 'waiting', 'upcoming'].includes(r.status) ? h('button', { class: 'btn sm', type: 'button', onclick: () => { if (confirm(`Cancel appointment #${r.code}? This frees the time slot.`)) act(`/staff/appointments/${r.code}/cancel`); } }, 'Cancel') : null) }].filter(Boolean);
      wrap.replaceChildren(cols(spec, rows, 'No appointments found.'));
    } catch (e) { handleAuth(e); }
  }
  search.addEventListener('input', debounce(load)); scope.onchange = load; every(load, 10000);
}

// ---------- administrator: add / remove appointment time slots ----------
function slotsView() {
  const body = h('tbody'), msg = h('p', { class: 'err', role: 'alert' }), time = h('input', { type: 'time', required: '', 'aria-label': 'New time slot', style: 'max-width:200px' });
  $('#content').replaceChildren(head('Time Slots', 'Add or remove appointment times. Each time accepts up to 5 patients, then locks.'),
    h('form', { style: 'display:flex;gap:12px;align-items:center;margin:16px 0;flex-wrap:wrap', onsubmit: async e => {
      e.preventDefault(); try { await api('/admin/slots', { method: 'POST', body: { time: time.value } }); toast(msg, 'Time slot added.', true); time.value = ''; load(); } catch (x) { toast(msg, x.message, false); }
    } }, time, h('button', { class: 'btn blue', type: 'submit' }, 'Add Time Slot')), msg,
    h('table', {}, h('thead', {}, h('tr', {}, ['Time', 'Active bookings', 'Action'].map(t => h('th', { scope: 'col' }, t)))), body));
  async function load() {
    try {
      const rows = await api('/staff/slots');
      body.replaceChildren(...rows.map(r => h('tr', {}, h('td', {}, r.time), h('td', {}, String(r.active)), h('td', {}, h('button', { class: 'btn sm', type: 'button', onclick: async () => {
        if (!confirm(`Remove the ${r.time} time slot?`)) return;
        try { await api('/admin/slots/remove', { method: 'POST', body: { time: r.time } }); toast(msg, 'Time slot removed.', true); load(); } catch (x) { toast(msg, x.message, false); }
      } }, 'Remove')))));
    } catch (e) { toast(msg, e.message, false); }
  }
  every(load, 15000);
}

VIEWS.clinic.dashboard = dashboardView; VIEWS.clinic.appointments = appointmentsView; VIEWS.admin.appointments = VIEWS.admin.appointments || appointmentsView; VIEWS.admin.slots = slotsView;
async function boot() { try { me = await api('/me'); shell(); } catch { loginView(); } }
boot();
