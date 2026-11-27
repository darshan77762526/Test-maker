const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { query } = require('../db');
const { authenticate, JWT_SECRET } = require('../middleware/auth');
const { parseDevice } = require('../middleware/device');
const firebaseStore = require('../firebase');

// Email regex validation
const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;
const REGISTER_WINDOW_MS = 60 * 60 * 1000;
const REGISTER_MAX_ACCOUNTS = 5;

function extractClientIp(req) {
  let ip = req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.ip || req.socket?.remoteAddress || '127.0.0.1';
  if (typeof ip === 'string' && ip.includes(',')) {
    ip = ip.split(',')[0].trim();
  }
  ip = String(ip || '127.0.0.1').trim();
  if (ip.startsWith('::ffff:')) {
    ip = ip.replace('::ffff:', '');
  }
  return ip || '127.0.0.1';
}

function createSlidingWindowLimiter({ windowMs, maxRequests, keyFn, buildErrorMessage }) {
  const buckets = new Map();

  function sweepExpired(now) {
    for (const [k, timestamps] of buckets.entries()) {
      const recent = timestamps.filter(ts => now - ts < windowMs);
      if (recent.length === 0) buckets.delete(k);
      else buckets.set(k, recent);
    }
  }

  return function slidingWindowMiddleware(req, res, next) {
    const now = Date.now();
    if (buckets.size > 1500) {
      sweepExpired(now);
    }

    const key = keyFn(req);
    const prev = buckets.get(key) || [];
    const active = prev.filter(ts => now - ts < windowMs);

    if (active.length >= maxRequests) {
      const oldestActive = active[0] || now;
      const retryAfterMs = Math.max(1000, windowMs - (now - oldestActive));
      const retryAfterSeconds = Math.ceil(retryAfterMs / 1000);
      buckets.set(key, active);
      res.set('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        error: buildErrorMessage(retryAfterSeconds),
        retryAfterSeconds
      });
    }

    active.push(now);
    buckets.set(key, active);
    return next();
  };
}

const registerRateLimiter = createSlidingWindowLimiter({
  windowMs: REGISTER_WINDOW_MS,
  maxRequests: REGISTER_MAX_ACCOUNTS,
  keyFn: (req) => `reg:${extractClientIp(req)}`,
  buildErrorMessage: (secs) => {
    const mins = Math.ceil(secs / 60);
    return `Too many registrations from this IP (max 5 accounts per hour). Please try again in ${mins} minute(s) (${secs}s).`;
  }
});

const loginRateLimiter = createSlidingWindowLimiter({
  windowMs: LOGIN_WINDOW_MS,
  maxRequests: LOGIN_MAX_ATTEMPTS,
  keyFn: (req) => {
    const ip = extractClientIp(req);
    const email = String(req.body?.email || '_').trim().toLowerCase() || '_';
    return `login:${ip}|${email}`;
  },
  buildErrorMessage: (secs) => {
    const mins = Math.ceil(secs / 60);
    return `Too many login attempts. Please wait ${mins} minute(s) (${secs}s) before trying again.`;
  }
});

/**
 * POST /api/auth/register
 * Student self-registration with valid Gmail / Email & Password
 */
router.post('/register', registerRateLimiter, async (req, res) => {
  try {
    const { name, email, password, batch } = req.body;
    const cleanBatch = String(batch || '').trim().slice(0, 40);

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Name is required' });
    }

    if (!email || !EMAIL_REGEX.test(email.trim().toLowerCase())) {
      return res.status(400).json({ error: 'Please provide a valid, real email address (e.g. yourname@gmail.com)' });
    }

    if (typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim();
    const cleanPassword = password.trim();

    if (!cleanPassword || cleanPassword.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    // Check if email already registered (SQLite or Firebase)
    let existing = await query.get('SELECT id FROM users WHERE email = ?', [cleanEmail]).catch(() => null);
    if (!existing && firebaseStore.isAvailable()) {
      existing = await firebaseStore.getUser(cleanEmail);
    }
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists. Please log in.' });
    }

    const passwordHash = await bcrypt.hash(cleanPassword, 10);
    const uniqueUserId = Date.now();
    await query.run(
      'INSERT INTO users (id, name, email, password_hash, role, batch) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, name = excluded.name, role = excluded.role, batch = excluded.batch',
      [uniqueUserId, cleanName, cleanEmail, passwordHash, 'STUDENT', cleanBatch]
    ).catch(async () => {
      await query.run(
        'INSERT INTO users (name, email, password_hash, role, batch) VALUES (?, ?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, name = excluded.name, role = excluded.role, batch = excluded.batch',
        [cleanName, cleanEmail, passwordHash, 'STUDENT', cleanBatch]
      );
    });

    const savedRow = await query.get('SELECT id FROM users WHERE email = ?', [cleanEmail]).catch(() => null);
    const userId = (savedRow && savedRow.id) || uniqueUserId;

    // Sync to Firebase Cloud with password hash & batch for serverless persistence
    if (firebaseStore.isAvailable()) {
      await firebaseStore.saveUser({
        id: userId,
        name: cleanName,
        email: cleanEmail,
        password_hash: passwordHash,
        role: 'STUDENT',
        batch: cleanBatch,
        createdAt: new Date().toISOString()
      }).catch(err => console.error('[Firebase] saveUser error:', err.message));
    }

    return res.status(201).json({
      message: 'Account created successfully! You can now log in.',
      userId
    });
  } catch (error) {
    console.error('Registration error:', error);
    return res.status(500).json({ error: 'Internal server error during registration' });
  }
});

