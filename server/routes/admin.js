const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { query } = require('../db');
const { authenticate, requireAdmin } = require('../middleware/auth');
const { parseCbtHtml } = require('../utils/htmlParser');
const {
  extractAnswerKeyMap,
  extractQuestionMetaList,
  resolveMarkingScheme,
  normalizeKeyOverrides,
  gradeSubmission
} = require('../utils/answerKeyEngine');
const {
  uploadDir,
  parseTargetBatches,
  parseTargetEmails,
  loadTestHtml,
  loadTestGradingContext,
  loadLocalRequestPdf,
  deleteLocalRequestPdf,
  getBooleanSetting,
  setBooleanSetting
} = require('../utils/testPolicy');
const firebaseStore = require('../firebase');

// Apply admin guard across all admin endpoints
router.use(authenticate, requireAdmin);

// Memory storage avoids ephemeral disk ENOENT/EROFS failures on serverless containers
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const name = (file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    const isHtml = /\.(html?|xhtml)$/i.test(name) || mime === 'text/html' || mime === 'application/xhtml+xml';
    if (isHtml) {
      cb(null, true);
    } else {
      const err = new Error('Only .html or .htm CBT exam files are allowed (PDFs must be converted to HTML first).');
      err.statusCode = 400;
      cb(err, false);
    }
  }
});

function singleUploadMiddleware(req, res, next) {
  // Allow application/json uploads cleanly without invoking multer
  if (req.is('application/json')) {
    return next();
  }
  upload.single('testFile')(req, res, (err) => {
    if (err) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : (err.statusCode || 400);
      return res.status(status).json({ error: err.message || 'Invalid file upload' });
    }
    return next();
  });
}

function normalizeWindowDate(val) {
  if (!val) return null;
  val = String(val).trim();
  if (!val) return null;
  if (val.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(val)) return val;
  const istDate = new Date(val.replace(' ', 'T') + '+05:30');
  if (!isNaN(istDate.getTime())) return istDate.toISOString();
  const d = new Date(val);
  return !isNaN(d.getTime()) ? d.toISOString() : val;
}

function parseBinaryFlag(val, defaultBit = 0) {
  if (val === undefined || val === null || val === '') return defaultBit;
  if (val === false || val === 0 || val === '0' || String(val).trim().toLowerCase() === 'false') return 0;
  if (val === true || val === 1 || val === '1' || String(val).trim().toLowerCase() === 'true') return 1;
  return defaultBit;
}

async function generateUniqueTestId() {
  let maxId = 0;
  try {
    const row = await query.get('SELECT MAX(id) AS maxId FROM tests');
    if (row && row.maxId) maxId = Math.max(maxId, Number(row.maxId) || 0);
  } catch (e) {}
  if (firebaseStore.isAvailable()) {
    try {
      const fbTests = await firebaseStore.getTests();
      for (const t of fbTests) {
        const tid = Number(t.id);
        if (!isNaN(tid)) maxId = Math.max(maxId, tid);
      }
    } catch (e) {}
  }
  return Math.max(maxId + 1, Date.now());
}

