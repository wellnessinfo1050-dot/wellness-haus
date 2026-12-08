import { supabaseConfig } from './supabase-config.js';

const loginPanel = document.querySelector('#loginPanel');
const ownerShell = document.querySelector('#ownerShell');
const authStatus = document.querySelector('#authStatus');
const dashboardStatus = document.querySelector('#dashboardStatus');
const loginButton = document.querySelector('#loginButton');
let client;
let clients = [];
let appointments = [];
let services = [];
let currentUserId = null;
let authRevision = 0;
let loadRevision = 0;
const savingAppointments = new Set();

function clearPrivateData() {
  clients = [];
  appointments = [];
  services = [];
  loadRevision++;
  for (const id of ['overviewAppointments', 'allAppointments', 'clientTable']) {
    document.getElementById(id).replaceChildren();
  }
  for (const id of ['clientCount', 'upcomingCount', 'consultationCount']) {
    document.getElementById(id).textContent = '—';
  }
  document.querySelector('#clientSearch').value = '';
  dashboardStatus.textContent = '';
  ownerShell.hidden = true;
  loginPanel.hidden = false;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const dateTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

function upcoming() {
  return appointments.filter(row => ['pending', 'confirmed'].includes(row.status)
    && new Date(row.ends_at).getTime() > Date.now());
}

function appointmentCard(row) {
  const person = clients.find(item => item.id === row.client_id);
  const service = services.find(item => item.id === row.service_id
    && item.duration_minutes === row.duration_minutes);
  const card = element('article', undefined, 'owner-appointment');
  card.append(element('h3', row.kind === 'block' ? 'Blocked time'
    : person ? `${person.first_name} ${person.last_name}`.trim() : 'Client unavailable'));
  card.append(element('p', dateTime.format(new Date(row.starts_at))));
  card.append(element('p', `${service?.name || row.kind} · ${row.duration_minutes || Math.round((new Date(row.ends_at) - new Date(row.starts_at)) / 60000)} min · ${row.status.replaceAll('_', ' ')}`));
  if (row.address) card.append(element('p', row.address));
  if (row.meeting_type) card.append(element('p', `Meeting: ${row.meeting_type}`));
  if (row.total_cents !== null) card.append(element('p', `Service total: ${new Intl.NumberFormat('en-US', {style:'currency', currency:'USD'}).format(row.total_cents / 100)}`));
  if (person) card.append(element('p', `${person.email} · ${person.phone}`));
  if (Array.isArray(row.addons) && row.addons.length) {
    card.append(element('p', 'Add-ons: ' + row.addons.map(addon =>
      typeof addon === 'string' ? addon : addon.name || addon.id || 'Add-on').join(', ')));
  }
  if (row.scraping_notes) card.append(element('p', `Scraping focus: ${row.scraping_notes}`));
  if (row.kind !== 'block' && ['pending', 'confirmed'].includes(row.status)) {
    const actions = element('div', undefined, 'appointment-actions');
    if (row.status === 'pending') {
      const confirm = element('button', 'Confirm appointment');
      confirm.type = 'button';
      confirm.disabled = savingAppointments.has(row.id);
      confirm.addEventListener('click', () => updateAppointmentStatus(row, 'confirmed'));
      actions.append(confirm);
    }
    const cancel = element('button', 'Cancel appointment');
    cancel.type = 'button';
    cancel.disabled = savingAppointments.has(row.id);
    cancel.addEventListener('click', () => updateAppointmentStatus(row, 'cancelled'));
    actions.append(cancel);
    card.append(actions);
    card.append(element('small', 'Status changes do not send a message or collect payment. Contact the client directly.'));
  }
  return card;
}

async function updateAppointmentStatus(row, nextStatus) {
  if (!currentUserId || savingAppointments.has(row.id)) return;
  const label = nextStatus === 'confirmed' ? 'Confirm this appointment?' : 'Cancel this appointment and release its calendar time?';
  if (!window.confirm(label + ' No client notification will be sent.')) return;
  const userId = currentUserId;
  savingAppointments.add(row.id);
  renderAppointments();
  dashboardStatus.textContent = 'Saving appointment…';
  try {
    const { data, error } = await client.from('wh_appointments')
      .update({status: nextStatus}).eq('id', row.id).eq('status', row.status).select('id');
    if (userId !== currentUserId) return;
    if (error) throw error;
    if (!data?.length) {
      await loadDashboard();
      dashboardStatus.textContent = 'This appointment changed elsewhere. Records have been refreshed.';
    } else {
      await loadDashboard();
      dashboardStatus.textContent = nextStatus === 'confirmed'
        ? 'Appointment confirmed. Contact the client directly; no message was sent.'
        : 'Appointment cancelled and calendar time released. No message was sent.';
    }
  } catch {
    if (userId === currentUserId) dashboardStatus.textContent = 'Unable to save. Refresh to check the current status before retrying.';
  } finally {
    savingAppointments.delete(row.id);
    if (userId === currentUserId) renderAppointments();
  }
}

function renderAppointments() {
  const next = upcoming();
  document.querySelector('#upcomingCount').textContent = next.filter(row => row.kind !== 'block').length;
  document.querySelector('#consultationCount').textContent = next.filter(row => row.kind === 'consultation').length;
  const overview = document.querySelector('#overviewAppointments');
  const all = document.querySelector('#allAppointments');
  overview.replaceChildren(...next.slice(0, 3).map(appointmentCard));
  if (!next.length) overview.append(element('p', 'No upcoming appointments.'));
  const rows = document.querySelector('#appointmentFilter').value === 'all' ? appointments : next;
  all.replaceChildren(...rows.map(appointmentCard));
  if (!rows.length) all.append(element('p', 'No appointments to show.'));
}

function renderClients() {
  const query = document.querySelector('#clientSearch').value.trim().toLowerCase();
  const rows = clients.filter(row => `${row.first_name} ${row.last_name} ${row.email} ${row.phone}`.toLowerCase().includes(query));
  const table = document.querySelector('#clientTable');
  table.replaceChildren(...rows.map(row => {
    const tr = element('tr');
    const visits = appointments.filter(appointment => appointment.client_id === row.id
      && appointment.status === 'completed' && appointment.kind === 'massage').length;
    for (const value of [`${row.first_name} ${row.last_name}`.trim(), row.email, row.phone, visits]) {
      tr.append(element('td', value));
    }
    return tr;
  }));
  if (!rows.length) {
    const td = element('td', 'No clients to show.');
    td.colSpan = 4;
    const tr = element('tr');
    tr.append(td);
    table.append(tr);
  }
}

async function readAll(table, order, userId) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    if (userId !== currentUserId) throw new Error('Session changed');
    const { data, error } = await client.from(table).select('*').order(order).order('id').range(offset, offset + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

async function loadDashboard() {
  if (!currentUserId) return;
  const revision = ++loadRevision;
  const userId = currentUserId;
  dashboardStatus.textContent = 'Loading your dashboard…';
  document.querySelector('#refreshData').disabled = true;
  try {
    const [clientRows, appointmentRows, serviceRows] = await Promise.all([
      readAll('wh_clients', 'created_at', userId),
      readAll('wh_appointments', 'starts_at', userId),
      readAll('wh_services', 'name', userId),
    ]);
    if (revision !== loadRevision || userId !== currentUserId) return;
    clients = clientRows;
    appointments = appointmentRows;
    services = serviceRows;
    document.querySelector('#clientCount').textContent = clients.length;
    renderAppointments();
    renderClients();
    dashboardStatus.textContent = 'Up to date. Times shown in Atlanta time.';
  } catch {
    if (revision === loadRevision) dashboardStatus.textContent = 'Unable to load your records. Check your connection and click Refresh.';
  } finally {
    if (revision === loadRevision) document.querySelector('#refreshData').disabled = false;
  }
}

async function applySession(session) {
  const revision = ++authRevision;
  const userId = session?.user?.id;
  if (userId && userId === currentUserId) return;
  currentUserId = null;
  clearPrivateData();
  if (!userId) { authStatus.textContent = 'Sign in with your owner email and password.'; return; }
  authStatus.textContent = 'Checking owner access…';
  try {
    const { data, error } = await client.from('wh_staff').select('user_id').eq('user_id', userId).maybeSingle();
    if (revision !== authRevision) return;
    if (error) throw error;
    if (!data) { authStatus.textContent = 'This account has no owner access. Please use the owner login.'; return; }
    currentUserId = userId;
    loginPanel.hidden = true;
    ownerShell.hidden = false;
    await loadDashboard();
  } catch {
    if (revision === authRevision) authStatus.textContent = 'Unable to verify owner access. Please try signing in again.';
  }
}

function go(view) {
  document.querySelectorAll('.view').forEach(node => node.classList.toggle('active', node.id === view));
  document.querySelectorAll('[data-view]').forEach(node => node.classList.toggle('active', node.dataset.view === view));
}
document.querySelectorAll('[data-view], [data-go]').forEach(button => button.addEventListener('click', () => go(button.dataset.view || button.dataset.go)));
document.querySelector('#appointmentFilter').addEventListener('change', renderAppointments);
document.querySelector('#clientSearch').addEventListener('input', renderClients);
document.querySelector('#refreshData').addEventListener('click', loadDashboard);
document.querySelector('#loginForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (!client) return;
  loginButton.disabled = true;
  authStatus.textContent = 'Signing in…';
  try {
    const { error } = await client.auth.signInWithPassword({
      email: document.querySelector('#ownerEmail').value.trim(),
      password: document.querySelector('#ownerPassword').value,
    });
    if (error) authStatus.textContent = 'Unable to sign in. Check your email and password, then try again.';
  } catch { authStatus.textContent = 'Unable to connect. Please try again.'; }
  finally { document.querySelector('#ownerPassword').value = ''; loginButton.disabled = false; }
});
document.querySelector('#signOut').addEventListener('click', async () => {
  currentUserId = null;
  authRevision++;
  clearPrivateData();
  authStatus.textContent = 'Signing out…';
  try {
    const { error } = await client.auth.signOut({ scope: 'local' });
    authStatus.textContent = error ? 'Sign-out could not finish. Please close this tab and try again.' : 'You have signed out.';
  } catch { authStatus.textContent = 'Sign-out could not finish. Please close this tab and try again.'; }
});
document.querySelector('#todayLabel').textContent = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', weekday: 'long', month: 'long', day: 'numeric',
}).format(new Date()).toUpperCase();

try {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm');
  client = createClient(supabaseConfig.url, supabaseConfig.publishableKey);
  client.auth.onAuthStateChange((_event, session) => {
    // Avoid awaiting Supabase requests from inside the auth callback.
    setTimeout(() => applySession(session), 0);
  });
  loginButton.disabled = false;
} catch { authStatus.textContent = 'Unable to load sign-in. Check your connection and refresh this page.'; }