/**
 * POST /api/auth/login
 * Authenticates user, captures device details, terminates existing sessions
 */
router.post('/login', loginRateLimiter, parseDevice, async (req, res) => {
  try {
    const { email, password, screenSize } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = typeof password === 'string' ? password.trim() : '';

    let user = await query.get('SELECT * FROM users WHERE email = ?', [cleanEmail]).catch(() => null);

    // Retrieve cloud profile from Firebase
    let fbUser = null;
    if (firebaseStore.isAvailable()) {
      try {
        fbUser = await firebaseStore.getUser(cleanEmail);
      } catch (e) {}
    }

    // Auto-heal / restore user from Firebase if not in local SQLite container
    if (!user && fbUser) {
      user = {
        id: fbUser.id || Date.now(),
        name: fbUser.name,
        email: fbUser.email,
        password_hash: fbUser.password_hash || '',
        role: fbUser.role || 'STUDENT',
        batch: fbUser.batch || ''
      };
      await query.run(
        'INSERT INTO users (name, email, password_hash, role, batch) VALUES (?, ?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, name = excluded.name, role = excluded.role, batch = excluded.batch',
        [user.name, user.email, user.password_hash, user.role, user.batch]
      ).catch(() => {});
      const localRow = await query.get('SELECT id FROM users WHERE email = ?', [cleanEmail]).catch(() => null);
      if (localRow) user.sqliteId = localRow.id;
    } else if (user && fbUser && fbUser.batch !== undefined && fbUser.batch !== user.batch) {
      user.batch = fbUser.batch;
      await query.run('UPDATE users SET batch = ? WHERE email = ?', [fbUser.batch || '', cleanEmail]).catch(() => {});
    }

    // Keep canonical Firebase ID across cold SQLite restarts while tracking local SQLite row ID
    if (user && fbUser && fbUser.id && user.id !== fbUser.id) {
      user.sqliteId = user.sqliteId || user.id;
      user.id = fbUser.id;
    }

    // If SQLite user exists but Firebase has updated hash, synchronize
    if (user && fbUser && fbUser.password_hash && fbUser.password_hash !== user.password_hash) {
      user.password_hash = fbUser.password_hash;
      await query.run('UPDATE users SET password_hash = ? WHERE email = ?', [fbUser.password_hash, cleanEmail]).catch(() => {});
    }

    // Auto-heal legacy accounts that were saved without password_hash in earlier revisions
    if (user && (!user.password_hash || user.password_hash === '')) {
      if (cleanPassword.length >= 6) {
        const newHash = await bcrypt.hash(cleanPassword, 10);
        user.password_hash = newHash;
        await query.run('UPDATE users SET password_hash = ? WHERE email = ?', [newHash, cleanEmail]).catch(() => {});
        if (firebaseStore.isAvailable()) {
          await firebaseStore.saveUser({ ...user, password_hash: newHash }).catch(() => {});
        }
      }
    }

    // Password verification with whitespace tolerance
    let passwordMatch = false;
    if (user && user.password_hash) {
      passwordMatch = await bcrypt.compare(cleanPassword, user.password_hash);
      if (!passwordMatch && cleanPassword !== password) {
        passwordMatch = await bcrypt.compare(password, user.password_hash);
      }
      if (!passwordMatch && fbUser && fbUser.password_hash && fbUser.password_hash !== user.password_hash) {
        passwordMatch = await bcrypt.compare(cleanPassword, fbUser.password_hash);
        if (passwordMatch) {
          user.password_hash = fbUser.password_hash;
          await query.run('UPDATE users SET password_hash = ? WHERE email = ?', [fbUser.password_hash, cleanEmail]).catch(() => {});
        }
      }
    }

    // Fallback: Check Administrator credentials configured in environment
    const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const adminPass = process.env.ADMIN_PASSWORD;
    if (!passwordMatch && adminEmail && cleanEmail === adminEmail && adminPass && (cleanPassword === adminPass || password === adminPass)) {
      passwordMatch = true;
      const adminHash = await bcrypt.hash(adminPass, 10);
      user = {
        id: 1,
        name: process.env.ADMIN_NAME || 'Exam Administrator',
        email: adminEmail,
        password_hash: adminHash,
        role: 'ADMIN'
      };
      await query.run(
        'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, role = excluded.role',
        [user.name, user.email, adminHash, 'ADMIN']
      ).catch(() => {});
      const adminRow = await query.get('SELECT id FROM users WHERE email = ?', [adminEmail]).catch(() => null);
      if (adminRow) user.sqliteId = adminRow.id;
    }

    if (!user || !passwordMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if ((fbUser && fbUser.disabled) || user.disabled === 1) {
      return res.status(403).json({ error: 'Your account has been disabled by the administrator.' });
    }

    const sqliteUserId = user.sqliteId || user.id;

    // SINGLE ACTIVE SESSION ENFORCEMENT:
    // Invalidate all prior active sessions for this user
    await query.run(
      `UPDATE sessions 
       SET is_active = 0, terminated_reason = 'new_login_on_different_device' 
       WHERE user_id = ? AND is_active = 1`,
      [sqliteUserId]
    ).catch(() => {});

    // Device telemetry
    const device = req.clientDevice;
    const finalScreenSize = screenSize || device.screenSize || 'Unknown';
    const uniqueSessionId = Date.now();

    // Generate token with unique nonce and complete identity payload
    const token = jwt.sign(
      {
        userId: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        batch: user.batch || (fbUser && fbUser.batch) || '',
        deviceOs: device.os,
        deviceBrowser: device.browser,
        sessionId: uniqueSessionId,
        nonce: crypto.randomBytes(16).toString('hex'),
        loginAt: Date.now()
      },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    // Save active session with globally unique ID so cold starts never overwrite cbt/sessions/1
    await query.run(
      `INSERT OR REPLACE INTO sessions 
       (id, user_id, token, device_os, device_browser, device_type, screen_size, ip_address, user_agent, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        uniqueSessionId,
        sqliteUserId,
        token,
        device.os,
        device.browser,
        device.deviceType,
        finalScreenSize,
        device.ip,
        device.userAgent
      ]
    ).catch(() => {});

    // Sync session to Firebase if configured
    firebaseStore.terminateOldSessions(user.id, token).catch(() => {});
    firebaseStore.saveSession({
      id: uniqueSessionId,
      user_id: user.id,
      user_email: user.email,
      user_name: user.name,
      token,
      device_os: device.os,
      device_browser: device.browser,
      device_type: device.deviceType,
      screen_size: finalScreenSize,
      ip_address: device.ip,
      login_at: new Date().toISOString(),
      last_ping_at: new Date().toISOString(),
      is_active: 1
    }).catch(() => {});

    return res.json({
      message: 'Login successful',
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        batch: user.batch || (fbUser && fbUser.batch) || ''
      },
      session: {
        id: uniqueSessionId,
        os: device.os,
        browser: device.browser,
        ip: device.ip,
        screenSize: finalScreenSize
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'Server error during login' });
  }
});

/**
 * POST /api/auth/logout
 * Marks current session as terminated
 */
router.post('/logout', authenticate, async (req, res) => {
  try {
    await query.run(
      `UPDATE sessions SET is_active = 0, terminated_reason = 'user_logged_out' WHERE id = ?`,
      [req.session.id]
    ).catch(() => {});
    if (firebaseStore.isAvailable()) {
      await firebaseStore.logoutSession(req.session.id, req.session.token).catch(() => {});
    }
    return res.json({ message: 'Successfully logged out' });
  } catch (error) {
    return res.status(500).json({ error: 'Error logging out' });
  }
});

/**
 * GET /api/auth/me
 * Returns current authenticated profile
 */
router.get('/me', authenticate, async (req, res) => {
  return res.json({
    user: req.user,
    session: req.session
  });
});

module.exports = router;