async function publishParsedTest({
  fileContent,
  originalName = 'uploaded_test.html',
  titleOverride = '',
  durationOverride = '',
  descriptionOverride = '',
  testCodeOverride = '',
  hideResultsStudent = '0',
  allowRetake = '1',
  markingScheme = null,
  targetBatches = [],
  targetEmails = [],
  fulfilledRequestId = null,
  tabSwitchLimit = 0,
  practiceMode = '0',
  windowStartRaw = null,
  windowEndRaw = null
}) {
  if (!fileContent || typeof fileContent !== 'string' || !fileContent.trim()) {
    const err = new Error('Uploaded file is empty.');
    err.statusCode = 400;
    throw err;
  }

  // Guard against binary PDFs renamed to .html
  if (fileContent.startsWith('%PDF-')) {
    const err = new Error('This is a raw PDF binary. Please convert it to a CBT HTML file first or upload a valid .html file.');
    err.statusCode = 400;
    throw err;
  }

  const parsed = parseCbtHtml(fileContent, originalName);
  const answerKeyMap = extractAnswerKeyMap(fileContent);
  const title = (titleOverride && titleOverride.trim()) || parsed.title;
  const durationMinutes = parseInt(durationOverride, 10) || parsed.durationMinutes;
  const hideResults = parseBinaryFlag(hideResultsStudent, 0);
  const retakeFlag = parseBinaryFlag(allowRetake, 1);
  const resolvedScheme = resolveMarkingScheme(markingScheme);
  const cleanBatches = parseTargetBatches(targetBatches);
  let cleanEmails = parseTargetEmails(targetEmails);

  // If fulfilling a student PDF request, lock test strictly to requesting candidate's email if targetEmails wasn't overridden
  let matchedReq = null;
  if (fulfilledRequestId) {
    matchedReq = await query.get(`SELECT * FROM custom_test_requests WHERE id = ?`, [fulfilledRequestId]).catch(() => null);
    if (!matchedReq && firebaseStore.isAvailable()) {
      const fbAllReqs = await firebaseStore.getTestRequests();
      matchedReq = fbAllReqs.find(r => String(r.id) === String(fulfilledRequestId)) || null;
    }
    if (matchedReq && matchedReq.user_email && cleanEmails.length === 0) {
      cleanEmails = parseTargetEmails([matchedReq.user_email]);
    }
  }

  const switchLimit = Math.max(0, Math.min(50, parseInt(tabSwitchLimit, 10) || 0));
  const practiceFlag = parseBinaryFlag(practiceMode, 0);
  const windowStart = normalizeWindowDate(windowStartRaw);
  const windowEnd = normalizeWindowDate(windowEndRaw);

  let testCode = testCodeOverride ? testCodeOverride.trim() : '';
  if (!testCode) {
    testCode = 'CBT_' + Math.random().toString(36).substring(2, 8).toUpperCase();
  }

  const cleanBase = String(originalName || 'test.html').replace(/[^a-zA-Z0-9._-]/g, '_');
  const storedFileName = `${Date.now()}_${cleanBase}`;
  const testId = await generateUniqueTestId();

  try {
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    fs.writeFileSync(path.join(uploadDir, storedFileName), fileContent, 'utf8');
  } catch (e) {}

  await query.run(
    `INSERT OR REPLACE INTO tests 
     (id, test_code, title, description, file_name, duration_minutes, total_questions, subjects, hide_results_student, allow_retake, marking_scheme, key_overrides, target_batches, target_emails, tab_switch_limit, practice_mode, window_start, window_end, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [
      testId,
      testCode,
      title,
      (descriptionOverride && descriptionOverride.trim()) || (matchedReq ? 'Custom Requested CBT Paper' : 'Uploaded CBT Paper'),
      storedFileName,
      durationMinutes,
      parsed.totalQuestions,
      JSON.stringify(parsed.subjects),
      hideResults,
      retakeFlag,
      JSON.stringify(resolvedScheme),
      '{}',
      JSON.stringify(cleanBatches),
      JSON.stringify(cleanEmails),
      switchLimit,
      practiceFlag,
      windowStart,
      windowEnd
    ]
  );

  if (firebaseStore.isAvailable()) {
    await firebaseStore.saveTest({
      id: testId,
      test_code: testCode,
      title,
      description: (descriptionOverride && descriptionOverride.trim()) || (matchedReq ? 'Custom Requested CBT Paper' : 'Uploaded CBT Paper'),
      file_name: storedFileName,
      duration_minutes: durationMinutes,
      total_questions: parsed.totalQuestions,
      subjects: parsed.subjects,
      hide_results_student: hideResults,
      allow_retake: retakeFlag,
      marking_scheme: resolvedScheme,
      key_overrides: {},
      target_batches: cleanBatches,
      target_emails: cleanEmails,
      tab_switch_limit: switchLimit,
      practice_mode: practiceFlag,
      window_start: windowStart,
      window_end: windowEnd,
      is_active: 1,
      created_at: new Date().toISOString(),
      html_content: fileContent,
      answer_key_map: answerKeyMap
    });
  }

  // Mark student custom PDF request as PUBLISHED & linked to this test
  if (fulfilledRequestId) {
    const reqPatch = {
      status: 'PUBLISHED',
      published_test_id: String(testId),
      published_test_code: testCode,
      published_test_title: title,
      updated_at: new Date().toISOString()
    };
    await query.run(
      `UPDATE custom_test_requests SET status = 'PUBLISHED', published_test_id = ?, published_test_code = ?, published_test_title = ?, updated_at = ? WHERE id = ?`,
      [reqPatch.published_test_id, reqPatch.published_test_code, reqPatch.published_test_title, reqPatch.updated_at, String(fulfilledRequestId)]
    ).catch(() => {});
    if (firebaseStore.isAvailable()) {
      await firebaseStore.updateTestRequest(String(fulfilledRequestId), reqPatch).catch(() => {});
    }
  }

  return {
    id: testId,
    testCode,
    title,
    durationMinutes,
    totalQuestions: parsed.totalQuestions,
    subjects: parsed.subjects,
    hideResultsStudent: hideResults === 1,
    allowRetake: retakeFlag === 1,
    markingScheme: resolvedScheme,
    targetBatches: cleanBatches,
    targetEmails: cleanEmails,
    tabSwitchLimit: switchLimit,
    practiceMode: practiceFlag === 1,
    windowStart,
    windowEnd
  };
}

/**
 * GET /api/admin/stats
 * Dashboard KPI numbers synced with Firebase Cloud
 */
router.get('/stats', async (req, res) => {
  try {
    let totalStudents = 0;
    let totalTests = 0;
    let totalSubmissions = 0;
    let liveActiveSessions = 0;
    let pendingRequestsCount = 0;

    // Check SQLite
    try {
      const studentsCount = await query.get("SELECT COUNT(*) AS count FROM users WHERE role = 'STUDENT'");
      const testsCount = await query.get('SELECT COUNT(*) AS count FROM tests WHERE is_active = 1');
      const submissionsCount = await query.get('SELECT COUNT(*) AS count FROM submissions');
      const activeSessionsCount = await query.get(
        `SELECT COUNT(*) AS count FROM sessions 
         WHERE is_active = 1 
           AND (strftime('%s', 'now') - strftime('%s', last_ping_at)) < 120`
      );
      const pendCount = await query.get("SELECT COUNT(*) AS count FROM custom_test_requests WHERE status = 'PENDING'").catch(() => null);

      totalStudents = studentsCount?.count || 0;
      totalTests = testsCount?.count || 0;
      totalSubmissions = submissionsCount?.count || 0;
      liveActiveSessions = activeSessionsCount?.count || 0;
      pendingRequestsCount = pendCount?.count || 0;
    } catch (e) {}

    // Fallback/enrich from Firebase RTDB if SQLite had cold start
    if (firebaseStore.isAvailable()) {
      try {
        if (totalTests === 0) {
          const fbTests = await firebaseStore.getTests();
          if (fbTests) totalTests = fbTests.filter(t => t.is_active !== 0).length;
        }
        if (totalSubmissions === 0) {
          const fbSubs = await firebaseStore.getSubmissions();
          if (fbSubs) totalSubmissions = fbSubs.length;
        }
        if (totalStudents === 0) {
          const fbUsersCount = await firebaseStore.getUsersCount();
          if (fbUsersCount > 0) totalStudents = fbUsersCount;
        }
        const fbReqs = await firebaseStore.getTestRequests();
        if (fbReqs) {
          pendingRequestsCount = Math.max(pendingRequestsCount, fbReqs.filter(r => (r.status || 'PENDING') === 'PENDING').length);
        }
        const fbSessions = await firebaseStore.getSessions();
        if (fbSessions && fbSessions.length > 0) {
          const now = Date.now();
          liveActiveSessions = fbSessions.filter(s => {
            if (s.is_active !== 1) return false;
            const lastPing = new Date(s.last_ping_at || s.login_at || 0).getTime();
            return (now - lastPing) < 180000;
          }).length;
        }
      } catch (fbErr) {
        console.error('Firebase stats sync error:', fbErr.message);
      }
    }

    return res.json({
      totalStudents,
      totalTests,
      totalSubmissions,
      liveActiveSessions,
      pendingRequestsCount
    });
  } catch (error) {
    console.error('Admin stats error:', error);
    return res.status(500).json({ error: 'Failed to fetch dashboard metrics' });
  }
});

/**
 * GET /api/admin/sessions
 * Real-time active devices & candidate session monitor
 */
router.get('/sessions', async (req, res) => {
  try {
    if (firebaseStore.isAvailable()) {
      const fbSessions = await firebaseStore.getSessions();
      if (fbSessions && fbSessions.length > 0) {
        return res.json({
          sessions: fbSessions.map(s => ({
            id: s.id,
            userId: s.user_id,
            studentName: s.user_name || 'Candidate',
            studentEmail: s.user_email || 'candidate@gmail.com',
            deviceOs: s.device_os || 'Unknown',
            deviceBrowser: s.device_browser || 'Unknown',
            deviceType: s.device_type || 'desktop',
            screenSize: s.screen_size || '1920x1080',
            ipAddress: s.ip_address || '127.0.0.1',
            loginAt: s.login_at,
            lastPingAt: s.last_ping_at,
            isActive: s.is_active === 1,
            terminatedReason: s.terminated_reason,
            liveStatus: s.is_active === 1 ? 'Active' : 'Terminated',
            secSincePing: Math.round((Date.now() - new Date(s.last_ping_at || s.login_at || 0).getTime()) / 1000)
          }))
        });
      }
    }

    const sessions = await query.all(
      `SELECT s.id, s.user_id, s.device_os, s.device_browser, s.device_type, 
              s.screen_size, s.ip_address, s.user_agent, s.login_at, s.last_ping_at, 
              s.is_active, s.terminated_reason,
              u.name AS student_name, u.email AS student_email,
              (strftime('%s', 'now') - strftime('%s', s.last_ping_at)) AS sec_since_ping
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       ORDER BY s.is_active DESC, s.last_ping_at DESC
       LIMIT 100`
    );

    const formatted = sessions.map(s => {
      let liveStatus = 'Offline';
      if (s.is_active === 1) {
        if (s.sec_since_ping < 45) {
          liveStatus = 'Active';
        } else if (s.sec_since_ping < 180) {
          liveStatus = 'Idle';
        } else {
          liveStatus = 'Unresponsive';
        }
      } else {
        liveStatus = 'Terminated';
      }

      return {
        id: s.id,
        userId: s.user_id,
        studentName: s.student_name,
        studentEmail: s.student_email,
        deviceOs: s.device_os,
        deviceBrowser: s.device_browser,
        deviceType: s.device_type,
        screenSize: s.screen_size,
        ipAddress: s.ip_address,
        loginAt: s.login_at,
        lastPingAt: s.last_ping_at,
        isActive: s.is_active === 1,
        terminatedReason: s.terminated_reason,
        liveStatus,
        secSincePing: s.sec_since_ping
      };
    });

    return res.json({ sessions: formatted });
  } catch (error) {
    console.error('Fetch sessions error:', error);
    return res.status(500).json({ error: 'Failed to retrieve active sessions' });
  }
});

/**
 * POST /api/admin/sessions/:id/terminate
 * Forcefully kick a device session
 */
router.post('/sessions/:id/terminate', async (req, res) => {
  try {
    const sessionId = req.params.id;
    const session = await query.get('SELECT token FROM sessions WHERE id = ?', [sessionId]).catch(() => null);

    await query.run(
      `UPDATE sessions 
       SET is_active = 0, terminated_reason = 'terminated_by_admin' 
       WHERE id = ?`,
      [sessionId]
    );

    if (firebaseStore.isAvailable()) {
      await firebaseStore.terminateSession(sessionId, session ? session.token : null);
    }

    return res.json({ message: 'Session forcefully terminated' });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to terminate session' });
  }
});

/**
 * POST /api/admin/upload
 * Admin uploads CBT HTML files (supports multipart or compressed/raw JSON payloads)
 */
router.post('/upload', singleUploadMiddleware, async (req, res) => {
  try {
    let fileContent = '';
    let originalName = 'uploaded_test.html';

    if (req.file) {
      originalName = req.file.originalname || originalName;
      fileContent = req.file.buffer.toString('utf8');
    } else if (req.body && (req.body.htmlContent || req.body.gzipBase64)) {
      originalName = req.body.fileName || originalName;
      if (req.body.gzipBase64) {
        const gzBuf = Buffer.from(req.body.gzipBase64, 'base64');
        fileContent = zlib.gunzipSync(gzBuf).toString('utf8');
      } else {
        fileContent = req.body.htmlContent;
      }
    } else {
      return res.status(400).json({ error: 'Please choose an HTML test file to upload.' });
    }

    const test = await publishParsedTest({
      fileContent,
      originalName,
      titleOverride: req.body.title,
      durationOverride: req.body.durationMinutes,
      descriptionOverride: req.body.description,
      testCodeOverride: req.body.testCode,
      hideResultsStudent: req.body.hideResultsStudent,
      allowRetake: req.body.allowRetake,
      markingScheme: req.body.markingScheme,
      targetBatches: req.body.targetBatches,
      targetEmails: req.body.targetEmails,
      fulfilledRequestId: req.body.fulfilledRequestId,
      tabSwitchLimit: req.body.tabSwitchLimit,
      practiceMode: req.body.practiceMode,
      windowStartRaw: req.body.windowStart,
      windowEndRaw: req.body.windowEnd
    });

    return res.status(201).json({
      message: 'Test uploaded and published successfully!',
      test
    });
  } catch (error) {
    console.error('Upload test error:', error);
    return res.status(error.statusCode || 500).json({
      error: error.message || 'Failed to upload and parse test file'
    });
  }
});

/**
 * POST /api/admin/upload/chunk
 * Stores an individual upload chunk (< 2MB) for large CBT files on serverless platforms
 */
router.post('/upload/chunk', async (req, res) => {
  try {
    const { uploadId, chunkIndex, totalChunks, data } = req.body || {};
    if (!uploadId || chunkIndex === undefined || !totalChunks || typeof data !== 'string') {
      return res.status(400).json({ error: 'Invalid upload chunk payload' });
    }

    await firebaseStore.saveUploadChunk(uploadId, chunkIndex, data);
    return res.json({ ok: true, chunkIndex, totalChunks });
  } catch (error) {
    console.error('Upload chunk error:', error);
    return res.status(500).json({ error: 'Failed to store upload chunk: ' + error.message });
  }
});

/**
 * POST /api/admin/upload/finalize
 * Reassembles chunks (supports gzipped base64 or UTF-8 text) and publishes the CBT test
 */
router.post('/upload/finalize', async (req, res) => {
  const {
    uploadId,
    totalChunks,
    isGzipBase64 = false,
    fileName = 'uploaded_test.html',
    title,
    durationMinutes,
    description,
    testCode,
    hideResultsStudent,
    allowRetake,
    markingScheme,
    targetBatches,
    targetEmails,
    fulfilledRequestId,
    tabSwitchLimit,
    practiceMode,
    windowStart,
    windowEnd
  } = req.body || {};

  try {
    if (!uploadId || !totalChunks) {
      return res.status(400).json({ error: 'Missing upload session parameters' });
    }

    const chunkMap = await firebaseStore.getUploadChunks(uploadId);

    if (!chunkMap) {
      return res.status(400).json({ error: 'Uploaded file chunks expired or missing. Please try again.' });
    }

    const parts = [];
    for (let i = 0; i < Number(totalChunks); i++) {
      const part = Array.isArray(chunkMap) ? chunkMap[i] : chunkMap[String(i)];
      if (typeof part !== 'string') {
        return res.status(400).json({ error: `Missing upload chunk ${i + 1} of ${totalChunks}. Please retry.` });
      }
      parts.push(part);
    }

    const joined = parts.join('');
    const fileContent = isGzipBase64
      ? zlib.gunzipSync(Buffer.from(joined, 'base64')).toString('utf8')
      : joined;

    const test = await publishParsedTest({
      fileContent,
      originalName: fileName,
      titleOverride: title,
      durationOverride: durationMinutes,
      descriptionOverride: description,
      testCodeOverride: testCode,
      hideResultsStudent,
      allowRetake,
      markingScheme,
      targetBatches,
      targetEmails,
      fulfilledRequestId,
      tabSwitchLimit,
      practiceMode,
      windowStartRaw: windowStart,
      windowEndRaw: windowEnd
    });

    await firebaseStore.deleteUploadChunks(uploadId);

    return res.status(201).json({
      message: 'Test uploaded and published successfully!',
      test
    });
  } catch (error) {
    console.error('Finalize chunked upload error:', error);
    if (uploadId) {
      await firebaseStore.deleteUploadChunks(uploadId);
    }
    return res.status(error.statusCode || 500).json({
      error: error.message || 'Failed to finalize uploaded test file'
    });
  }
});

/**
 * GET /api/admin/tests
 * List all uploaded tests with attempt statistics, merged across SQLite & Firebase
 */
router.get('/tests', async (req, res) => {
  try {
    let localTests = [];
    try {
      localTests = await query.all(
        `SELECT t.*, COUNT(s.id) AS total_attempts, AVG(s.total_score) AS avg_score
         FROM tests t
         LEFT JOIN submissions s ON s.test_id = t.id
         GROUP BY t.id
         ORDER BY t.id DESC`
      );
    } catch (e) {}

    // Synchronize tests & aggregate true attempt stats from Firebase after cold starts
    let fbSubs = [];
    if (firebaseStore.isAvailable()) {
      try {
        const [fbTests, allFbSubs] = await Promise.all([
          firebaseStore.getTests(true),
          firebaseStore.getSubmissions(null, 2000)
        ]);
        fbSubs = allFbSubs || [];

        if (fbTests && fbTests.length > 0) {
          for (const fbt of fbTests) {
            const exists = localTests.find(lt => String(lt.id) === String(fbt.id) || lt.test_code === fbt.test_code);
            if (!exists) {
              const fName = fbt.file_name || `test_${fbt.id}.html`;
              await query.run(
                `INSERT OR REPLACE INTO tests 
                 (id, test_code, title, description, file_name, duration_minutes, total_questions, subjects, hide_results_student, allow_retake, marking_scheme, key_overrides, target_batches, target_emails, tab_switch_limit, practice_mode, window_start, window_end, is_active)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  fbt.id,
                  fbt.test_code,
                  fbt.title,
                  fbt.description || '',
                  fName,
                  fbt.duration_minutes || 180,
                  fbt.total_questions || 75,
                  typeof fbt.subjects === 'string' ? fbt.subjects : JSON.stringify(fbt.subjects || []),
                  fbt.hide_results_student ? 1 : 0,
                  fbt.allow_retake === 0 ? 0 : 1,
                  fbt.marking_scheme ? (typeof fbt.marking_scheme === 'string' ? fbt.marking_scheme : JSON.stringify(fbt.marking_scheme)) : null,
                  JSON.stringify(normalizeKeyOverrides(fbt.key_overrides)),
                  JSON.stringify(parseTargetBatches(fbt.target_batches)),
                  JSON.stringify(parseTargetEmails(fbt.target_emails)),
                  Number(fbt.tab_switch_limit) || 0,
                  Number(fbt.practice_mode) === 1 ? 1 : 0,
                  fbt.window_start || null,
                  fbt.window_end || null,
                  fbt.is_active === 0 ? 0 : 1
                ]
              ).catch(() => {});

              localTests.push({
                id: fbt.id,
                test_code: fbt.test_code,
                title: fbt.title,
                description: fbt.description,
                duration_minutes: fbt.duration_minutes || 180,
                total_questions: fbt.total_questions || 75,
                subjects: fbt.subjects,
                hide_results_student: fbt.hide_results_student ? 1 : 0,
                allow_retake: fbt.allow_retake === 0 ? 0 : 1,
                marking_scheme: fbt.marking_scheme || null,
                key_overrides: fbt.key_overrides || null,
                target_batches: fbt.target_batches || [],
                target_emails: fbt.target_emails || [],
                tab_switch_limit: fbt.tab_switch_limit || 0,
                practice_mode: Number(fbt.practice_mode) === 1 ? 1 : 0,
                window_start: fbt.window_start || null,
                window_end: fbt.window_end || null,
                is_active: fbt.is_active === 0 ? 0 : 1,
                total_attempts: 0,
                avg_score: 0,
                created_at: fbt.created_at || new Date().toISOString()
              });
            } else {
              if (fbt.is_active !== undefined) exists.is_active = fbt.is_active === 0 ? 0 : 1;
              if (fbt.allow_retake !== undefined) exists.allow_retake = fbt.allow_retake === 0 ? 0 : 1;
              if (fbt.marking_scheme !== undefined) exists.marking_scheme = fbt.marking_scheme;
              if (fbt.key_overrides !== undefined) exists.key_overrides = fbt.key_overrides;
              if (fbt.target_batches !== undefined) exists.target_batches = fbt.target_batches;
              if (fbt.target_emails !== undefined) exists.target_emails = fbt.target_emails;
              if (fbt.tab_switch_limit !== undefined) exists.tab_switch_limit = fbt.tab_switch_limit;
              if (fbt.practice_mode !== undefined) exists.practice_mode = Number(fbt.practice_mode) === 1 ? 1 : 0;
              if (fbt.duration_minutes) exists.duration_minutes = fbt.duration_minutes;
              if (fbt.title) exists.title = fbt.title;
              if (fbt.window_start !== undefined) exists.window_start = fbt.window_start;
              if (fbt.window_end !== undefined) exists.window_end = fbt.window_end;
            }
          }
        }
      } catch (fbErr) {
        console.error('Error synchronizing tests from Firebase:', fbErr.message);
      }
    }

    const formatted = localTests.map(t => {
      let subjects = [];
      try {
        subjects = typeof t.subjects === 'string' ? JSON.parse(t.subjects) : t.subjects;
      } catch (e) {
        subjects = [t.subjects];
      }

      const matchingSubs = fbSubs.filter(s =>
        String(s.test_id) === String(t.id) ||
        (s.test_code && t.test_code && String(s.test_code) === String(t.test_code))
      );
      const totalAttempts = Math.max(t.total_attempts || 0, matchingSubs.length);
      const avgScore = matchingSubs.length > 0
        ? (matchingSubs.reduce((sum, s) => sum + (Number(s.total_score) || 0), 0) / matchingSubs.length).toFixed(1)
        : (t.avg_score ? parseFloat(t.avg_score).toFixed(1) : 0);

      return {
        id: t.id,
        testCode: t.test_code,
        title: t.title,
        description: t.description,
        durationMinutes: t.duration_minutes,
        totalQuestions: t.total_questions,
        subjects,
        hideResultsStudent: t.hide_results_student === 1,
        allowRetake: t.allow_retake !== 0,
        markingScheme: resolveMarkingScheme(t.marking_scheme),
        keyOverrides: normalizeKeyOverrides(t.key_overrides),
        targetBatches: parseTargetBatches(t.target_batches),
        targetEmails: parseTargetEmails(t.target_emails),
        tabSwitchLimit: Number(t.tab_switch_limit) || 0,
        practiceMode: Number(t.practice_mode) === 1,
        windowStart: t.window_start || null,
        windowEnd: t.window_end || null,
        isActive: t.is_active !== 0,
        totalAttempts,
        avgScore,
        createdAt: t.created_at
      };
    });

    formatted.sort((a, b) => Number(b.id) - Number(a.id));
    return res.json({ tests: formatted });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to fetch test catalog' });
  }
});

