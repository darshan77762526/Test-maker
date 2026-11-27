const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { query } = require('../db');
const firebaseStore = require('../firebase');

function resolveJwtSecret() {
  if (process.env.JWT_SECRET && String(process.env.JWT_SECRET).trim()) {
    return String(process.env.JWT_SECRET).trim();
  }
  const deterministicSource = process.env.FIREBASE_PRIVATE_KEY || process.env.ADMIN_PASSWORD;
  if (process.env.VERCEL) {
    console.error('[CRITICAL] JWT_SECRET is not set on Vercel! Using deterministic SHA-256 fallback derived from configured credentials to prevent serverless cold-start session logouts.');
  }
  if (deterministicSource) {
    return crypto.createHash('sha256').update(String(deterministicSource)).digest('hex');
  }
  return crypto.randomBytes(32).toString('hex');
}

const JWT_SECRET = resolveJwtSecret();

function renderTerminationPage(reason = 'terminated_by_admin') {
  const isMultiple = reason === 'new_login_on_different_device';
  const isDisabled = reason === 'account_disabled_by_admin' || reason === 'account_deleted_by_admin';
  const title = isMultiple
    ? 'Multiple Device Access Detected'
    : (isDisabled ? 'Candidate Account Disabled' : 'Active Session Revoked');
  const message = isMultiple
    ? 'Your candidate account was logged in from another device. For examination security, only one device can access the platform at any given time.'
    : (isDisabled
      ? 'Your candidate account has been disabled by the Administrator. Active sessions and examination access have been suspended.'
      : 'Your examination session was forcefully terminated by the Administrator. Access to active tests and dashboard operations has been revoked.');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Session Terminated — National Testing Platform</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      background: radial-gradient(ellipse at center, #1e293b 0%, #0f172a 100%);
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .card {
      max-width: 480px;
      width: 100%;
      background: rgba(30, 41, 59, 0.95);
      border: 1px solid #334155;
      border-radius: 20px;
      padding: 36px 32px;
      text-align: center;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.7);
    }
    .badge {
      display: inline-block;
      padding: 6px 16px;
      background: #ef4444;
      color: #ffffff;
      font-weight: 800;
      font-size: 11px;
      letter-spacing: 0.1em;
      border-radius: 9999px;
      margin-bottom: 20px;
    }
    h1 {
      font-size: 22px;
      font-weight: 800;
      margin-bottom: 12px;
      color: #ffffff;
    }
    p {
      font-size: 14px;
      color: #94a3b8;
      line-height: 1.6;
      margin-bottom: 28px;
    }
    .btn {
      display: inline-block;
      width: 100%;
      padding: 13px 24px;
      background: #0284c7;
      color: #ffffff;
      font-weight: 700;
      font-size: 14px;
      border-radius: 10px;
      text-decoration: none;
      transition: background 0.15s ease;
    }
    .btn:hover { background: #0369a1; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">SESSION TERMINATED</div>
    <h1>${title}</h1>
    <p>${message}</p>
    <a href="/#/login" class="btn" onclick="localStorage.clear();">Return to Sign In</a>
  </div>
</body>
</html>`;
}

function isApiRequest(req) {
  const fullUrl = req.originalUrl || req.url || '';
  return fullUrl.startsWith('/api/') || Boolean(req.xhr) || Boolean(req.headers['accept']?.includes('application/json'));
}

function sendTerminatedResponse(req, res, reason, message) {
  if (!isApiRequest(req) && req.accepts('html')) {
    return res.status(401).send(renderTerminationPage(reason));
  }
  return res.status(401).json({
    error: 'SESSION_TERMINATED',
    reason,
    message
  });
}

async function authenticate(req, res, next) {
  try {
    let token = null;
    let isLaunchTicket = false;
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7).trim();
    } else if (req.query && req.query.ticket) {
      token = req.query.ticket;
      isLaunchTicket = true;
    } else if (req.query && req.query.token) {
      token = req.query.token;
    }

    if (!token) {
      if (!isApiRequest(req) && req.accepts('html')) {
        return res.status(401).send(renderTerminationPage('no_token'));
      }
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'No authorization token provided' });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
      if (isLaunchTicket && decoded.type === 'exam_ticket') {
        if (req.params && req.params.id && decoded.testId && String(decoded.testId) !== String(req.params.id)) {
          throw new Error('Ticket test scope mismatch');
        }
        token = decoded.sessionToken;
        decoded = jwt.verify(token, JWT_SECRET);
      }
    } catch (err) {
      if (!isApiRequest(req) && req.accepts('html')) {
        return res.status(401).send(renderTerminationPage('token_expired'));
      }
      return res.status(401).json({ error: 'INVALID_TOKEN', message: 'Session token expired or invalid' });
    }

    // 1. First Check Firebase Realtime Database for real-time termination & disabled status
    let fbSession = null;
    let fbUser = null;
    if (firebaseStore.isAvailable()) {
      try {
        [fbSession, fbUser] = await Promise.all([
          firebaseStore.getSessionByToken(token).catch(() => null),
          decoded && decoded.email ? firebaseStore.getUser(decoded.email).catch(() => null) : Promise.resolve(null)
        ]);
      } catch (e) {}
    }

    if (fbUser && fbUser.disabled) {
      query.run('UPDATE sessions SET is_active = 0, terminated_reason = ? WHERE token = ?', ['account_disabled_by_admin', token]).catch(() => {});
      return sendTerminatedResponse(req, res, 'account_disabled_by_admin', 'Your account has been disabled by the administrator.');
    }

    if (fbSession && fbSession.is_active === 0) {
      const reason = fbSession.terminated_reason || 'terminated_by_admin';
      query.run('UPDATE sessions SET is_active = 0, terminated_reason = ? WHERE token = ?', [reason, token]).catch(() => {});
      const msg = reason === 'account_disabled_by_admin'
        ? 'Your account has been disabled by the administrator.'
        : 'Your session has been terminated by the Administrator.';
      return sendTerminatedResponse(req, res, reason, msg);
    }

    // 2. Verify session in local SQLite database
    let session = await query.get(
      `SELECT s.*, u.name, u.email, u.role, u.disabled AS user_disabled, u.batch AS user_batch
       FROM sessions s 
       JOIN users u ON u.id = s.user_id 
       WHERE s.token = ?`,
      [token]
    ).catch(() => null);

    // If user is disabled or session is explicitly marked inactive in SQLite, block immediately
    if (session && session.user_disabled === 1) {
      query.run('UPDATE sessions SET is_active = 0, terminated_reason = ? WHERE token = ?', ['account_disabled_by_admin', token]).catch(() => {});
      return sendTerminatedResponse(req, res, 'account_disabled_by_admin', 'Your account has been disabled by the administrator.');
    }

    if (session && session.is_active !== 1) {
      const reason = session.terminated_reason || 'terminated_by_admin';
      const msg = reason === 'account_disabled_by_admin'
        ? 'Your account has been disabled by the administrator.'
        : 'Your session has been terminated by the Administrator.';
      return sendTerminatedResponse(req, res, reason, msg);
    }

    // 3. Serverless Cold-Start Session Recovery (ONLY IF NOT TERMINATED)
    // Always bind local SQLite users row by canonical email to prevent legacy user.id collisions across accounts
    if (!session && decoded && decoded.email) {
      await query.run(
        `INSERT OR IGNORE INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)`,
        [decoded.name || 'Candidate', decoded.email.toLowerCase(), 'SECURE_HASH', decoded.role || 'STUDENT']
      ).catch(() => {});

      const localUser = await query.get('SELECT id, name, email, role FROM users WHERE email = ?', [decoded.email.toLowerCase()]).catch(() => null);
      const sqliteUserId = (localUser && localUser.id) || decoded.userId || 1;
      const recoveredSessionId = (fbSession && fbSession.id) || decoded.sessionId || Date.now();

      await query.run(
        `INSERT OR REPLACE INTO sessions 
         (id, user_id, token, device_os, device_browser, device_type, screen_size, ip_address, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [recoveredSessionId, sqliteUserId, token, decoded.deviceOs || 'Client Device', decoded.deviceBrowser || 'Browser', 'desktop', '1920x1080', req.ip || '127.0.0.1']
      ).catch(() => {});

      session = {
        id: recoveredSessionId,
        user_id: decoded.userId || sqliteUserId,
        sqlite_user_id: sqliteUserId,
        name: decoded.name || (localUser && localUser.name) || 'Candidate',
        email: decoded.email.toLowerCase(),
        role: decoded.role || (localUser && localUser.role) || 'STUDENT',
        token,
        is_active: 1,
        device_os: decoded.deviceOs || 'Client Device',
        device_browser: decoded.deviceBrowser || 'Browser',
        ip_address: req.ip || '127.0.0.1',
        login_at: new Date().toISOString()
      };

      // Also ensure Firebase has active session record without colliding on ID 1
      if (firebaseStore.isAvailable() && !fbSession) {
        firebaseStore.saveSession({
          id: session.id,
          user_id: session.user_id,
          user_name: session.name,
          user_email: session.email,
          token,
          device_os: session.device_os,
          device_browser: session.device_browser,
          device_type: 'desktop',
          screen_size: '1920x1080',
          ip_address: session.ip_address,
          is_active: 1,
          login_at: new Date().toISOString(),
          last_ping_at: new Date().toISOString()
        }).catch(() => {});
      }
    }

    if (!session) {
      return res.status(401).json({ error: 'SESSION_NOT_FOUND', message: 'Session does not exist' });
    }

    // Touch last_ping_at
    query.run('UPDATE sessions SET last_ping_at = CURRENT_TIMESTAMP WHERE id = ?', [session.id]).catch(() => {});

    req.user = {
      id: (decoded && decoded.userId) || session.user_id,
      sqliteId: session.sqlite_user_id || session.user_id,
      name: (decoded && decoded.name) || session.name,
      email: ((decoded && decoded.email) || session.email || '').toLowerCase(),
      role: (decoded && decoded.role) || session.role,
      batch: (fbUser && fbUser.batch !== undefined ? fbUser.batch : null) ?? session.user_batch ?? (decoded && decoded.batch) ?? ''
    };

    req.session = {
      id: session.id,
      token: session.token,
      deviceOs: session.device_os,
      deviceBrowser: session.device_browser,
      ipAddress: session.ip_address,
      loginAt: session.login_at
    };

    next();
  } catch (error) {
    console.error('Auth middleware error:', error);
    return res.status(500).json({ error: 'AUTH_ERROR', message: 'Server authentication failure' });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'ADMIN') {
    return res.status(403).json({ error: 'FORBIDDEN', message: 'Administrator privileges required' });
  }
  next();
}

module.exports = {
  authenticate,
  requireAdmin,
  JWT_SECRET,
  renderTerminationPage
};
