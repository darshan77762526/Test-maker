const admin = require('firebase-admin');
const { getDatabase } = require('firebase-admin/database');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const TMP_CHUNKS_ROOT = '/tmp/upload_chunks';
const CHUNK_TTL_MS = 30 * 60 * 1000;
let lastChunkPurgeMs = 0;

const defaultServiceAccount = {
  "type": "service_account",
  "project_id": "cbt-checker",
  "private_key_id": "895a2d0fa3dd5493a1734b08f3ffdd8f63c63413",
  "private_key": "-----BEGIN PRIVATE KEY-----\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQCrCnDse/bAyeDz\nVATgCThBrD1R7gITEC/vIznu8MxJu6qQBHxPgJU4EXc/P2oIWqzl51yet6SF0fb2\nFJZUCp0ESJa1qR7AfidvhJAMdTE4pMXTjuIy0U+ks1FsbfaGQ7ugTqSLBZH3nThK\nmBcbwmSu4i4wmGrgCOtxYAunygahXRlELSwP8oAWf95DvDEoV/D7AoheHU1kmSAT\nFLCJtHLDnG4fCKo50xycnptTMFThc8Q79mzY8ZCot2U4b3Q7SU+FDEtZX4wrpXc9\nNfq/d262UBE5wBRE35PWmTn3EU8phLFtlSZ6dDx6LGYVULCpCzhe4q8E0jc3Jvvy\neiE0f677AgMBAAECggEAIpk9GIlG896ic3ZWeh9DUv2NdepIXyTSHXSpvmzVVkDx\nEqrlnotrI+lcjt28DC6TdPolITISxMMhSswFUMDI3Fn2qo6oWtXqEkPlg6+dIlEq\nd04a8Z6nlrBzUxS3XpeK97WQ0VJyIX2bKnOzkPj0tu+n2kqqq+ECB3AfS3SxfKhs\nsYH0bGmrYcykn3DtLSBVdAwcCSIMlKAjAxSZo8YL24kcK7SaKRKPuUnQ9Tr5C93S\nAqTCboTuwIJkBr9riDjSYTwtMRUVSN1Smf3Al9ll8R6grTlgIWHunraz7Q0f6nws\nNWfdiSB8jdFNLoE7XA8EMRmZTpVGXvm4sYF/iyskGQKBgQDcyEE17GyXUPtDFUr+\nWpy+gn8oAlLUkCvyxmR32oJ8uqtrAuGFvoAouxu65UTaYa8iIrg9LFXvuB/+1O1q\nEBbs+EKbqYHuGWzr2WV7jP6rLeEhjeHKhnaiip0Ear36n02k/+r9EmnZ6tPC9b+r\nHnVXV2fuMJPS2OKYAR48XlyQtQKBgQDGUviIsuIBWEcYCrUBVDgp8ouGGyM1oqY6\nMd+da5hQaph1qeqCjLpsK1M2pmyBm8Vej4ZFZKtIx1JufxgYvF3hSLUXzfI76qlA\nTe3CqBeso9LzEqhJ9fwH74UgwWPSc8ZC80DwjmkDS4y3wC8F8PZ3L5J/Uvyo6nXB\nK3XxYB3+7wKBgQDK21TPbwP3pHi5En9tZWRPxyd+Y2Qn2rAGyTLWzPbIE9wc3vDI\nKlknE4RPHQk+fjKkcrJFws7TC6KaSpo5sb7ezNymmgC//KyPp5gPBWWZcvZAFlU3\n+IRYpHPQ8yLLfEOjL2GCVcDccV9Q6uvJFptKPQ1JVWj9ejn44E4fubPjYQKBgGXC\njum9N3/PJvNsEwHyj7reS77sz70mjrpPetiQK6Afgcjl/YEs6j60YEcrT4OVRMlH\nRXL3u3dlZqNxrRCMHnOI1fq33nHl7yAinDuD+lnH2WaFjTod8Eq2GI39DNYgN3uE\nyy5jM/jP3A0wnDAlOqFfFIEmOKQHYZJTVXobgmibAoGBANHoL8JD0u7x0Wx/RfSt\nHw9R3PcSD+KrODlJS/LW0F9ARd2To5tH1QxD6RwfLss8qNnyfl+bHDOI6QcCVpRg\nKsCw4qspBtdN2yksQdX+P78j7PAvUA82Y3JSOSJbSFJNXEBscPoWg7j42N5gh9LF\nu+BC3fEIHXRbCZMxDHLh9/9O\n-----END PRIVATE KEY-----\n",
  "client_email": "firebase-adminsdk-fbsvc@cbt-checker.iam.gserviceaccount.com"
};