/**
 * GET /api/admin/tests/:id/leaderboard
 * Admin-only test leaderboard & aggregate analytics (hidden from students)
 */
router.get('/tests/:id/leaderboard', async (req, res) => {
  try {
    const testId = req.params.id;
    let test = await query.get('SELECT * FROM tests WHERE id = ? OR test_code = ?', [testId, testId]).catch(() => null);
    if (!test && firebaseStore.isAvailable()) {
      test = await firebaseStore.getTest(testId);
    }
    if (!test) return res.status(404).json({ error: 'Test not found' });

    let subs = [];
    if (firebaseStore.isAvailable()) {
      const fbAll = await firebaseStore.getSubmissions(null, 2000);
      subs = fbAll.filter(s =>
        String(s.test_id) === String(test.id) ||
        (test.test_code && s.test_code && String(s.test_code) === String(test.test_code))
      );
    }
    if (subs.length === 0) {
      subs = await query.all(
        `SELECT s.*, u.name AS user_name, u.email AS user_email
         FROM submissions s JOIN users u ON u.id = s.user_id
         WHERE s.test_id = ?`,
        [test.id]
      ).catch(() => []);
    }

    const sorted = subs.slice().sort((a, b) => {
      const scoreDiff = (Number(b.total_score) || 0) - (Number(a.total_score) || 0);
      if (scoreDiff !== 0) return scoreDiff;
      return (Number(a.time_taken_sec) || 0) - (Number(b.time_taken_sec) || 0);
    });

    const totalAttempts = sorted.length;
    const avgScore = totalAttempts > 0
      ? parseFloat((sorted.reduce((sum, s) => sum + (Number(s.total_score) || 0), 0) / totalAttempts).toFixed(1))
      : 0;
    const topScore = totalAttempts > 0 ? (Number(sorted[0].total_score) || 0) : 0;
    const topperName = totalAttempts > 0 ? (sorted[0].user_name || 'Candidate') : '--';

    return res.json({
      test: { id: test.id, title: test.title, testCode: test.test_code, maxMarks: (test.total_questions || 75) * 4 },
      summary: { totalAttempts, avgScore, topScore, topperName },
      rankings: sorted.map((s, idx) => ({
        rank: idx + 1,
        submissionId: s.id,
        studentName: s.user_name || 'Candidate',
        studentEmail: s.user_email || '',
        totalScore: s.total_score || 0,
        maxMarks: s.max_marks || ((test.total_questions || 75) * 4),
        correct: s.correct_count || 0,
        incorrect: s.incorrect_count || 0,
        accuracy: s.accuracy_percent || 0,
        timeTakenSec: s.time_taken_sec || 0,
        tabSwitches: s.violations?.tabSwitches || 0,
        submittedAt: s.submitted_at
      }))
    });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to generate leaderboard' });
  }
});

