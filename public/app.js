const API = '/api';
let token = sessionStorage.getItem('attendance_token');
let currentUser = sessionStorage.getItem('attendance_user') || '';
let currentDisplay = sessionStorage.getItem('attendance_display') || '';

function $(id) { return document.getElementById(id); }

function showToast(msg, type) {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.className = 'toast ' + type + ' show';
  clearTimeout(t._hide);
  t._hide = setTimeout(() => t.classList.remove('show'), 3000);
}

function showLoading(v) {
  let overlay = document.getElementById('loadingOverlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'loadingOverlay';
    overlay.className = 'loading-overlay';
    overlay.innerHTML = '<div class="spinner"></div>';
    document.body.appendChild(overlay);
  }
  overlay.classList.toggle('active', v);
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['x-session-token'] = token;

  const res = await fetch(API + path, {
    headers,
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401) {
    sessionStorage.clear();
    token = null;
    currentUser = '';
    render();
    return null;
  }

  return res.json();
}

function render() {
  const app = document.getElementById('app');
  if (!token) {
    renderLogin(app);
  } else {
    renderDashboard(app);
  }
}

function renderLogin(container) {
  container.innerHTML = `
    <div class="card login-card">
      <h1>PMS Attendance Tracking System</h1>
      <p class="subtitle">Sign in with your username</p>
      <div class="form-group">
        <label for="username">Username</label>
        <input type="text" id="username" placeholder="Enter your username" autocomplete="off" autocapitalize="off">
      </div>
      <button class="btn btn-primary" id="loginBtn" onclick="handleLogin()">Sign In</button>
      <div class="error" id="error"></div>
    </div>
  `;

  document.getElementById('username').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleLogin();
  });
}

window.handleLogin = async function() {
  const username = document.getElementById('username').value.trim();
  const error = document.getElementById('error');
  const btn = document.getElementById('loginBtn');

  error.textContent = '';
  if (!username) { error.textContent = 'Please enter your username'; return; }

  btn.disabled = true;
  btn.textContent = 'Signing in...';

  const result = await api('/auth', {
    method: 'POST',
    body: { username },
  });

  btn.disabled = false;
  btn.textContent = 'Sign In';

  if (result && result.success) {
    token = result.token;
    currentUser = username;
    currentDisplay = result.displayName || username;
    sessionStorage.setItem('attendance_token', token);
    sessionStorage.setItem('attendance_user', username);
    sessionStorage.setItem('attendance_display', currentDisplay);
    render();
  } else if (result) {
    error.textContent = result.message;
  }
};

function renderDashboard(container) {
  container.innerHTML = `
    <div class="header">
      <h1>PMS Attendance Tracking System</h1>
      <div class="header-right">
        <span class="user-badge" id="userBadge">${escapeHtml(currentDisplay)}</span>
        <button class="btn-logout" onclick="handleLogout()">Logout</button>
      </div>
    </div>

    <div class="card clock-card">
      <div class="live-time" id="liveTime">--:--:--</div>
      <div class="live-date" id="liveDate">Loading...</div>
      <div class="status-badge status-away" id="statusBadge"><span>&#9679;</span> Not punched in</div>
      <div class="punch-info" id="punchInfo"></div>
      <button class="btn btn-punch-in" id="punchBtn" onclick="handlePunch()">Punch In</button>
    </div>

    <div class="section-title">Recent Attendance</div>
    <div class="history-list" id="historyList">
      <div class="empty-state">Loading...</div>
    </div>
  `;

  loadStatus();
  loadHistory();
  startClock();
}

function startClock() {
  function tick() {
    const now = new Date();
    document.getElementById('liveTime').textContent =
      String(now.getHours()).padStart(2, '0') + ':' +
      String(now.getMinutes()).padStart(2, '0') + ':' +
      String(now.getSeconds()).padStart(2, '0');
  }
  tick();
  clearInterval(window._clockInterval);
  window._clockInterval = setInterval(tick, 1000);
}

async function loadStatus() {
  const result = await api('/status');
  if (result) updateUI(result);
}

function formatLoc(loc) {
  return loc ? ` [${locLink(loc)}]` : '';
}

// Location text ends with "lat, lng" (optionally in brackets); link it to Google Maps
function locLink(loc) {
  const m = loc.match(/(-?\d+(?:\.\d+)?), (-?\d+(?:\.\d+)?)\)?$/);
  if (!m) return escapeHtml(loc);
  const label = loc.slice(0, m.index).replace(/ \($/, '') || loc;
  return `<a class="loc-link" href="https://www.google.com/maps?q=${m[1]},${m[2]}" target="_blank" rel="noopener">${escapeHtml(label)}</a>`;
}