let db = null;
let isInitialized = false;

// Short-lived per-container memory cache to drastically cut Firebase RTDB bandwidth on frequent reads
const memoryCache = {
  broadcast: { val: undefined, exp: 0 },
  testsList: { val: null, exp: 0 },
  config: {}
};

function initFirebase() {
  if (isInitialized && db) return db;

  try {
    let serviceAccount = defaultServiceAccount;
    if (process.env.FIREBASE_SERVICE_ACCOUNT) {
      try {
        serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
      } catch (e) {}
    }

    const apps = typeof admin.getApps === 'function' ? admin.getApps() : (admin.apps || []);
    if (!apps.length) {
      const app = admin.initializeApp({
        credential: admin.cert(serviceAccount),
        databaseURL: "https://cbt-checker-default-rtdb.asia-southeast1.firebasedatabase.app"
      });
      db = getDatabase(app);
    } else {
      db = getDatabase(apps[0]);
    }

    isInitialized = true;
    console.log('[Firebase] Successfully connected to Realtime Database for project: cbt-checker');
    return db;
  } catch (err) {
    console.error('[Firebase] Init error:', err.message);
    return null;
  }
}

// Helper to escape keys for Realtime Database (no '.', '$', '#', '[', ']')
function safeKey(str) {
  return String(str || '').toLowerCase().replace(/[\.#\$\[\]\/]/g, '_');
}

function splitChunks(str, size = 1500000) {
  const chunks = [];
  for (let i = 0; i < str.length; i += size) {
    chunks.push(str.slice(i, i + size));
  }
  return chunks;
}

function decodeStoredHtmlValue(rawVal) {
  if (typeof rawVal !== 'string') return null;
  if (rawVal.startsWith('gz:')) {
    return zlib.gunzipSync(Buffer.from(rawVal.slice(3), 'base64')).toString('utf8');
  }
  return rawVal;
}

function safeDirKey(str) {
  return String(str || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

const firebaseStore = {
  isAvailable: () => true,

  getDb: () => initFirebase(),

  // Users
  async saveUser(user) {
    const rtdb = initFirebase();
    if (!rtdb || !user.email) return;
    const key = safeKey(user.email);
    await rtdb.ref(`cbt/users/${key}`).set({
      ...user,
      updatedAt: new Date().toISOString()
    });
  },

  async getUser(email) {
    const rtdb = initFirebase();
    if (!rtdb || !email) return null;
    const key = safeKey(email);
    const snap = await rtdb.ref(`cbt/users/${key}`).once('value');
    return snap.val();
  },

  async getAllUsers() {
    const rtdb = initFirebase();
    if (!rtdb) return [];
    try {
      const snap = await rtdb.ref('cbt/users').once('value');
      const val = snap.val();
      return val ? Object.values(val) : [];
    } catch (e) {
      return [];
    }
  },

  async deleteUser(email) {
    const rtdb = initFirebase();
    if (!rtdb || !email) return;
    await rtdb.ref(`cbt/users/${safeKey(email)}`).remove().catch(() => {});
  },

  async getUsersCount() {
    const users = await this.getAllUsers();
    return users.filter(u => (u.role || 'STUDENT') === 'STUDENT').length;
  },

  // Sessions
  async saveSession(session) {
    const rtdb = initFirebase();
    if (!rtdb) return;
    const key = String(session.id || safeKey(session.token));
    await rtdb.ref(`cbt/sessions/${key}`).set({
      ...session,
      updatedAt: new Date().toISOString()
    });
    if (session.token) {
      await rtdb.ref(`cbt/sessions_by_token/${safeKey(session.token)}`).set({
        sessionId: session.id,
        userId: session.user_id,
        isActive: session.is_active,
        terminatedReason: session.terminated_reason || null,
        updatedAt: new Date().toISOString()
      });
    }
  },

  async getSessionByToken(token) {
    const rtdb = initFirebase();
    if (!rtdb || !token) return null;
    try {
      const tKey = safeKey(token);
      const fastSnap = await rtdb.ref(`cbt/sessions_by_token/${tKey}`).once('value');
      if (fastSnap.exists()) {
        const fastVal = fastSnap.val();
        if (fastVal.sessionId) {
          const direct = await rtdb.ref(`cbt/sessions/${fastVal.sessionId}`).once('value');
          if (direct.exists()) return direct.val();
        }
      }
      const snap = await rtdb.ref('cbt/sessions').once('value');
      const val = snap.val();
      if (!val) return null;
      return Object.values(val).find(s => s.token === token) || null;
    } catch (e) {
      console.error('[Firebase] getSessionByToken error:', e.message);
      return null;
    }
  },

  async getSessions() {
    const rtdb = initFirebase();
    if (!rtdb) return [];
    try {
      const snap = await rtdb.ref('cbt/sessions').limitToLast(100).once('value');
      const val = snap.val();
      if (!val) return [];
      return Object.values(val).sort((a, b) => new Date(b.last_ping_at || b.login_at || 0) - new Date(a.last_ping_at || a.login_at || 0));
    } catch (e) {
      console.error('[Firebase] getSessions error:', e.message);
      return [];
    }
  },

  async terminateSession(sessionId, token = null) {
    const rtdb = initFirebase();
    if (!rtdb) return;
    try {
      const snap = await rtdb.ref('cbt/sessions').once('value');
      const val = snap.val();
      if (!val) return;
      const updates = {};
      Object.entries(val).forEach(([key, s]) => {
        if (
          String(s.id) === String(sessionId) || 
          key === String(sessionId) || 
          (token && s.token === token)
        ) {
          updates[`cbt/sessions/${key}/is_active`] = 0;
          updates[`cbt/sessions/${key}/terminated_reason`] = 'terminated_by_admin';
          updates[`cbt/sessions/${key}/terminated_at`] = new Date().toISOString();
          if (s.token) {
            updates[`cbt/sessions_by_token/${safeKey(s.token)}/isActive`] = 0;
            updates[`cbt/sessions_by_token/${safeKey(s.token)}/terminatedReason`] = 'terminated_by_admin';
          }
        }
      });
      if (token) {
        updates[`cbt/sessions_by_token/${safeKey(token)}/isActive`] = 0;
        updates[`cbt/sessions_by_token/${safeKey(token)}/terminatedReason`] = 'terminated_by_admin';
      }
      if (Object.keys(updates).length > 0) {
        await rtdb.ref().update(updates);
      }
    } catch (e) {
      console.error('[Firebase] terminateSession error:', e.message);
    }
  },

  async logoutSession(sessionId, token = null) {
    const rtdb = initFirebase();
    if (!rtdb) return;
    try {
      const updates = {};
      if (sessionId) {
        updates[`cbt/sessions/${sessionId}/is_active`] = 0;
        updates[`cbt/sessions/${sessionId}/terminated_reason`] = 'user_logged_out';
      }
      if (token) {
        const tKey = safeKey(token);
        updates[`cbt/sessions_by_token/${tKey}/isActive`] = 0;
        updates[`cbt/sessions_by_token/${tKey}/terminatedReason`] = 'user_logged_out';
      }
      if (Object.keys(updates).length > 0) {
        await rtdb.ref().update(updates);
      }
    } catch (e) {
      console.error('[Firebase] logoutSession error:', e.message);
    }
  },

  async terminateOldSessions(userId, currentToken) {
    const rtdb = initFirebase();
    if (!rtdb) return;
    try {
      const snap = await rtdb.ref('cbt/sessions').once('value');
      const val = snap.val();
      if (!val) return;
      const updates = {};
      Object.entries(val).forEach(([key, s]) => {
        if (s.user_id === userId && s.token !== currentToken && s.is_active === 1) {
          updates[`cbt/sessions/${key}/is_active`] = 0;
          updates[`cbt/sessions/${key}/terminated_reason`] = 'new_login_on_different_device';
          updates[`cbt/sessions/${key}/terminated_at`] = new Date().toISOString();
          if (s.token) {
            updates[`cbt/sessions_by_token/${safeKey(s.token)}/isActive`] = 0;
            updates[`cbt/sessions_by_token/${safeKey(s.token)}/terminatedReason`] = 'new_login_on_different_device';
          }
        }
      });
      if (Object.keys(updates).length > 0) {
        await rtdb.ref().update(updates);
      }
    } catch (e) {
      console.error('[Firebase] terminateOldSessions error:', e.message);
    }
  },

  async terminateSessionsByEmail(email, reason = 'terminated_by_admin') {
    const rtdb = initFirebase();
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!rtdb || !cleanEmail) return;
    try {
      const snap = await rtdb.ref('cbt/sessions').once('value');
      const val = snap.val();
      if (!val) return;
      const updates = {};
      const nowIso = new Date().toISOString();
      Object.entries(val).forEach(([key, s]) => {
        if (s && String(s.user_email || '').toLowerCase() === cleanEmail && s.is_active !== 0) {
          updates[`cbt/sessions/${key}/is_active`] = 0;
          updates[`cbt/sessions/${key}/terminated_reason`] = reason;
          updates[`cbt/sessions/${key}/terminated_at`] = nowIso;
          if (s.token) {
            updates[`cbt/sessions_by_token/${safeKey(s.token)}/isActive`] = 0;
            updates[`cbt/sessions_by_token/${safeKey(s.token)}/terminatedReason`] = reason;
          }
        }
      });
      if (Object.keys(updates).length > 0) {
        await rtdb.ref().update(updates);
      }
    } catch (e) {
      console.error('[Firebase] terminateSessionsByEmail error:', e.message);
    }
  },

  // Tests (Cloud Test Catalog Metadata + Compressed HTML Storage)
  async saveTestHtml(testKey, htmlContent) {
    const rtdb = initFirebase();
    if (!rtdb || !testKey || !htmlContent) return;
    const compressedBuffer = zlib.gzipSync(Buffer.from(htmlContent, 'utf8'));
    const compressedPayload = 'gz:' + compressedBuffer.toString('base64');

    // Store single 'gz:' string inside test_html node (fallback to gz_chunks_v1 only if compressed leaf exceeds 8.5MB RTDB limit)
    if (compressedPayload.length <= 8500000) {
      await rtdb.ref(`cbt/test_html/${testKey}`).set({
        html_content: compressedPayload,
        updatedAt: new Date().toISOString()
      });
    } else {
      const b64 = compressedBuffer.toString('base64');
      await rtdb.ref(`cbt/test_html/${testKey}`).set({
        format: 'gz_chunks_v1',
        chunks: splitChunks(b64, 1500000),
        updatedAt: new Date().toISOString()
      });
    }
  },

  async getTestHtml(idOrCode) {
    const rtdb = initFirebase();
    if (!rtdb || !idOrCode) return null;
    try {
      const tryKeys = [String(idOrCode), safeKey(idOrCode)];
      const testMeta = await this.getTest(idOrCode);
      if (testMeta && testMeta.id && !tryKeys.includes(String(testMeta.id))) {
        tryKeys.unshift(String(testMeta.id));
      }

      for (const k of tryKeys) {
        const snap = await rtdb.ref(`cbt/test_html/${k}`).once('value');
        if (snap.exists()) {
          const val = snap.val();
          if (typeof val === 'string') {
            return decodeStoredHtmlValue(val);
          }
          if (val && val.format === 'gz_chunks_v1' && Array.isArray(val.chunks)) {
            const joined = val.chunks.join('');
            const b64 = joined.startsWith('gz:') ? joined.slice(3) : joined;
            return zlib.gunzipSync(Buffer.from(b64, 'base64')).toString('utf8');
          }
          if (val && typeof val.html_content === 'string') {
            return decodeStoredHtmlValue(val.html_content);
          }
        }
      }

      // Legacy fallback: check inline html_content on cbt/tests node
      if (testMeta && testMeta.id) {
        const legacySnap = await rtdb.ref(`cbt/tests/${testMeta.id}/html_content`).once('value');
        if (legacySnap.exists()) return decodeStoredHtmlValue(legacySnap.val());
      }
      return null;
    } catch (e) {
      console.error('[Firebase] getTestHtml error:', e.message);
      return null;
    }
  },

  async purgeExpiredUploadChunks(maxAgeMs = CHUNK_TTL_MS) {
    const cutoff = Date.now() - maxAgeMs;
    try {
      if (fs.existsSync(TMP_CHUNKS_ROOT)) {
        for (const entry of fs.readdirSync(TMP_CHUNKS_ROOT)) {
          const dir = path.join(TMP_CHUNKS_ROOT, entry);
          let mtimeMs = 0;
          try {
            const metaPath = path.join(dir, '_meta.json');
            if (fs.existsSync(metaPath)) {
              const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
              mtimeMs = Number(meta.updatedAt) || 0;
            }
            if (!mtimeMs) mtimeMs = fs.statSync(dir).mtimeMs;
          } catch (e) {}
          if (mtimeMs && mtimeMs < cutoff) {
            fs.rmSync(dir, { recursive: true, force: true });
          }
        }
      }
    } catch (e) {}

    const rtdb = initFirebase();
    if (!rtdb) return;
    try {
      const snap = await rtdb.ref('cbt/upload_chunks').once('value');
      if (!snap.exists()) return;
      const updates = {};
      snap.forEach(child => {
        const v = child.val();
        if (v && typeof v === 'object' && v._updatedAt && Number(v._updatedAt) < cutoff) {
          updates[`cbt/upload_chunks/${child.key}`] = null;
        }
      });
      if (Object.keys(updates).length > 0) {
        await rtdb.ref().update(updates);
      }
    } catch (e) {}
  },

  async saveUploadChunk(uploadId, index, data) {
    if (Date.now() - lastChunkPurgeMs > 5 * 60 * 1000) {
      lastChunkPurgeMs = Date.now();
      this.purgeExpiredUploadChunks().catch(() => {});
    }

    const rtdb = initFirebase();
    if (rtdb) {
      const key = safeKey(uploadId);
      await rtdb.ref(`cbt/upload_chunks/${key}`).update({
        [String(Number(index))]: data,
        _updatedAt: Date.now()
      });
      return true;
    }

    // Filesystem fallback when Firebase RTDB is unavailable
    const dir = path.join(TMP_CHUNKS_ROOT, safeDirKey(uploadId));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, String(Number(index))), String(data), 'utf8');
    fs.writeFileSync(path.join(dir, '_meta.json'), JSON.stringify({ updatedAt: Date.now() }), 'utf8');
    return true;
  },

  async getUploadChunks(uploadId) {
    const rtdb = initFirebase();
    if (rtdb) {
      const key = safeKey(uploadId);
      const snap = await rtdb.ref(`cbt/upload_chunks/${key}`).once('value');
      if (!snap.exists()) return null;
      const val = snap.val();
      if (val && typeof val === 'object' && val._updatedAt && (Date.now() - Number(val._updatedAt) > CHUNK_TTL_MS)) {
        await this.deleteUploadChunks(uploadId);
        return null;
      }
      return val;
    }

    // Filesystem fallback read
    const dir = path.join(TMP_CHUNKS_ROOT, safeDirKey(uploadId));
    if (!fs.existsSync(dir)) return null;
    try {
      const metaPath = path.join(dir, '_meta.json');
      let updatedAt = fs.statSync(dir).mtimeMs;
      if (fs.existsSync(metaPath)) {
        try { updatedAt = Number(JSON.parse(fs.readFileSync(metaPath, 'utf8')).updatedAt) || updatedAt; } catch (e) {}
      }
      if (Date.now() - updatedAt > CHUNK_TTL_MS) {
        await this.deleteUploadChunks(uploadId);
        return null;
      }
      const result = {};
      for (const fname of fs.readdirSync(dir)) {
        if (/^\d+$/.test(fname)) {
          result[fname] = fs.readFileSync(path.join(dir, fname), 'utf8');
        }
      }
      return Object.keys(result).length > 0 ? result : null;
    } catch (e) {
      return null;
    }
  },

  async deleteUploadChunks(uploadId) {
    try {
      const dir = path.join(TMP_CHUNKS_ROOT, safeDirKey(uploadId));
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) {}

    const rtdb = initFirebase();
    if (!rtdb) return;
    await rtdb.ref(`cbt/upload_chunks/${safeKey(uploadId)}`).remove().catch(() => {});
  },

  async saveTestAnswers(testKey, answerKeyMap) {
    const rtdb = initFirebase();
    if (!rtdb || !testKey || !answerKeyMap) return;
    await rtdb.ref(`cbt/test_answers/${testKey}`).set({
      keys: answerKeyMap,
      updatedAt: new Date().toISOString()
    });
  },

  async getTestAnswers(idOrCode) {
    const rtdb = initFirebase();
    if (!rtdb || !idOrCode) return null;
    try {
      const snap = await rtdb.ref(`cbt/test_answers/${idOrCode}`).once('value');
      if (snap.exists()) return snap.val().keys || snap.val();
      const testMeta = await this.getTest(idOrCode);
      if (testMeta && testMeta.id) {
        const s2 = await rtdb.ref(`cbt/test_answers/${testMeta.id}`).once('value');
        if (s2.exists()) return s2.val().keys || s2.val();
      }
      return null;
    } catch (e) {
      return null;
    }
  },

  async saveTest(test) {
    const rtdb = initFirebase();
    if (!rtdb) return;
    const key = String(test.id || safeKey(test.test_code));
    const { html_content, answer_key_map, ...metadata } = test;
    if (html_content) {
      await this.saveTestHtml(key, html_content);
    }
    if (answer_key_map && Object.keys(answer_key_map).length > 0) {
      await this.saveTestAnswers(key, answer_key_map);
    }
    await rtdb.ref(`cbt/tests/${key}`).set({
      ...metadata,
      has_html: !!html_content || !!metadata.has_html,
      updatedAt: new Date().toISOString()
    });
    memoryCache.testsList = { val: null, exp: 0 };
  },

  async getTests(forceRefresh = false) {
    const rtdb = initFirebase();
    if (!rtdb) return [];
    if (!forceRefresh && memoryCache.testsList.val && Date.now() < memoryCache.testsList.exp) {
      return memoryCache.testsList.val;
    }
    try {
      const snap = await rtdb.ref('cbt/tests').once('value');
      const val = snap.val();
      if (!val) return [];
      const list = Object.values(val).map(t => {
        const { html_content, ...meta } = t;
        return meta;
      });
      memoryCache.testsList = { val: list, exp: Date.now() + 3000 };
      return list;
    } catch (e) {
      return [];
    }
  },

  async getTest(idOrCode) {
    const rtdb = initFirebase();
    if (!rtdb || !idOrCode) return null;
    try {
      const snap = await rtdb.ref(`cbt/tests/${idOrCode}`).once('value');
      if (snap.exists()) {
        const { html_content, ...meta } = snap.val();
        return meta;
      }
      const codeKey = safeKey(idOrCode);
      const snap2 = await rtdb.ref(`cbt/tests/${codeKey}`).once('value');
      if (snap2.exists()) {
        const { html_content, ...meta } = snap2.val();
        return meta;
      }
      const all = await this.getTests();
      return all.find(t => String(t.id) === String(idOrCode) || String(t.test_code).toLowerCase() === String(idOrCode).toLowerCase()) || null;
    } catch (e) {
      return null;
    }
  },

  async deleteTest(testId, testCode = null) {
    const rtdb = initFirebase();
    if (!rtdb) return;
    try {
      await rtdb.ref(`cbt/tests/${testId}`).remove();
      await rtdb.ref(`cbt/test_html/${testId}`).remove();
      await rtdb.ref(`cbt/test_answers/${testId}`).remove();
      if (testCode) {
        await rtdb.ref(`cbt/tests/${safeKey(testCode)}`).remove();
        await rtdb.ref(`cbt/test_html/${safeKey(testCode)}`).remove();
        await rtdb.ref(`cbt/test_answers/${safeKey(testCode)}`).remove();
        await rtdb.ref(`cbt/deleted_tests/${safeKey(testCode)}`).set({
          deletedAt: new Date().toISOString()
        });
      }

      // Purge orphaned submissions associated with the deleted test
      const subSnap = await rtdb.ref('cbt/submissions').once('value');
      const subVal = subSnap.val();
      if (subVal) {
        const updates = {};
        for (const [k, s] of Object.entries(subVal)) {
          const matchesId = testId && String(s.test_id) === String(testId);
          const matchesCode = testCode && s.test_code && String(s.test_code).toLowerCase() === String(testCode).toLowerCase();
          if (matchesId || matchesCode) {
            updates[`cbt/submissions/${k}`] = null;
          }
        }
        if (Object.keys(updates).length > 0) {
          await rtdb.ref().update(updates);
        }
      }
      memoryCache.testsList = { val: null, exp: 0 };
    } catch (e) {
      console.error('[Firebase] deleteTest error:', e.message);
    }
  },

  async isTestDeleted(testCode) {
    const rtdb = initFirebase();
    if (!rtdb || !testCode) return false;
    try {
      const snap = await rtdb.ref(`cbt/deleted_tests/${safeKey(testCode)}`).once('value');
      return snap.exists();
    } catch (e) {
      return false;
    }
  },

  // Submissions (Persistent Exam Records with Proctoring Photos)
  async saveSubmission(submission) {
    const rtdb = initFirebase();
    if (!rtdb) return;
    const key = String(submission.id || Date.now());
    await rtdb.ref(`cbt/submissions/${key}`).set({
      ...submission,
      savedAt: new Date().toISOString()
    });
  },

  async getSubmission(id) {
    const rtdb = initFirebase();
    if (!rtdb || !id) return null;
    try {
      const snap = await rtdb.ref(`cbt/submissions/${id}`).once('value');
      if (snap.exists()) return snap.val();
      const allSnap = await rtdb.ref('cbt/submissions').once('value');
      const val = allSnap.val();
      if (!val) return null;
      return Object.values(val).find(s => String(s.id) === String(id)) || null;
    } catch (e) {
      console.error('[Firebase] getSubmission error:', e.message);
      return null;
    }
  },

  async getSubmissions(testId = null, limit = 1000) {
    const rtdb = initFirebase();
    if (!rtdb) return [];
    try {
      const ref = limit ? rtdb.ref('cbt/submissions').limitToLast(limit) : rtdb.ref('cbt/submissions');
      const snap = await ref.once('value');
      const val = snap.val();
      if (!val) return [];
      let list = Object.values(val);
      if (testId) {
        list = list.filter(s => String(s.test_id) === String(testId));
      }
      return list.sort((a, b) => new Date(b.submitted_at || 0) - new Date(a.submitted_at || 0));
    } catch (e) {
      console.error('[Firebase] getSubmissions error:', e.message);
      return [];
    }
  },

  async getStudentSubmissions(userId, userEmail = null) {
    const rtdb = initFirebase();
    if (!rtdb) return [];
    try {
      const snap = await rtdb.ref('cbt/submissions').once('value');
      const val = snap.val();
      if (!val) return [];
      const cleanEmail = userEmail ? String(userEmail).trim().toLowerCase() : null;
      return Object.values(val)
        .filter(s => {
          if (cleanEmail && s.user_email) {
            return String(s.user_email).trim().toLowerCase() === cleanEmail;
          }
          return String(s.user_id) === String(userId);
        })
        .sort((a, b) => new Date(b.submitted_at || 0) - new Date(a.submitted_at || 0));
    } catch (e) {
      return [];
    }
  },

  // Live Emergency Broadcasts & Errata (Feature 5)
  async setBroadcast({ message, level = 'urgent' }) {
    const rtdb = initFirebase();
    if (!rtdb) return;
    try {
      const payload = {
        message,
        level,
        active: true,
        updatedAt: new Date().toISOString()
      };
      await rtdb.ref('cbt/broadcast').set(payload);
      memoryCache.broadcast = { val: payload, exp: Date.now() + 3000 };
    } catch (e) {
      console.error('[Firebase] setBroadcast error:', e.message);
    }
  },

  async getBroadcast() {
    const rtdb = initFirebase();
    if (!rtdb) return null;
    if (memoryCache.broadcast.val !== undefined && Date.now() < memoryCache.broadcast.exp) {
      return memoryCache.broadcast.val;
    }
    try {
      const snap = await rtdb.ref('cbt/broadcast').once('value');
      const val = snap.val();
      const activeVal = (val && val.active) ? val : null;
      memoryCache.broadcast = { val: activeVal, exp: Date.now() + 3000 };
      return activeVal;
    } catch (e) {
      return null;
    }
  },

  async clearBroadcast() {
    const rtdb = initFirebase();
    if (!rtdb) return;
    try {
      await rtdb.ref('cbt/broadcast').set({
        active: false,
        message: '',
        clearedAt: new Date().toISOString()
      });
      memoryCache.broadcast = { val: null, exp: Date.now() + 3000 };
    } catch (e) {
      console.error('[Firebase] clearBroadcast error:', e.message);
    }
  },

  async updateSubmissionScore(subId, patch) {
    const rtdb = initFirebase();
    if (!rtdb || !subId || !patch) return;
    try {
      await rtdb.ref(`cbt/submissions/${String(subId)}`).update({
        ...patch,
        regradedAt: new Date().toISOString()
      });
    } catch (e) {
      console.error('[Firebase] updateSubmissionScore error:', e.message);
    }
  },

  // Mid-Exam Recovery Drafts
  async saveDraft(email, testId, draft) {
    const rtdb = initFirebase();
    const eKey = safeKey(email);
    const tKey = safeKey(testId);
    if (!rtdb || !eKey || !tKey || !draft) return;
    try {
      await rtdb.ref(`cbt/drafts/${eKey}_${tKey}`).set({
        ...draft,
        user_email: String(email).trim().toLowerCase(),
        test_id: String(testId),
        updatedAt: new Date().toISOString()
      });
    } catch (e) {
      console.error('[Firebase] saveDraft error:', e.message);
    }
  },

  async getDraft(email, testId) {
    const rtdb = initFirebase();
    const eKey = safeKey(email);
    const tKey = safeKey(testId);
    if (!rtdb || !eKey || !tKey) return null;
    try {
      const snap = await rtdb.ref(`cbt/drafts/${eKey}_${tKey}`).once('value');
      return snap.exists() ? snap.val() : null;
    } catch (e) {
      return null;
    }
  },

  async deleteDraft(email, testId) {
    const rtdb = initFirebase();
    const eKey = safeKey(email);
    const tKey = safeKey(testId);
    if (!rtdb || !eKey || !tKey) return;
    try {
      await rtdb.ref(`cbt/drafts/${eKey}_${tKey}`).remove();
    } catch (e) {}
  },

  // Personal Question Bookmarks / Mistake Notebook
  async saveBookmark(email, bookmark) {
    const rtdb = initFirebase();
    const eKey = safeKey(email);
    if (!rtdb || !eKey || !bookmark || !bookmark.id) return;
    await rtdb.ref(`cbt/bookmarks/${eKey}/${safeKey(bookmark.id)}`).set({
      ...bookmark,
      errorTag: String(bookmark.errorTag || ''),
      user_email: String(email).trim().toLowerCase(),
      updatedAt: new Date().toISOString()
    });
  },

  async getBookmarks(email) {
    const rtdb = initFirebase();
    const eKey = safeKey(email);
    if (!rtdb || !eKey) return [];
    try {
      const snap = await rtdb.ref(`cbt/bookmarks/${eKey}`).once('value');
      const val = snap.val();
      if (!val) return [];
      return Object.values(val)
        .map(b => ({ ...b, errorTag: b.errorTag || '' }))
        .sort((a, b) => new Date(b.createdAt || b.updatedAt || 0) - new Date(a.createdAt || a.updatedAt || 0));
    } catch (e) {
      return [];
    }
  },

  async deleteBookmark(email, bookmarkId) {
    const rtdb = initFirebase();
    const eKey = safeKey(email);
    if (!rtdb || !eKey || !bookmarkId) return;
    await rtdb.ref(`cbt/bookmarks/${eKey}/${safeKey(bookmarkId)}`).remove();
  },

  // Student Custom PDF Test Requests & Stored PDFs
  async saveRequestPdf(requestId, base64Str) {
    const rtdb = initFirebase();
    if (!rtdb || !requestId || !base64Str) return;
    const chunks = splitChunks(base64Str, 1500000);
    await rtdb.ref(`cbt/request_pdfs/${safeKey(requestId)}`).set({
      chunks,
      chunkCount: chunks.length,
      updatedAt: new Date().toISOString()
    });
  },

  async getRequestPdf(requestId) {
    const rtdb = initFirebase();
    if (!rtdb || !requestId) return null;
    try {
      const snap = await rtdb.ref(`cbt/request_pdfs/${safeKey(requestId)}`).once('value');
      if (!snap.exists()) return null;
      const val = snap.val();
      if (Array.isArray(val.chunks)) return val.chunks.join('');
      return val.base64 || null;
    } catch (e) {
      return null;
    }
  },

  async deleteRequestPdf(requestId) {
    const rtdb = initFirebase();
    if (!rtdb || !requestId) return;
    await rtdb.ref(`cbt/request_pdfs/${safeKey(requestId)}`).remove().catch(() => {});
  },

  async saveTestRequest(request) {
    const rtdb = initFirebase();
    if (!rtdb || !request || !request.id) return;
    await rtdb.ref(`cbt/test_requests/${safeKey(request.id)}`).set({
      ...request,
      updatedAt: new Date().toISOString()
    });
  },

  async updateTestRequest(requestId, patch) {
    const rtdb = initFirebase();
    if (!rtdb || !requestId || !patch) return;
    await rtdb.ref(`cbt/test_requests/${safeKey(requestId)}`).update({
      ...patch,
      updatedAt: new Date().toISOString()
    });
  },

  async getTestRequests(email = null) {
    const rtdb = initFirebase();
    if (!rtdb) return [];
    try {
      const snap = await rtdb.ref('cbt/test_requests').once('value');
      const val = snap.val();
      if (!val) return [];
      let list = Object.values(val);
      if (email) {
        const clean = String(email).trim().toLowerCase();
        list = list.filter(r => String(r.user_email || '').trim().toLowerCase() === clean);
      }
      return list.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
    } catch (e) {
      return [];
    }
  },

  async deleteTestRequest(requestId) {
    const rtdb = initFirebase();
    if (!rtdb || !requestId) return;
    await Promise.all([
      rtdb.ref(`cbt/test_requests/${safeKey(requestId)}`).remove().catch(() => {}),
      rtdb.ref(`cbt/request_pdfs/${safeKey(requestId)}`).remove().catch(() => {})
    ]);
  },

  // Global System Settings (cbt/config)
  async getSystemSetting(key) {
    const rtdb = initFirebase();
    const k = safeKey(key);
    if (!rtdb || !k) return undefined;
    const cached = memoryCache.config[k];
    if (cached && Date.now() < cached.exp) return cached.val;
    try {
      const snap = await rtdb.ref(`cbt/config/${k}`).once('value');
      const val = snap.exists() ? snap.val() : undefined;
      memoryCache.config[k] = { val, exp: Date.now() + 3000 };
      return val;
    } catch (e) {
      return undefined;
    }
  },

  async setSystemSetting(key, value) {
    const rtdb = initFirebase();
    const k = safeKey(key);
    if (!rtdb || !k) return;
    try {
      await rtdb.ref(`cbt/config/${k}`).set(value);
      memoryCache.config[k] = { val: value, exp: Date.now() + 3000 };
    } catch (e) {
      console.error('[Firebase] setSystemSetting error:', e.message);
    }
  }
};

module.exports = firebaseStore;