/**
 * GET /api/admin/tests/:id/answer-key
 * List parsed questions, official keys, marking scheme, and overrides for Admin Key Editor
 */
router.get('/tests/:id/answer-key', async (req, res) => {
  try {
    const testId = req.params.id;
    let test = await query.get('SELECT * FROM tests WHERE id = ? OR test_code = ?', [testId, testId]).catch(() => null);
    if (!test && firebaseStore.isAvailable()) {
      test = await firebaseStore.getTest(testId);
    }
    if (!test) return res.status(404).json({ error: 'Test not found' });

    const html = await loadTestHtml(test);
    const questions = html ? extractQuestionMetaList(html) : [];
    const markingScheme = resolveMarkingScheme(test.marking_scheme);
    const keyOverrides = normalizeKeyOverrides(test.key_overrides);

    return res.json({
      test: { id: test.id, title: test.title, testCode: test.test_code },
      markingScheme,
      keyOverrides,
      questions
    });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to load test answer key' });
  }
});

/**
 * POST /api/admin/tests/:id/regrade
 * Save Answer Key Overrides / Bonus Drops and Custom Marking Scheme, then re-grade all submissions
 */
router.post('/tests/:id/regrade', async (req, res) => {
  try {
    const testId = req.params.id;
    let test = await query.get('SELECT * FROM tests WHERE id = ? OR test_code = ?', [testId, testId]).catch(() => null);
    if (!test && firebaseStore.isAvailable()) {
      test = await firebaseStore.getTest(testId);
    }
    if (!test) return res.status(404).json({ error: 'Test not found' });

    const { keyOverrides: rawOverrides, markingScheme: rawScheme } = req.body || {};
    const finalOverrides = rawOverrides !== undefined ? normalizeKeyOverrides(rawOverrides) : normalizeKeyOverrides(test.key_overrides);
    const finalScheme = rawScheme !== undefined ? resolveMarkingScheme(rawScheme) : resolveMarkingScheme(test.marking_scheme);

    const ovStr = JSON.stringify(finalOverrides);
    const schemeStr = JSON.stringify(finalScheme);

    await query.run(
      `UPDATE tests SET key_overrides = ?, marking_scheme = ? WHERE id = ?`,
      [ovStr, schemeStr, test.id]
    ).catch(() => {});

    if (firebaseStore.isAvailable()) {
      const rtdb = firebaseStore.getDb();
      if (rtdb) {
        await rtdb.ref(`cbt/tests/${test.id}`).update({
          key_overrides: finalOverrides,
          marking_scheme: finalScheme,
          updatedAt: new Date().toISOString()
        });
        await firebaseStore.getTests(true);
      }
    }

    const { answerKeyMap } = await loadTestGradingContext(test, test.id);
    if (!answerKeyMap || Object.keys(answerKeyMap).length === 0) {
      return res.status(400).json({ error: 'No answer keys found to re-grade this paper' });
    }

    const subsMap = new Map();
    const localSubs = await query.all(`SELECT * FROM submissions WHERE test_id = ?`, [test.id]).catch(() => []);
    for (const s of localSubs) subsMap.set(String(s.id), s);

    if (firebaseStore.isAvailable()) {
      const fbAll = await firebaseStore.getSubmissions(null, 2000);
      for (const s of fbAll) {
        const matches = String(s.test_id) === String(test.id) ||
          (test.test_code && s.test_code && String(s.test_code) === String(test.test_code));
        if (matches && !subsMap.has(String(s.id))) {
          subsMap.set(String(s.id), s);
        }
      }
    }

    let updatedCount = 0;
    for (const [subId, sub] of subsMap.entries()) {
      const graded = gradeSubmission(sub.answers_json, answerKeyMap, finalScheme, finalOverrides);
      if (!graded) continue;

      await query.run(
        `UPDATE submissions SET total_score = ?, max_marks = ?, correct_count = ?, incorrect_count = ?, unattempted_count = ?, accuracy_percent = ?, subject_stats_json = ? WHERE id = ?`,
        [
          graded.totalScore,
          graded.maxMarks,
          graded.correctCount,
          graded.incorrectCount,
          graded.unattemptedCount,
          graded.accuracy,
          JSON.stringify(graded.subjectStats || []),
          subId
        ]
      ).catch(() => {});

      if (firebaseStore.isAvailable()) {
        await firebaseStore.updateSubmissionScore(subId, {
          total_score: graded.totalScore,
          max_marks: graded.maxMarks,
          correct_count: graded.correctCount,
          incorrect_count: graded.incorrectCount,
          unattempted_count: graded.unattemptedCount,
          accuracy_percent: graded.accuracy,
          subject_stats: graded.subjectStats || []
        });
      }
      updatedCount += 1;
    }

    return res.json({
      message: `Overrides saved and ${updatedCount} submission(s) re-graded cleanly`,
      updatedCount,
      markingScheme: finalScheme,
      keyOverrides: finalOverrides
    });
  } catch (error) {
    console.error('Regrade error:', error);
    return res.status(500).json({ error: 'Failed to re-grade submissions' });
  }
});

