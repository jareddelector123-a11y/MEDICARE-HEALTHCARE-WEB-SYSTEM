'use strict';
async function loadClinic() {
  try {
    const c = await api('/clinic');
    $('#openDot').className = 'dot ' + (c.open ? 'green' : 'grey');
    $('#openTxt').textContent = c.open ? 'Clinic is Open' : 'Clinic is Closed';
    $('#waitCount').textContent = c.waiting; $('#waitMin').textContent = c.waitMins;
  } catch { $('#openTxt').textContent = 'Status unavailable'; }
}
$('#codeForm').addEventListener('submit', async e => {
  e.preventDefault();
  const code = $('#code').value.trim().toUpperCase().replace(/^#/, '');
  if (!/^A\d{5}$/.test(code)) { $('#codeErr').textContent = 'Enter a code like A12123.'; return; }
  try { await api('/appointments/' + code); location.href = 'queue.html?code=' + code; }
  catch (err) { $('#codeErr').textContent = err.message; }
});
loadClinic(); setInterval(loadClinic, 15000);
