/**
 * Core Application Router and State Controller
 * Features:
 * - Active Session Enforcement & Instant Termination Alerting
 * - Authenticated Fetch Interceptor with Automatic Session Validation
 * - Client Heartbeat Poller for Real-time Device Lockouts
 */
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
window.escapeHtml = escapeHtml;

window.App = {
  escapeHtml,
  token: (localStorage.getItem('cbt_token') || '').replace(/[\r\n]/g, '').trim() || null,
  user: (() => {
    try { return JSON.parse(localStorage.getItem('cbt_user') || 'null'); } catch (e) { return null; }
  })(),
  currentRoute: '',
  heartbeatTimer: null,

  async safeJson(res) {
    const rawText = await res.text();
    if (!rawText || !rawText.trim()) {
      return res.ok ? {} : { error: `Empty server response (HTTP ${res.status})` };
    }
    try {
      return JSON.parse(rawText);
    } catch (e) {
      if (res.status === 413 || /PAYLOAD_TOO_LARGE|Entity Too Large/i.test(rawText)) {
        return { error: 'Payload exceeded single-request limit (HTTP 413).' };
      }
      const cleanMsg = rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      return { error: `Server returned non-JSON response (HTTP ${res.status}): ${cleanMsg.slice(0, 140) || 'Invalid response'}` };
    }
  },

  init() {
    this.bindEvents();
    this.updateNav();
    this.route();
    window.addEventListener('hashchange', () => this.route());

    // Start background session verification if logged in
    if (this.token) {
      this.startHeartbeat();
    }
  },

  bindEvents() {
    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', () => this.logout());
    }
  },

  setAuth(token, user) {
    const cleanToken = String(token || '').replace(/[\r\n]/g, '').trim();
    this.token = cleanToken;
    this.user = user;
    localStorage.setItem('cbt_token', cleanToken);
    localStorage.setItem('cbt_user', JSON.stringify(user));
    this.updateNav();
    this.startHeartbeat();
  },

  async apiFetch(url, options = {}) {
    const headers = options.headers || {};
    if (this.token) {
      headers['Authorization'] = 'Bearer ' + this.token;
    }
    headers['x-timezone-offset'] = new Date().getTimezoneOffset().toString();
    options.headers = headers;
    if (!options.cache) options.cache = 'no-store';

    const res = await fetch(url, options);
    if (res.status === 401) {
      try {
        const cloned = res.clone();
        const data = await this.safeJson(cloned);
        if (data.error === 'SESSION_TERMINATED') {
          this.showSessionTerminated(data.message, data.reason);
        } else if (data.error === 'INVALID_TOKEN' || data.error === 'UNAUTHORIZED' || data.error === 'SESSION_NOT_FOUND') {
          localStorage.removeItem('cbt_token');
          localStorage.removeItem('cbt_user');
          this.token = null;
          this.user = null;
          this.updateNav();
          window.location.hash = '#/login';
        }
      } catch (e) {}
    }
    return res;
  },

  async launchTestWindow(testId, isRetake = false) {
    if (!this.token) {
      this.toast('Please sign in first.', 'error');
      return;
    }
    // Open window synchronously inside click gesture to avoid iOS/Safari popup blockers
    const win = window.open('about:blank', '_blank');
    try {
      const res = await this.apiFetch(`/api/tests/${testId}/launch-ticket`, { method: 'POST' });
      const data = await this.safeJson(res);
      if (!res.ok || !data.ticket) {
        throw new Error(data.error || 'Could not authorize exam launch');
      }
      const tz = new Date().getTimezoneOffset();
      const targetUrl = `/api/tests/${testId}/run?ticket=${encodeURIComponent(data.ticket)}${isRetake ? '&retake=1' : ''}&tz=${tz}`;
      if (win && !win.closed) {
        win.location.href = targetUrl;
      } else {
        window.location.href = targetUrl;
      }
    } catch (err) {
      if (win && !win.closed) win.close();
      this.toast(err.message || 'Launch failed', 'error');
    }
  },

  startHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    const checkPing = async () => {
      if (!this.token) return;
      try {
        const res = await fetch('/api/sessions/ping', {
          method: 'POST',
          headers: {
            'Authorization': 'Bearer ' + this.token,
            'Content-Type': 'application/json',
            'x-screen-size': window.innerWidth + 'x' + window.innerHeight
          }
        });
        const data = await this.safeJson(res);
        if (!res.ok || data.error === 'SESSION_TERMINATED') {
          clearInterval(this.heartbeatTimer);
          this.showSessionTerminated(
            data.message || 'Your examination session has been terminated by the Administrator.',
            data.reason || 'terminated_by_admin'
          );
        }
      } catch (e) {}
    };

    // Adaptive 20-second dashboard heartbeat reduces serverless + Firebase reads cleanly
    checkPing();
    this.heartbeatTimer = setInterval(checkPing, 20000);
  },

  showSessionTerminated(message, reason) {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    const modal = document.getElementById('modal-session-terminated');
    if (!modal) return;

    const titleEl = document.getElementById('term-modal-title');
    const msgEl = document.getElementById('term-modal-msg');

    if (reason === 'new_login_on_different_device') {
      if (titleEl) titleEl.innerText = 'Multiple Device Login Detected';
      if (msgEl) msgEl.innerText = 'Your candidate account was logged in from another device. For examination security, only one device session can be active at a time.';
    } else if (reason === 'account_disabled_by_admin') {
      if (titleEl) titleEl.innerText = 'Account Disabled';
      if (msgEl) msgEl.innerText = message || 'Your account has been disabled by the administrator.';
    } else {
      if (titleEl) titleEl.innerText = 'Session Terminated';
      if (msgEl) msgEl.innerText = message || 'Your examination session has been terminated by the Administrator.';
    }

    modal.classList.remove('hidden');
  },

  handleTerminatedAcknowledge() {
    localStorage.removeItem('cbt_token');
    localStorage.removeItem('cbt_user');
    this.token = null;
    this.user = null;
    this.updateNav();

    const modal = document.getElementById('modal-session-terminated');
    if (modal) modal.classList.add('hidden');

    window.location.hash = '#/login';
    this.toast('Session terminated. You have been logged out.', 'info');
  },

  async logout() {
    try {
      if (this.token) {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + this.token }
        });
      }
    } catch (e) {}
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    localStorage.removeItem('cbt_token');
    localStorage.removeItem('cbt_user');
    this.token = null;
    this.user = null;
    this.updateNav();
    window.location.hash = '#/login';
    this.toast('You have been securely logged out.', 'info');
  },

  updateNav() {
    const navUserInfo = document.getElementById('nav-user-info');
    const navUserName = document.getElementById('nav-user-name');
    const navUserRole = document.getElementById('nav-user-role');

    if (this.token && this.user) {
      navUserInfo.classList.remove('hidden');
      navUserName.innerText = this.user.name;
      navUserRole.innerText = this.user.role === 'ADMIN' ? 'Administrator' : 'Candidate';
    } else {
      navUserInfo.classList.add('hidden');
    }
  },

  toast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const el = document.createElement('div');
    const bg = type === 'error' ? 'bg-red-600' : type === 'success' ? 'bg-emerald-600' : 'bg-slate-800';
    const icon = type === 'error' ? 'fa-circle-exclamation' : type === 'success' ? 'fa-circle-check' : 'fa-circle-info';

    el.className = `${bg} text-white px-4 py-3 rounded-xl shadow-xl text-xs font-semibold flex items-center gap-2.5 pointer-events-auto transform transition-all duration-300 translate-y-2 opacity-0`;
    el.innerHTML = `<i class="fa-solid ${icon}"></i><span>${escapeHtml(message)}</span>`;
    container.appendChild(el);

    requestAnimationFrame(() => {
      el.classList.remove('translate-y-2', 'opacity-0');
    });

    setTimeout(() => {
      el.classList.add('opacity-0', 'translate-y-2');
      setTimeout(() => el.remove(), 300);
    }, 4000);
  },

  route() {
    let hash = window.location.hash || '#/login';
    this.currentRoute = hash;

    // Check authorization gates
    if (!this.token) {
      if (hash !== '#/register') {
        hash = '#/login';
        window.location.hash = '#/login';
      }
    } else {
      if (hash === '#/login' || hash === '#/register' || hash === '#/') {
        hash = this.user?.role === 'ADMIN' ? '#/admin' : '#/student';
        window.location.hash = hash;
      }
    }

    // Role guard for admin
    if (hash.startsWith('#/admin') && this.user?.role !== 'ADMIN') {
      this.toast('Administrator access required.', 'error');
      window.location.hash = '#/student';
      return;
    }

    // Toggle view containers
    const views = ['login', 'register', 'student', 'admin'];
    views.forEach(v => {
      const el = document.getElementById(`view-${v}`);
      if (el) el.classList.add('hidden');
    });

    if (hash === '#/login') {
      document.getElementById('view-login')?.classList.remove('hidden');
    } else if (hash === '#/register') {
      document.getElementById('view-register')?.classList.remove('hidden');
    } else if (hash.startsWith('#/student')) {
      document.getElementById('view-student')?.classList.remove('hidden');
      if (window.StudentModule) window.StudentModule.loadDashboard();
    } else if (hash.startsWith('#/admin')) {
      document.getElementById('view-admin')?.classList.remove('hidden');
      if (window.AdminModule) window.AdminModule.loadDashboard();
    }
  }
};

window.addEventListener('DOMContentLoaded', () => {
  window.App.init();
});