/**
 * PATCH /api/admin/tests/:id
 * Update test settings (window, active state, retake policy, marking scheme, batches, tab limit, title, duration)
 */
router.patch('/tests/:id', async (req, res) => {
  try {
    const testId = req.params.id;
    const {
      hideResultsStudent,
      allowRetake,
      isActive,
      title,
      durationMinutes,
      windowStart,
      windowEnd,
      markingScheme,
      keyOverrides,
      targetBatches,
      targetEmails,
      tabSwitchLimit,
      practiceMode
    } = req.body;

    const updates = [];
    const params = [];

    if (hideResultsStudent !== undefined) {
      updates.push('hide_results_student = ?');
      params.push(parseBinaryFlag(hideResultsStudent, 0));
    }
    if (allowRetake !== undefined) {
      updates.push('allow_retake = ?');
      params.push(parseBinaryFlag(allowRetake, 1));
    }
    if (isActive !== undefined) {
      updates.push('is_active = ?');
      params.push(parseBinaryFlag(isActive, 1));
    }
    if (title) {
      updates.push('title = ?');
      params.push(String(title).trim());
    }
    if (durationMinutes) {
      updates.push('duration_minutes = ?');
      params.push(parseInt(durationMinutes, 10));
    }
    if (windowStart !== undefined) {
      const normStart = normalizeWindowDate(windowStart);
      updates.push('window_start = ?');
      params.push(normStart);
    }
    if (windowEnd !== undefined) {
      const normEnd = normalizeWindowDate(windowEnd);
      updates.push('window_end = ?');
      params.push(normEnd);
    }
    if (markingScheme !== undefined) {
      updates.push('marking_scheme = ?');
      params.push(JSON.stringify(resolveMarkingScheme(markingScheme)));
    }
    if (keyOverrides !== undefined) {
      updates.push('key_overrides = ?');
      params.push(JSON.stringify(normalizeKeyOverrides(keyOverrides)));
    }
    if (targetBatches !== undefined) {
      updates.push('target_batches = ?');
      params.push(JSON.stringify(parseTargetBatches(targetBatches)));
    }
    if (targetEmails !== undefined) {
      updates.push('target_emails = ?');
      params.push(JSON.stringify(parseTargetEmails(targetEmails)));
    }
    if (tabSwitchLimit !== undefined) {
      updates.push('tab_switch_limit = ?');
      params.push(Math.max(0, Math.min(50, parseInt(tabSwitchLimit, 10) || 0)));
    }
    if (practiceMode !== undefined) {
      updates.push('practice_mode = ?');
      params.push(parseBinaryFlag(practiceMode, 0));
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }

    params.push(testId);
    await query.run(`UPDATE tests SET ${updates.join(', ')} WHERE id = ?`, params).catch(() => {});

    if (firebaseStore.isAvailable()) {
      try {
        const rtdb = firebaseStore.getDb();
        if (rtdb) {
          const fbUpdate = {};
          if (hideResultsStudent !== undefined) fbUpdate['hide_results_student'] = parseBinaryFlag(hideResultsStudent, 0);
          if (allowRetake !== undefined) fbUpdate['allow_retake'] = parseBinaryFlag(allowRetake, 1);
          if (isActive !== undefined) fbUpdate['is_active'] = parseBinaryFlag(isActive, 1);
          if (title) fbUpdate['title'] = String(title).trim();
          if (durationMinutes) fbUpdate['duration_minutes'] = parseInt(durationMinutes, 10);
          if (windowStart !== undefined) fbUpdate['window_start'] = normalizeWindowDate(windowStart);
          if (windowEnd !== undefined) fbUpdate['window_end'] = normalizeWindowDate(windowEnd);
          if (markingScheme !== undefined) fbUpdate['marking_scheme'] = resolveMarkingScheme(markingScheme);
          if (keyOverrides !== undefined) fbUpdate['key_overrides'] = normalizeKeyOverrides(keyOverrides);
          if (targetBatches !== undefined) fbUpdate['target_batches'] = parseTargetBatches(targetBatches);
          if (targetEmails !== undefined) fbUpdate['target_emails'] = parseTargetEmails(targetEmails);
          if (tabSwitchLimit !== undefined) fbUpdate['tab_switch_limit'] = Math.max(0, Math.min(50, parseInt(tabSwitchLimit, 10) || 0));
          if (practiceMode !== undefined) fbUpdate['practice_mode'] = parseBinaryFlag(practiceMode, 0);
          fbUpdate['updatedAt'] = new Date().toISOString();
          await rtdb.ref(`cbt/tests/${testId}`).update(fbUpdate);
          await firebaseStore.getTests(true);
        }
      } catch (e) {}
    }

    return res.json({ message: 'Test updated successfully' });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to update test' });
  }
});