function updateUI(status) {
  const el = (id) => document.getElementById(id);
  const today = new Date().toISOString().split('T')[0];
  const dateEl = el('liveDate');
  if (dateEl) dateEl.textContent = today;

  const badge = el('statusBadge');
  const info = el('punchInfo');
  const btn = el('punchBtn');

  if (!badge) return;

  if (!status.punchedIn) {
    badge.className = 'status-badge status-away';
    badge.innerHTML = '<span>&#9679;</span> Not punched in';
    if (info) info.textContent = '';
    if (btn) { btn.textContent = 'Punch In'; btn.className = 'btn btn-punch-in'; btn.disabled = false; }
  } else if (status.punchedIn && !status.punchedOut) {
    badge.className = 'status-badge status-in';
    badge.innerHTML = '<span>&#9679;</span> Punched In';
    if (info) info.innerHTML = 'In at ' + escapeHtml(status.punchInTime) + formatLoc(status.inLocation);
    if (btn) { btn.textContent = 'Punch Out'; btn.className = 'btn btn-punch-out'; btn.disabled = false; }
  } else {
    badge.className = 'status-badge status-out';
    badge.innerHTML = '<span>&#9679;</span> Completed';
    const dur = status.duration ? ` (${status.duration}h)` : '';
    if (info) info.innerHTML = 'In: ' + escapeHtml(status.punchInTime) + formatLoc(status.inLocation) + '  |  Out: ' + escapeHtml(status.punchOutTime) + formatLoc(status.outLocation) + escapeHtml(dur);
    if (btn) { btn.textContent = 'Done for today \u2705'; btn.disabled = true; }
  }
}

let punchInProgress = false;

function getLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Location not supported by your browser'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      () => reject(new Error('Location permission denied. Allow location access to punch.')),
      { timeout: 10000, enableHighAccuracy: true }
    );
  });
}

window.handlePunch = async function() {
  if (punchInProgress) return;
  punchInProgress = true;
  const btn = document.getElementById('punchBtn');
  if (btn) btn.disabled = true;

  const action = document.getElementById('punchBtn').textContent.includes('Punch Out') ? 'punch-out' : 'punch-in';

  let loc;
  try {
    loc = await getLocation();
  } catch (err) {
    showToast(err.message, 'error');
    punchInProgress = false;
    if (btn) btn.disabled = false;
    return;
  }

  const body = { latitude: loc.latitude, longitude: loc.longitude };
  const result = await api('/' + action, { method: 'POST', body });

  punchInProgress = false;
  if (result && result.success) {
    showToast(result.message + ' from ' + result.location, 'success');
    loadStatus();
    loadHistory();
  } else if (result) {
    showToast(result.message, 'error');
    loadStatus();
  } else {
    if (btn) btn.disabled = false;
  }
};

async function loadHistory() {
  const records = await api('/history');
  const list = document.getElementById('historyList');
  if (!list) return;

  if (!records || records.length === 0) {
    list.innerHTML = '<div class="empty-state">No records yet</div>';
    return;
  }

  list.innerHTML = records.map(r => {
    const out = r.punchOut && r.punchOut !== '---'
      ? `<span class="h-out">${escapeHtml(r.punchOut)}</span>`
      : '<span class="h-miss">--:--</span>';
    const inLoc = r.inLocation ? ` <span class="h-loc">${locLink(r.inLocation)}</span>` : '';
    const outLoc = r.outLocation ? ` <span class="h-loc">${locLink(r.outLocation)}</span>` : '';
    const dur = r.duration ? ` <span class="h-dur">${escapeHtml(r.duration)}h</span>` : '';
    return `<div class="history-item">
      <div>
        <div class="h-date">${escapeHtml(r.date)}</div>
        <span class="h-in">${escapeHtml(r.punchIn)}</span>${inLoc} &ndash; ${out}${outLoc}
      </div>
      <span class="h-status present">${dur || escapeHtml(r.status)}</span>
    </div>`;
  }).join('');
}

window.handleLogout = function() {
  sessionStorage.clear();
  token = null;
  currentUser = '';
  render();
};

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

document.addEventListener('DOMContentLoaded', render);