/**
 * DELETE /api/admin/tests/:id
 * Delete test and remove file
 */
router.delete('/tests/:id', async (req, res) => {
  try {
    const testId = req.params.id;
    let test = await query.get('SELECT * FROM tests WHERE id = ?', [testId]).catch(() => null);
    if (!test && firebaseStore.isAvailable()) {
      test = await firebaseStore.getTest(testId);
    }

    if (!test) {
      return res.status(404).json({ error: 'Test not found' });
    }

    try {
      if (test.file_name) {
        const filePath = path.join(uploadDir, test.file_name);
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      }
    } catch (e) {}

    await query.run('DELETE FROM submissions WHERE test_id = ?', [testId]).catch(() => {});
    await query.run('DELETE FROM tests WHERE id = ?', [testId]).catch(() => {});

    if (test.test_code || test.id) {
      if (test.test_code) {
        await query.run('INSERT OR IGNORE INTO deleted_tests (test_code) VALUES (?)', [test.test_code]).catch(() => {});
      }
      await firebaseStore.deleteTest(test.id || testId, test.test_code).catch(() => {});
    }

    return res.json({ message: 'Test and associated submissions deleted successfully' });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to delete test' });
  }
});

/**
 * GET /api/admin/results
 * View all candidate exam results and submissions with device info
 * Serves as the master Admin Leaderboard
 */
router.get('/results', async (req, res) => {
  try {
    if (firebaseStore.isAvailable()) {
      const fbSubs = await firebaseStore.getSubmissions();
      if (fbSubs && fbSubs.length > 0) {
        return res.json({
          results: fbSubs.map(s => {
            let device = {};
            try { device = JSON.parse(s.device_info || '{}'); } catch(e) {}
            return {
              id: s.id,
              studentName: s.user_name || 'Candidate',
              studentEmail: s.user_email || 'candidate@gmail.com',
              testTitle: s.test_title || 'CBT Paper',
              testCode: s.test_code || 'CBT',
              totalScore: s.total_score,
              maxMarks: s.max_marks || 300,
              correct: s.correct_count || 0,
              incorrect: s.incorrect_count || 0,
              unattempted: s.unattempted_count || 0,
              accuracy: s.accuracy_percent || 0,
              timeTakenSec: s.time_taken_sec || 0,
              submittedAt: s.submitted_at,
              deviceOs: device.os || 'Unknown',
              deviceBrowser: device.browser || 'Unknown',
              deviceIp: device.ip || 'Unknown',
              tabSwitches: (s.violations && s.violations.tabSwitches) || 0,
              fullscreenExits: (s.violations && s.violations.fullscreenExits) || 0
            };
          })
        });
      }
    }

    const testFilter = req.query.testId ? 'WHERE s.test_id = ' + parseInt(req.query.testId, 10) : '';

    const results = await query.all(
      `SELECT s.id, s.total_score, s.max_marks, s.correct_count, s.incorrect_count,
              s.unattempted_count, s.accuracy_percent, s.time_taken_sec, s.device_info,
              s.submitted_at,
              u.name AS student_name, u.email AS student_email,
              t.title AS test_title, t.test_code
       FROM submissions s
       JOIN users u ON u.id = s.user_id
       JOIN tests t ON t.id = s.test_id
       ${testFilter}
       ORDER BY s.submitted_at DESC`
    );

    const formatted = results.map(r => {
      let device = {};
      try {
        device = JSON.parse(r.device_info || '{}');
      } catch (e) {}

      return {
        id: r.id,
        studentName: r.student_name,
        studentEmail: r.student_email,
        testTitle: r.test_title,
        testCode: r.test_code,
        totalScore: r.total_score,
        maxMarks: r.max_marks,
        correct: r.correct_count,
        incorrect: r.incorrect_count,
        unattempted: r.unattempted_count,
        accuracy: r.accuracy_percent,
        timeTakenSec: r.time_taken_sec,
        submittedAt: r.submitted_at,
        deviceOs: device.os || 'Unknown',
        deviceBrowser: device.browser || 'Unknown',
        deviceIp: device.ip || 'Unknown'
      };
    });

    return res.json({ results: formatted });
  } catch (error) {
    console.error('Fetch results error:', error);
    return res.status(500).json({ error: 'Failed to retrieve test submissions' });
  }
});

/**
 * GET /api/admin/results/:submissionId
 * View single submission breakdown with responses AND Proctoring Photos (Feature 2)
 */
router.get('/results/:submissionId', async (req, res) => {
  try {
    const subId = req.params.submissionId;
    let sub = null;
    
    try {
      sub = await query.get(
        `SELECT s.*, u.name AS student_name, u.email AS student_email,
                t.title AS test_title, t.test_code, t.subjects
         FROM submissions s
         JOIN users u ON u.id = s.user_id
         JOIN tests t ON t.id = s.test_id
         WHERE s.id = ?`,
        [subId]
      );
    } catch (e) {}

    // Fallback to Firebase Realtime Database
    if (!sub && firebaseStore.isAvailable()) {
      const fbSub = await firebaseStore.getSubmission(subId);
      if (fbSub) {
        let answers = {};
        let device = {};
        let proctoringPhotos = [];
        try {
          answers = typeof fbSub.answers_json === 'string' ? JSON.parse(fbSub.answers_json) : (fbSub.answers_json || {});
          device = typeof fbSub.device_info === 'string' ? JSON.parse(fbSub.device_info) : (fbSub.device_info || {});
          proctoringPhotos = typeof fbSub.proctoring_photos === 'string' ? JSON.parse(fbSub.proctoring_photos) : (fbSub.proctoring_photos || []);
        } catch (e) {}

        return res.json({
          submission: {
            id: fbSub.id,
            studentName: fbSub.user_name || 'Candidate',
            studentEmail: fbSub.user_email || 'candidate@gmail.com',
            testTitle: fbSub.test_title || 'CBT Paper',
            testCode: fbSub.test_code || 'CBT',
            totalScore: fbSub.total_score,
            maxMarks: fbSub.max_marks || 300,
            correct: fbSub.correct_count || 0,
            incorrect: fbSub.incorrect_count || 0,
            unattempted: fbSub.unattempted_count || 0,
            accuracy: fbSub.accuracy_percent || 0,
            timeTakenSec: fbSub.time_taken_sec || 0,
            submittedAt: fbSub.submitted_at,
            device,
            answers,
            proctoringPhotos,
            violations: fbSub.violations || {}
          }
        });
      }
    }

    if (!sub) {
      return res.status(404).json({ error: 'Submission not found' });
    }

    let answers = {};
    let device = {};
    let proctoringPhotos = [];
    let violations = {};
    try {
      answers = JSON.parse(sub.answers_json || '{}');
      device = JSON.parse(sub.device_info || '{}');
      proctoringPhotos = sub.proctoring_photos ? (typeof sub.proctoring_photos === 'string' ? JSON.parse(sub.proctoring_photos) : sub.proctoring_photos) : [];
      violations = sub.violations_json ? JSON.parse(sub.violations_json) : {};
    } catch (e) {}

    return res.json({
      submission: {
        id: sub.id,
        studentName: sub.student_name,
        studentEmail: sub.student_email,
        testTitle: sub.test_title,
        testCode: sub.test_code,
        totalScore: sub.total_score,
        maxMarks: sub.max_marks,
        correct: sub.correct_count,
        incorrect: sub.incorrect_count,
        unattempted: sub.unattempted_count,
        accuracy: sub.accuracy_percent,
        timeTakenSec: sub.time_taken_sec,
        submittedAt: sub.submitted_at,
        device,
        answers,
        proctoringPhotos,
        violations
      }
    });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to retrieve submission details' });
  }
});

/**
 * Emergency Broadcast APIs (Feature 5)
 */
router.post('/broadcast', async (req, res) => {
  try {
    const { message, level = 'urgent' } = req.body;
    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Broadcast message cannot be empty' });
    }
    if (firebaseStore.isAvailable()) {
      await firebaseStore.setBroadcast({ message: message.trim(), level });
    }
    return res.json({ message: 'Live announcement dispatched to all candidate exam screens' });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to dispatch broadcast' });
  }
});

router.delete('/broadcast', async (req, res) => {
  try {
    if (firebaseStore.isAvailable()) {
      await firebaseStore.clearBroadcast();
    }
    return res.json({ message: 'Active broadcast cleared' });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to clear broadcast' });
  }
});

router.get('/broadcast', async (req, res) => {
  try {
    let broadcast = null;
    if (firebaseStore.isAvailable()) {
      broadcast = await firebaseStore.getBroadcast();
    }
    return res.json({ broadcast });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to retrieve broadcast' });
  }
});

/**
 * Global Admin Settings (Post-Submit Anti-Cheat Proof Popup toggle)
 */
router.get('/settings', async (req, res) => {
  try {
    const postSubmitProofPopup = await getBooleanSetting('post_submit_proof_popup', false);
    return res.json({ postSubmitProofPopup });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to retrieve admin settings' });
  }
});

router.patch('/settings', async (req, res) => {
  try {
    const { postSubmitProofPopup } = req.body || {};
    if (postSubmitProofPopup === undefined) {
      return res.status(400).json({ error: 'Missing setting value' });
    }
    const enabled = await setBooleanSetting('post_submit_proof_popup', Boolean(postSubmitProofPopup));
    return res.json({
      message: enabled
        ? 'Post-Submit Proof Popup enabled for all candidate test submissions'
        : 'Post-Submit Proof Popup disabled — normal submission flow restored',
      postSubmitProofPopup: enabled
    });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to update admin settings' });
  }
});

/**
 * GET /api/admin/export/csv
 * Export results to CSV
 */
router.get('/export/csv', async (req, res) => {
  try {
    let results = [];
    if (firebaseStore.isAvailable()) {
      const fbSubs = await firebaseStore.getSubmissions();
      if (fbSubs && fbSubs.length > 0) {
        results = fbSubs.map(s => {
          let dev = {};
          try { dev = JSON.parse(s.device_info || '{}'); } catch(e) {}
          return {
            id: s.id,
            student_name: s.user_name || 'Candidate',
            student_email: s.user_email || 'candidate@gmail.com',
            test_title: s.test_title || 'CBT Paper',
            total_score: s.total_score,
            max_marks: s.max_marks || 300,
            correct_count: s.correct_count,
            incorrect_count: s.incorrect_count,
            unattempted_count: s.unattempted_count,
            accuracy_percent: s.accuracy_percent,
            time_taken_sec: s.time_taken_sec,
            device_info: s.device_info,
            submitted_at: s.submitted_at
          };
        });
      }
    }

    if (results.length === 0) {
      results = await query.all(
        `SELECT s.id, u.name AS student_name, u.email AS student_email,
                t.title AS test_title, s.total_score, s.max_marks,
                s.correct_count, s.incorrect_count, s.unattempted_count,
                s.accuracy_percent, s.time_taken_sec, s.device_info, s.submitted_at
         FROM submissions s
         JOIN users u ON u.id = s.user_id
         JOIN tests t ON t.id = s.test_id
         ORDER BY s.submitted_at DESC`
      );
    }

    let csv = 'ID,Student Name,Email,Test,Score,Max Marks,Correct,Incorrect,Unattempted,Accuracy %,Time (sec),Device OS,Browser,IP,Submitted At\n';

    results.forEach(r => {
      let dev = {};
      try { dev = JSON.parse(r.device_info || '{}'); } catch (e) {}
      const escape = (str) => `"${String(str || '').replace(/"/g, '""')}"`;

      csv += [
        r.id,
        escape(r.student_name),
        escape(r.student_email),
        escape(r.test_title),
        r.total_score,
        r.max_marks,
        r.correct_count,
        r.incorrect_count,
        r.unattempted_count,
        r.accuracy_percent,
        r.time_taken_sec,
        escape(dev.os || 'Unknown'),
        escape(dev.browser || 'Unknown'),
        escape(dev.ip || 'Unknown'),
        escape(r.submitted_at)
      ].join(',') + '\n';
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="CBT_Exam_Results.csv"');
    return res.send(csv);
  } catch (error) {
    return res.status(500).send('Error generating CSV export');
  }
});

/**
 * Candidate Roster Management APIs (List, Reset Password, Enable/Disable, Delete)
 */
router.get('/students', async (req, res) => {
  try {
    const userMap = new Map();
    const localUsers = await query.all("SELECT id, name, email, role, disabled, batch, created_at FROM users WHERE role != 'ADMIN'").catch(() => []);
    for (const u of localUsers) {
      const email = String(u.email || '').toLowerCase();
      if (email) {
        userMap.set(email, {
          id: u.id,
          name: u.name,
          email,
          role: u.role || 'STUDENT',
          batch: u.batch || '',
          createdAt: u.created_at,
          disabled: u.disabled === 1
        });
      }
    }

    let subs = [];
    if (firebaseStore.isAvailable()) {
      const [fbUsers, fbSubs] = await Promise.all([
        firebaseStore.getAllUsers(),
        firebaseStore.getSubmissions(null, 2000)
      ]);
      subs = fbSubs || [];
      for (const fu of fbUsers) {
        if ((fu.role || 'STUDENT') === 'ADMIN') continue;
        const email = String(fu.email || '').toLowerCase();
        if (email) {
          userMap.set(email, {
            id: fu.id,
            name: fu.name || 'Student',
            email,
            role: fu.role || 'STUDENT',
            batch: fu.batch || '',
            createdAt: fu.createdAt || null,
            disabled: !!fu.disabled
          });
        }
      }
    }

    const students = Array.from(userMap.values()).map(st => ({
      ...st,
      attemptsCount: subs.filter(s => String(s.user_email || '').toLowerCase() === st.email).length
    }));
    students.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

    return res.json({ students });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to retrieve student roster' });
  }
});

router.patch('/students/:email/batch', async (req, res) => {
  try {
    const cleanEmail = decodeURIComponent(req.params.email).trim().toLowerCase();
    const batch = String(req.body?.batch || '').trim().slice(0, 40);
    await query.run('UPDATE users SET batch = ? WHERE LOWER(email) = ?', [batch, cleanEmail]).catch(() => {});
    if (firebaseStore.isAvailable()) {
      const fbUser = await firebaseStore.getUser(cleanEmail);
      if (fbUser) {
        await firebaseStore.saveUser({ ...fbUser, batch });
      }
    }
    return res.json({ message: `Updated batch for ${cleanEmail} to ${batch || 'All / General'}`, batch });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to update student batch' });
  }
});

router.patch('/students/:email/password', async (req, res) => {
  try {
    const cleanEmail = decodeURIComponent(req.params.email).trim().toLowerCase();
    const newPassword = String(req.body?.newPassword || '').trim();
    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }
    const newHash = await bcrypt.hash(newPassword, 10);
    await query.run('UPDATE users SET password_hash = ? WHERE email = ?', [newHash, cleanEmail]).catch(() => {});
    if (firebaseStore.isAvailable()) {
      const fbUser = await firebaseStore.getUser(cleanEmail);
      if (fbUser) {
        await firebaseStore.saveUser({ ...fbUser, password_hash: newHash });
      }
    }
    return res.json({ message: `Password updated for ${cleanEmail}` });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to reset student password' });
  }
});

async function revokeUserSessions(cleanEmail, reason = 'terminated_by_admin') {
  await query.run(
    `UPDATE sessions SET is_active = 0, terminated_reason = ?
     WHERE is_active = 1 AND user_id IN (SELECT id FROM users WHERE LOWER(email) = ?)`,
    [reason, cleanEmail]
  ).catch(() => {});
  if (firebaseStore.isAvailable()) {
    await firebaseStore.terminateSessionsByEmail(cleanEmail, reason);
  }
}

router.patch('/students/:email/status', async (req, res) => {
  try {
    const cleanEmail = decodeURIComponent(req.params.email).trim().toLowerCase();
    const disabled = !!req.body?.disabled;
    await query.run('UPDATE users SET disabled = ? WHERE LOWER(email) = ?', [disabled ? 1 : 0, cleanEmail]).catch(() => {});
    if (firebaseStore.isAvailable()) {
      const fbUser = await firebaseStore.getUser(cleanEmail);
      if (fbUser) {
        await firebaseStore.saveUser({ ...fbUser, disabled });
      }
    }
    if (disabled) {
      await revokeUserSessions(cleanEmail, 'account_disabled_by_admin');
    }
    return res.json({ message: `${cleanEmail} ${disabled ? 'disabled and active sessions terminated' : 're-enabled'}` });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to update account status' });
  }
});

router.delete('/students/:email', async (req, res) => {
  try {
    const cleanEmail = decodeURIComponent(req.params.email).trim().toLowerCase();
    await revokeUserSessions(cleanEmail, 'account_deleted_by_admin');
    await query.run('DELETE FROM users WHERE LOWER(email) = ?', [cleanEmail]).catch(() => {});
    if (firebaseStore.isAvailable()) {
      await firebaseStore.deleteUser(cleanEmail);
    }
    return res.json({ message: `Removed candidate ${cleanEmail}` });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to delete student account' });
  }
});

/**
 * Custom PDF Test Request Inbox Management APIs
 */
router.get('/requests', async (req, res) => {
  try {
    const map = new Map();
    const localRows = await query.all(`SELECT * FROM custom_test_requests ORDER BY created_at DESC`).catch(() => []);
    for (const r of localRows) map.set(String(r.id), r);

    if (firebaseStore.isAvailable()) {
      const fbRows = await firebaseStore.getTestRequests();
      for (const r of fbRows) {
        map.set(String(r.id), r);
      }
    }

    const requests = Array.from(map.values()).sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
    const pendingCount = requests.filter(r => (r.status || 'PENDING') === 'PENDING').length;
    return res.json({ requests, pendingCount });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to retrieve student PDF requests' });
  }
});

router.get('/requests/:id/pdf', async (req, res) => {
  try {
    const reqId = req.params.id;
    let meta = await query.get(`SELECT file_name FROM custom_test_requests WHERE id = ?`, [reqId]).catch(() => null);
    if (!meta && firebaseStore.isAvailable()) {
      const all = await firebaseStore.getTestRequests();
      meta = all.find(r => String(r.id) === String(reqId)) || null;
    }

    let pdfBuf = loadLocalRequestPdf(reqId);
    if (!pdfBuf && firebaseStore.isAvailable()) {
      const b64 = await firebaseStore.getRequestPdf(reqId);
      if (b64) pdfBuf = Buffer.from(b64, 'base64');
    }
    if (!pdfBuf || pdfBuf.length === 0) {
      return res.status(404).json({ error: 'PDF file not found or already purged' });
    }

    const filename = (meta && meta.file_name) || `${reqId}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
    return res.send(pdfBuf);
  } catch (error) {
    return res.status(500).json({ error: 'Failed to download PDF' });
  }
});

router.patch('/requests/:id', async (req, res) => {
  try {
    const reqId = req.params.id;
    const { status, adminNote, purgePdf } = req.body || {};
    const updates = [];
    const params = [];
    const patch = { updated_at: new Date().toISOString() };

    if (status) {
      const cleanStatus = String(status).trim().toUpperCase();
      updates.push('status = ?');
      params.push(cleanStatus);
      patch.status = cleanStatus;
    }
    if (adminNote !== undefined) {
      const cleanNote = String(adminNote || '').trim().slice(0, 600);
      updates.push('admin_note = ?');
      params.push(cleanNote);
      patch.admin_note = cleanNote;
    }

    if (updates.length > 0) {
      updates.push('updated_at = ?');
      params.push(patch.updated_at);
      params.push(reqId);
      await query.run(`UPDATE custom_test_requests SET ${updates.join(', ')} WHERE id = ?`, params).catch(() => {});
      if (firebaseStore.isAvailable()) {
        await firebaseStore.updateTestRequest(reqId, patch).catch(() => {});
      }
    }

    if (purgePdf) {
      deleteLocalRequestPdf(reqId);
      if (firebaseStore.isAvailable()) await firebaseStore.deleteRequestPdf(reqId);
    }

    return res.json({ message: 'Request updated successfully' });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to update request' });
  }
});

router.delete('/requests/:id', async (req, res) => {
  try {
    const reqId = req.params.id;
    deleteLocalRequestPdf(reqId);
    await query.run(`DELETE FROM custom_test_requests WHERE id = ?`, [reqId]).catch(() => {});
    if (firebaseStore.isAvailable()) {
      await firebaseStore.deleteTestRequest(reqId);
    }
    return res.json({ message: 'Custom PDF request deleted cleanly' });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to delete PDF request' });
  }
});

module.exports = router;
