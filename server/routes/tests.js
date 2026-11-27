const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const { query } = require('../db');
const { authenticate, JWT_SECRET } = require('../middleware/auth');
const { createBridgeScript } = require('../utils/testBridge');
const { buildMistakeMiniCbtHtml } = require('../utils/mistakeCbtBuilder');
const {
  extractAnswerKeyMap,
  extractSingleQuestionDetail,
  stripAnswersFromHtml,
  gradeSubmission,
  resolveMarkingScheme,
  normalizeKeyOverrides
} = require('../utils/answerKeyEngine');
const {
  parseTargetBatches,
  parseTargetEmails,
  isCandidateAllowedForTest,
  loadTestHtml,
  loadTestGradingContext,
  getIstDayKey,
  saveLocalRequestPdf,
  getBooleanSetting
} = require('../utils/testPolicy');
const firebaseStore = require('../firebase');

const MAX_PDF_BYTES = 20 * 1024 * 1024;
const DAILY_PDF_LIMIT = 3;
const VALID_BOOKMARK_ERROR_TAGS = [
  'Silly Mistake',
  'Concept Gap',
  'Formula Forgot',
  'Time Pressure',
  'Calculation Error'
];

async function getStudentRequestUsage(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const dayKey = getIstDayKey();
  const map = new Map();

  const localRows = await query.all(
    `SELECT * FROM custom_test_requests WHERE LOWER(user_email) = ? ORDER BY created_at DESC`,
    [cleanEmail]
  ).catch(() => []);
  for (const r of localRows) map.set(String(r.id), r);

  if (firebaseStore.isAvailable() && cleanEmail) {
    const fbRows = await firebaseStore.getTestRequests(cleanEmail);
    for (const r of fbRows) {
      map.set(String(r.id), r);
    }
  }

  const all = Array.from(map.values()).sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
  const usedToday = all.filter(r => String(r.day_key || '') === dayKey).length;
  return {
    dayKey,
    dailyLimit: DAILY_PDF_LIMIT,
    usedToday,
    remainingToday: Math.max(0, DAILY_PDF_LIMIT - usedToday),
    requests: all
  };
}

async function persistCustomPdfRequest({ user, fileName, pdfBase64, note, preferredTitle = '', preferredDuration = null }) {
  const cleanEmail = (user.email || '').trim().toLowerCase();
  const cleanNote = String(note || '').trim();
  if (!cleanNote || cleanNote.length < 3) {
    const err = new Error('Please describe how you want your test created in the Note box.');
    err.statusCode = 400;
    throw err;
  }

  const usage = await getStudentRequestUsage(cleanEmail);
  if (usage.usedToday >= DAILY_PDF_LIMIT) {
    const err = new Error(`Daily limit reached (${DAILY_PDF_LIMIT}/day). You can submit another PDF request tomorrow (12:00 AM IST).`);
    err.statusCode = 429;
    throw err;
  }

  const cleanB64 = String(pdfBase64 || '')
    .replace(/^data:application\/[^;]+;base64,/i, '')
    .replace(/\s+/g, '');
  if (!cleanB64) {
    const err = new Error('Please attach a valid PDF file.');
    err.statusCode = 400;
    throw err;
  }

  const pdfBuf = Buffer.from(cleanB64, 'base64');
  if (pdfBuf.length === 0 || pdfBuf.length > MAX_PDF_BYTES) {
    const err = new Error('PDF file is empty or exceeds the 20 MB maximum size.');
    err.statusCode = 413;
    throw err;
  }
  if (pdfBuf.slice(0, 5).toString('utf8') !== '%PDF-') {
    const err = new Error('Only valid PDF documents (.pdf) are allowed.');
    err.statusCode = 400;
    throw err;
  }

  const safeName = String(fileName || 'custom_test.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
  const reqId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();
  const durVal = preferredDuration ? (parseInt(preferredDuration, 10) || null) : null;
  const prefTitleClean = String(preferredTitle || '').trim().slice(0, 140);

  saveLocalRequestPdf(reqId, cleanB64);
  if (firebaseStore.isAvailable()) {
    await firebaseStore.saveRequestPdf(reqId, cleanB64);
  }

  const record = {
    id: reqId,
    user_id: user.id,
    user_name: user.name || 'Candidate',
    user_email: cleanEmail,
    user_batch: user.batch || '',
    day_key: usage.dayKey,
    file_name: safeName,
    file_size: pdfBuf.length,
    preferred_title: prefTitleClean,
    preferred_duration: durVal,
    note: cleanNote.slice(0, 1500),
    status: 'PENDING',
    admin_note: '',
    published_test_id: null,
    published_test_code: null,
    published_test_title: null,
    created_at: nowIso,
    updated_at: nowIso
  };

  await query.run(
    `INSERT OR REPLACE INTO custom_test_requests
     (id, user_id, user_name, user_email, user_batch, day_key, file_name, file_size, preferred_title, preferred_duration, note, status, admin_note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', '', ?, ?)`,
    [
      record.id,
      record.user_id,
      record.user_name,
      record.user_email,
      record.user_batch,
      record.day_key,
      record.file_name,
      record.file_size,
      record.preferred_title,
      record.preferred_duration,
      record.note,
      record.created_at,
      record.updated_at
    ]
  ).catch(() => {});

  if (firebaseStore.isAvailable()) {
    await firebaseStore.saveTestRequest(record);
  }

  return {
    request: record,
    dailyLimit: DAILY_PDF_LIMIT,
    usedToday: usage.usedToday + 1,
    remainingToday: Math.max(0, DAILY_PDF_LIMIT - (usage.usedToday + 1))
  };
}

function parseWindowDate(dateStr, clientOffsetMinutes) {
  if (!dateStr) return null;
  dateStr = String(dateStr).trim();
  if (!dateStr) return null;

  // If already standard ISO with Z or explicit offset (+HH:MM / -HH:MM)
  if (dateStr.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(dateStr)) {
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? null : d;
  }

  // If naive datetime e.g. "2026-11-20T10:05" or "2026-11-20 10:05"
  const normalized = dateStr.replace(' ', 'T');
  if (clientOffsetMinutes !== undefined && clientOffsetMinutes !== null && !isNaN(clientOffsetMinutes)) {
    const utcBase = new Date(normalized + 'Z');
    if (!isNaN(utcBase.getTime())) {
      return new Date(utcBase.getTime() + Number(clientOffsetMinutes) * 60000);
    }
  }

  // Standard fallback for India Standard Time (UTC+05:30)
  const istDate = new Date(normalized + '+05:30');
  if (!isNaN(istDate.getTime())) return istDate;

  const directDate = new Date(normalized);
  return isNaN(directDate.getTime()) ? null : directDate;
}

function renderWindowNotice(status, title, targetDate) {
  const isUpcoming = status === 'UPCOMING';
  const heading = isUpcoming ? 'Examination Window Not Open Yet' : 'Examination Window Has Closed';
  const badge = isUpcoming ? 'UPCOMING EXAM' : 'WINDOW EXPIRED';
  const parsedTarget = parseWindowDate(targetDate) || new Date(targetDate);
  const formattedDate = !isNaN(parsedTarget.getTime()) ? parsedTarget.toLocaleString() : targetDate;
  const message = isUpcoming 
    ? `This examination is scheduled to unlock on <strong>${formattedDate}</strong>. Candidate entry is strictly restricted prior to the scheduled window.`
    : `The examination window for this paper concluded on <strong>${formattedDate}</strong>. Late submissions or re-entries are locked as per examination regulations.`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${heading} — National Testing Platform</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      background: radial-gradient(ellipse at center, #1e293b 0%, #0f172a 100%);
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .card {
      max-width: 520px;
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
      background: ${isUpcoming ? '#0284c7' : '#ef4444'};
      color: #ffffff;
      font-weight: 800;
      font-size: 11px;
      letter-spacing: 0.1em;
      border-radius: 9999px;
      margin-bottom: 20px;
    }
    h1 { font-size: 20px; font-weight: 800; margin-bottom: 12px; color: #ffffff; }
    h2 { font-size: 15px; font-weight: 600; color: #38bdf8; margin-bottom: 16px; }
    p { font-size: 13px; color: #94a3b8; line-height: 1.6; margin-bottom: 28px; }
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
    <div class="badge">${badge}</div>
    <h1>${heading}</h1>
    <h2>${title}</h2>
    <p>${message}</p>
    <a href="/#/student" class="btn">Return to Candidate Dashboard</a>
  </div>
</body>
</html>`;
}

/**
 * GET /api/tests/broadcast
 * Public / authenticated broadcast feed for candidate dashboard
 */
router.get('/broadcast', async (req, res) => {
  let broadcast = null;
  if (firebaseStore.isAvailable()) {
    try {
      broadcast = await firebaseStore.getBroadcast();
    } catch (e) {}
  }
  return res.json({ broadcast });
});

async function getAllStudentBookmarks(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return [];

  const localRows = await query.all(
    `SELECT * FROM bookmarks WHERE LOWER(user_email) = ? ORDER BY created_at DESC`,
    [cleanEmail]
  ).catch(() => []);

  const byId = new Map();
  for (const r of localRows) {
    let opts = [];
    try { opts = JSON.parse(r.options_json || '[]'); } catch (e) {}
    byId.set(String(r.id), {
      id: String(r.id),
      testId: String(r.test_id),
      testTitle: r.test_title || 'CBT Paper',
      qNum: r.q_num,
      subject: r.subject || 'General',
      qType: r.q_type || 'MCQ',
      qText: r.q_text || '',
      options: opts,
      userResponse: r.user_response || '',
      officialAnswer: r.official_answer || '',
      note: r.note || '',
      errorTag: r.error_tag || '',
      createdAt: r.created_at
    });
  }

  if (firebaseStore.isAvailable()) {
    const fbRows = await firebaseStore.getBookmarks(cleanEmail);
    for (const fb of fbRows) {
      if (!byId.has(String(fb.id))) {
        byId.set(String(fb.id), { ...fb, errorTag: fb.errorTag || '' });
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

/**
 * GET /api/tests/bookmarks
 * Mistake Notebook: candidate's personal bookmarked questions across all submitted tests
 */
router.get('/bookmarks', authenticate, async (req, res) => {
  try {
    const list = await getAllStudentBookmarks(req.user.email);
    return res.json({ bookmarks: list });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to retrieve bookmarks' });
  }
});

/**
 * POST /api/tests/bookmarks
 * Save, update note, or toggle a question in the candidate's Mistake Notebook
 */
router.post('/bookmarks', authenticate, async (req, res) => {
  try {
    const cleanEmail = (req.user.email || '').toLowerCase();
    const {
      testId,
      testTitle = '',
      qNum,
      subject = 'General',
      qType = 'MCQ',
      qText = '',
      options = [],
      userResponse = '',
      officialAnswer = '',
      note = '',
      errorTag = '',
      toggle = false
    } = req.body || {};

    const cleanErrorTag = VALID_BOOKMARK_ERROR_TAGS.includes(String(errorTag || '').trim())
      ? String(errorTag).trim()
      : '';

    if (!testId || qNum === undefined || qNum === null) {
      return res.status(400).json({ error: 'testId and qNum are required' });
    }

    const bookmarkId = `${testId}_${qNum}`;
    if (toggle) {
      const existingLocal = await query.get(
        `SELECT id FROM bookmarks WHERE id = ? AND LOWER(user_email) = ?`,
        [bookmarkId, cleanEmail]
      ).catch(() => null);
      let existingFb = null;
      if (!existingLocal && firebaseStore.isAvailable()) {
        const all = await firebaseStore.getBookmarks(cleanEmail);
        existingFb = all.find(b => String(b.id) === bookmarkId);
      }
      if (existingLocal || existingFb) {
        await query.run(`DELETE FROM bookmarks WHERE id = ? AND LOWER(user_email) = ?`, [bookmarkId, cleanEmail]).catch(() => {});
        if (firebaseStore.isAvailable()) {
          await firebaseStore.deleteBookmark(cleanEmail, bookmarkId).catch(() => {});
        }
        return res.json({ bookmarked: false, id: bookmarkId, message: 'Removed from Mistake Notebook' });
      }
    }

    let finalTitle = testTitle;
    let finalText = qText;
    let finalOptions = Array.isArray(options) ? options : [];
    let finalSubject = subject;
    let finalType = qType;
    let finalOfficial = officialAnswer;

    let test = await query.get('SELECT * FROM tests WHERE id = ? OR test_code = ?', [testId, testId]).catch(() => null);
    if (!test && firebaseStore.isAvailable()) {
      test = await firebaseStore.getTest(testId);
    }

    // Enrich missing metadata cleanly from server test if needed
    if ((!finalTitle || !finalText || !finalOfficial) && test) {
      if (!finalTitle) finalTitle = test.title || 'CBT Paper';
      if (!finalText || !finalOfficial) {
        const html = await loadTestHtml(test);
        const qDet = html ? extractSingleQuestionDetail(html, qNum) : null;
        if (qDet) {
          if (!finalText) finalText = qDet.text;
          if (!finalOptions.length) finalOptions = qDet.options;
          if (finalSubject === 'General' && qDet.subject) finalSubject = qDet.subject;
          if (qDet.type) finalType = qDet.type;
          if (!finalOfficial) finalOfficial = qDet.answer;
        }
      }
    }

    let canExposeKey = req.user.role === 'ADMIN' || (test && Number(test.practice_mode) === 1);
    if (!canExposeKey) {
      const sqliteUserId = req.user.sqliteId || req.user.id;
      const localSub = await query.get(
        `SELECT s.id FROM submissions s LEFT JOIN users u ON u.id = s.user_id WHERE s.test_id = ? AND (LOWER(u.email) = ? OR s.user_id = ?) LIMIT 1`,
        [(test && test.id) || testId, cleanEmail, sqliteUserId]
      ).catch(() => null);
      if (localSub) canExposeKey = true;
      else if (firebaseStore.isAvailable()) {
        const fbSubs = await firebaseStore.getStudentSubmissions(req.user.id, req.user.email);
        canExposeKey = fbSubs.some(s => String(s.test_id) === String((test && test.id) || testId) || String(s.test_id) === String(testId));
      }
    }

    const createdAt = new Date().toISOString();
    const record = {
      id: bookmarkId,
      testId: String(testId),
      testTitle: finalTitle || 'CBT Paper',
      qNum: String(qNum),
      subject: finalSubject || 'General',
      qType: finalType || 'MCQ',
      qText: String(finalText || '').slice(0, 1200),
      options: finalOptions.slice(0, 8),
      userResponse: userResponse !== null && userResponse !== undefined ? String(userResponse) : '',
      officialAnswer: finalOfficial !== null && finalOfficial !== undefined ? String(finalOfficial) : '',
      note: String(note || '').slice(0, 500),
      errorTag: cleanErrorTag,
      createdAt
    };

    await query.run(
      `INSERT OR REPLACE INTO bookmarks
       (id, user_email, test_id, test_title, q_num, subject, q_type, q_text, options_json, user_response, official_answer, note, error_tag, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        cleanEmail,
        record.testId,
        record.testTitle,
        record.qNum,
        record.subject,
        record.qType,
        record.qText,
        JSON.stringify(record.options),
        record.userResponse,
        record.officialAnswer,
        record.note,
        record.errorTag,
        record.createdAt
      ]
    ).catch(() => {});

    if (firebaseStore.isAvailable()) {
      await firebaseStore.saveBookmark(cleanEmail, record).catch(() => {});
    }

    return res.json({
      bookmarked: true,
      bookmark: canExposeKey ? record : { ...record, officialAnswer: '' },
      message: 'Saved to Mistake Notebook'
    });
  } catch (error) {
    console.error('Bookmark save error:', error);
    return res.status(500).json({ error: 'Failed to save bookmark' });
  }
});

router.delete('/bookmarks/:id', authenticate, async (req, res) => {
  try {
    const cleanEmail = (req.user.email || '').toLowerCase();
    const bookmarkId = req.params.id;
    await query.run(`DELETE FROM bookmarks WHERE id = ? AND LOWER(user_email) = ?`, [bookmarkId, cleanEmail]).catch(() => {});
    if (firebaseStore.isAvailable()) {
      await firebaseStore.deleteBookmark(cleanEmail, bookmarkId).catch(() => {});
    }
    return res.json({ message: 'Bookmark removed' });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to remove bookmark' });
  }
});

/**
 * GET /api/tests/my-attempts
 * Returns all past test attempts by this candidate with complete stats & analysis
 */
router.get('/my-attempts', authenticate, async (req, res) => {
  try {
    const sqliteUserId = req.user.sqliteId || req.user.id;
    let attempts = [];
    try {
      attempts = await query.all(
        `SELECT s.*, COALESCE(t.title, 'CBT Paper') AS test_title, COALESCE(t.test_code, 'CBT') AS test_code
         FROM submissions s
         LEFT JOIN tests t ON t.id = s.test_id
         WHERE s.user_id = ?
         ORDER BY s.submitted_at DESC`,
        [sqliteUserId]
      );
    } catch (e) {}

    if (firebaseStore.isAvailable()) {
      try {
        const fbSubs = await firebaseStore.getStudentSubmissions(req.user.id, req.user.email);
        if (fbSubs && fbSubs.length > 0) {
          fbSubs.forEach(fs => {
            const exists = attempts.find(a => String(a.id) === String(fs.id));
            if (!exists) {
              attempts.push({
                id: fs.id,
                test_id: fs.test_id,
                test_title: fs.test_title || 'CBT Paper',
                test_code: fs.test_code || 'CBT',
                total_score: fs.total_score,
                max_marks: fs.max_marks || 300,
                correct_count: fs.correct_count || 0,
                incorrect_count: fs.incorrect_count || 0,
                unattempted_count: fs.unattempted_count || 0,
                accuracy_percent: fs.accuracy_percent || 0,
                time_taken_sec: fs.time_taken_sec || 0,
                subject_stats_json: fs.subject_stats || null,
                submitted_at: fs.submitted_at
              });
            }
          });
        }
      } catch (e) {}
    }

    attempts.sort((a, b) => new Date(b.submitted_at || 0) - new Date(a.submitted_at || 0));

    return res.json({
      attempts: attempts.map(a => {
        let subjectStats = [];
        try {
          if (a.subject_stats_json) {
            subjectStats = typeof a.subject_stats_json === 'string'
              ? JSON.parse(a.subject_stats_json)
              : a.subject_stats_json;
          } else if (a.subject_stats) {
            subjectStats = a.subject_stats;
          }
        } catch (e) {}
        return {
          id: a.id,
          testId: a.test_id,
          testTitle: a.test_title,
          testCode: a.test_code,
          totalScore: a.total_score,
          maxMarks: a.max_marks || 300,
          correct: a.correct_count || 0,
          incorrect: a.incorrect_count || 0,
          unattempted: a.unattempted_count || 0,
          accuracy: a.accuracy_percent || 0,
          timeTakenSec: a.time_taken_sec || 0,
          subjectStats: Array.isArray(subjectStats) ? subjectStats : [],
          submittedAt: a.submitted_at
        };
      })
    });
  } catch (error) {
    console.error('Fetch student attempts error:', error);
    return res.status(500).json({ error: 'Failed to retrieve test history' });
  }
});

/**
 * GET /api/tests/my-attempts/:submissionId/analysis
 * Subject-wise & Time-Per-Question Personal Analysis for candidate's own submission
 * (Strictly zero peer counts, cohort averages, or toppers)
 */
router.get('/my-attempts/:submissionId/analysis', authenticate, async (req, res) => {
  try {
    const subId = req.params.submissionId;
    const cleanEmail = (req.user.email || '').toLowerCase();
    const sqliteUserId = req.user.sqliteId || req.user.id;

    let sub = await query.get(
      `SELECT s.*, u.email AS user_email FROM submissions s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
      [subId]
    ).catch(() => null);

    if (!sub && firebaseStore.isAvailable()) {
      sub = await firebaseStore.getSubmission(subId);
    }

    if (!sub) {
      return res.status(404).json({ error: 'Attempt not found' });
    }

    const ownerEmail = String(sub.user_email || '').trim().toLowerCase();
    const isOwner = (ownerEmail && ownerEmail === cleanEmail) ||
      String(sub.user_id) === String(req.user.id) ||
      String(sub.user_id) === String(sqliteUserId);
    if (!isOwner && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Forbidden' });
    }

    let test = await query.get('SELECT * FROM tests WHERE id = ? OR test_code = ?', [sub.test_id, sub.test_code || sub.test_id]).catch(() => null);
    if (!test && firebaseStore.isAvailable()) {
      test = await firebaseStore.getTest(sub.test_id || sub.test_code);
    }

    const { answerKeyMap, markingScheme, keyOverrides } = await loadTestGradingContext(test, sub.test_id);
    const graded = gradeSubmission(sub.answers_json, answerKeyMap, markingScheme, keyOverrides);

    let bookmarkedIds = [];
    if (firebaseStore.isAvailable() && cleanEmail) {
      const bm = await firebaseStore.getBookmarks(cleanEmail);
      bookmarkedIds = bm.map(b => String(b.id));
    } else {
      const localBm = await query.all(`SELECT id FROM bookmarks WHERE LOWER(user_email) = ?`, [cleanEmail]).catch(() => []);
      bookmarkedIds = localBm.map(b => String(b.id));
    }

    return res.json({
      attempt: {
        id: sub.id,
        testId: sub.test_id,
        testTitle: (test && test.title) || sub.test_title || 'CBT Paper',
        testCode: (test && test.test_code) || sub.test_code || 'CBT',
        totalScore: graded ? graded.totalScore : sub.total_score,
        maxMarks: graded ? graded.maxMarks : (sub.max_marks || 300),
        correct: graded ? graded.correctCount : (sub.correct_count || 0),
        incorrect: graded ? graded.incorrectCount : (sub.incorrect_count || 0),
        unattempted: graded ? graded.unattemptedCount : (sub.unattempted_count || 0),
        accuracy: graded ? graded.accuracy : (sub.accuracy_percent || 0),
        timeTakenSec: sub.time_taken_sec || 0,
        submittedAt: sub.submitted_at
      },
      markingScheme,
      subjectStats: graded ? graded.subjectStats : [],
      questionBreakdown: graded ? graded.questionResults : [],
      bookmarkedIds
    });
  } catch (error) {
    console.error('Personal analysis error:', error);
    return res.status(500).json({ error: 'Failed to generate personal analysis' });
  }
});

/**
 * GET /api/tests/my-analytics
 * Cross-test progress trend, cumulative subject averages & error-tag breakdown
 */
router.get('/my-analytics', authenticate, async (req, res) => {
  try {
    const cleanEmail = (req.user.email || '').trim().toLowerCase();
    const sqliteUserId = req.user.sqliteId || req.user.id;

    const subById = new Map();
    const localSubs = await query.all(
      `SELECT s.*, t.title AS test_title, t.test_code AS test_code
       FROM submissions s
       LEFT JOIN tests t ON t.id = s.test_id
       LEFT JOIN users u ON u.id = s.user_id
       WHERE s.user_id = ? OR LOWER(u.email) = ?
       ORDER BY s.submitted_at ASC, s.id ASC`,
      [sqliteUserId, cleanEmail]
    ).catch(() => []);

    for (const s of localSubs) {
      subById.set(String(s.id), s);
    }

    if (firebaseStore.isAvailable()) {
      const fbSubs = await firebaseStore.getStudentSubmissions(req.user.id, req.user.email);
      for (const s of fbSubs) {
        if (!subById.has(String(s.id))) {
          subById.set(String(s.id), s);
        }
      }
    }

    // Build test lookup map for missing titles/codes across cold starts
    const testMetaById = new Map();
    const localTests = await query.all(`SELECT id, test_code, title FROM tests`).catch(() => []);
    for (const t of localTests) testMetaById.set(String(t.id), t);
    if (firebaseStore.isAvailable()) {
      const fbTests = await firebaseStore.getTests().catch(() => []);
      for (const t of fbTests) {
        if (!testMetaById.has(String(t.id))) testMetaById.set(String(t.id), t);
      }
    }

    const sortedSubs = Array.from(subById.values()).sort(
      (a, b) => new Date(a.submitted_at || 0) - new Date(b.submitted_at || 0)
    );

    const subjectAccum = new Map();
    const timeline = [];
    let scorePctTotal = 0;
    let accTotal = 0;
    let bestScorePct = 0;

    for (const s of sortedSubs) {
      const tMeta = testMetaById.get(String(s.test_id)) || {};
      const testTitle = s.test_title || tMeta.title || 'CBT Paper';
      const testCode = s.test_code || tMeta.test_code || 'CBT';
      const totalScore = Number(s.total_score) || 0;
      const maxMarks = Number(s.max_marks) || 300;
      const scorePct = maxMarks > 0 ? parseFloat(((totalScore / maxMarks) * 100).toFixed(1)) : 0;
      const accuracy = Number(s.accuracy_percent ?? s.accuracy ?? 0);

      scorePctTotal += scorePct;
      accTotal += accuracy;
      if (scorePct > bestScorePct) bestScorePct = scorePct;

      timeline.push({
        submissionId: String(s.id),
        testId: String(s.test_id),
        testTitle,
        testCode,
        submittedAt: s.submitted_at,
        totalScore,
        maxMarks,
        scorePct,
        accuracy,
        timeTakenSec: Number(s.time_taken_sec) || 0
      });

      let subStats = [];
      try {
        const rawStats = s.subject_stats_json || s.subject_stats;
        subStats = typeof rawStats === 'string' ? JSON.parse(rawStats) : (Array.isArray(rawStats) ? rawStats : []);
      } catch (e) {}

      for (const b of subStats) {
        if (!b || !b.subject) continue;
        const key = String(b.subject);
        if (!subjectAccum.has(key)) {
          subjectAccum.set(key, {
            subject: key,
            attemptsCount: 0,
            totalScore: 0,
            totalMaxMarks: 0,
            totalCorrect: 0,
            totalIncorrect: 0,
            totalUnattempted: 0,
            totalAttempted: 0,
            totalQuestions: 0,
            totalTimeSec: 0
          });
        }
        const acc = subjectAccum.get(key);
        acc.attemptsCount += 1;
        acc.totalScore += Number(b.score) || 0;
        acc.totalMaxMarks += Number(b.maxMarks) || 0;
        acc.totalCorrect += Number(b.correct) || 0;
        acc.totalIncorrect += Number(b.incorrect) || 0;
        acc.totalUnattempted += Number(b.unattempted) || 0;
        acc.totalAttempted += Number(b.attempted) || ((Number(b.correct) || 0) + (Number(b.incorrect) || 0));
        acc.totalQuestions += Number(b.totalQuestions) || ((Number(b.correct) || 0) + (Number(b.incorrect) || 0) + (Number(b.unattempted) || 0));
        acc.totalTimeSec += Number(b.timeSec) || 0;
      }
    }

    const subjectAverages = Array.from(subjectAccum.values()).map(acc => ({
      subject: acc.subject,
      attemptsCount: acc.attemptsCount,
      avgScorePct: acc.totalMaxMarks > 0 ? parseFloat(((acc.totalScore / acc.totalMaxMarks) * 100).toFixed(1)) : 0,
      avgAccuracyPct: acc.totalAttempted > 0 ? parseFloat(((acc.totalCorrect / acc.totalAttempted) * 100).toFixed(1)) : 0,
      totalCorrect: acc.totalCorrect,
      totalIncorrect: acc.totalIncorrect,
      totalUnattempted: acc.totalUnattempted,
      totalQuestions: acc.totalQuestions,
      avgSecPerQuestion: acc.totalQuestions > 0 ? Math.round(acc.totalTimeSec / acc.totalQuestions) : 0
    }));

    const bookmarks = await getAllStudentBookmarks(cleanEmail);
    const errorTagCounts = {};
    for (const tag of VALID_BOOKMARK_ERROR_TAGS) errorTagCounts[tag] = 0;
    let untaggedBookmarks = 0;

    for (const b of bookmarks) {
      const t = String(b.errorTag || '').trim();
      if (t && Object.prototype.hasOwnProperty.call(errorTagCounts, t)) {
        errorTagCounts[t] += 1;
      } else {
        untaggedBookmarks += 1;
      }
    }

    return res.json({
      summary: {
        totalAttempts: timeline.length,
        avgScorePct: timeline.length > 0 ? parseFloat((scorePctTotal / timeline.length).toFixed(1)) : 0,
        avgAccuracyPct: timeline.length > 0 ? parseFloat((accTotal / timeline.length).toFixed(1)) : 0,
        bestScorePct: timeline.length > 0 ? bestScorePct : 0,
        totalBookmarks: bookmarks.length,
        untaggedBookmarks
      },
      timeline,
      subjectAverages,
      errorTagCounts
    });
  } catch (error) {
    console.error('My analytics error:', error);
    return res.status(500).json({ error: 'Failed to load student progress analytics' });
  }
});

/**
 * POST /api/tests/mistake-cbt
 * Generate a self-contained NTA-style Mistake-Reattempt Mini-CBT from bookmarked questions
 */
router.post('/mistake-cbt', authenticate, async (req, res) => {
  try {
    const cleanEmail = (req.user.email || '').trim().toLowerCase();
    const { subject = '', errorTag = '', limit = 20 } = req.body || {};
    const subFilter = String(subject || '').trim().toLowerCase();
    const tagFilter = String(errorTag || '').trim();
    const maxCount = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));

    const allBookmarks = await getAllStudentBookmarks(cleanEmail);
    const filtered = allBookmarks.filter(b => {
      if (subFilter && String(b.subject || '').trim().toLowerCase() !== subFilter) return false;
      if (tagFilter && String(b.errorTag || '').trim() !== tagFilter) return false;
      return true;
    }).slice(0, maxCount);

    if (filtered.length === 0) {
      return res.status(400).json({ error: 'No matching Mistake Notebook questions found for the selected filters.' });
    }

    const sourceHtmlCache = new Map();
    const curatedQuestions = [];

    for (let idx = 0; idx < filtered.length; idx++) {
      const bm = filtered[idx];
      const tKey = String(bm.testId || '');
      let rawHtml = '';

      if (tKey) {
        if (sourceHtmlCache.has(tKey)) {
          rawHtml = sourceHtmlCache.get(tKey);
        } else {
          let test = await query.get('SELECT * FROM tests WHERE id = ? OR test_code = ?', [tKey, tKey]).catch(() => null);
          if (!test && firebaseStore.isAvailable()) {
            test = await firebaseStore.getTest(tKey);
          }
          rawHtml = test ? await loadTestHtml(test) : '';
          sourceHtmlCache.set(tKey, rawHtml || '');
        }
      }

      const detail = rawHtml ? extractSingleQuestionDetail(rawHtml, bm.qNum) : null;
      curatedQuestions.push({
        num: idx + 1,
        origQNum: bm.qNum,
        origTestId: bm.testId,
        origTestTitle: bm.testTitle || 'CBT Paper',
        errorTag: bm.errorTag || '',
        subject: (detail && detail.subject) || bm.subject || 'General',
        section: (detail && detail.section) || '',
        type: (detail && detail.type) || bm.qType || 'MCQ',
        text: (detail && detail.text) || bm.qText || '',
        options: (detail && Array.isArray(detail.options) && detail.options.length > 0) ? detail.options : (Array.isArray(bm.options) ? bm.options : []),
        qImg: (detail && detail.qImg) || null,
        solImg: (detail && detail.solImg) || null,
        solution: (detail && detail.solution) || null,
        answer: (detail && detail.answer) || bm.officialAnswer || ''
      });
    }

    const html = buildMistakeMiniCbtHtml({
      questions: curatedQuestions,
      studentName: req.user.name || 'Candidate',
      filters: {
        subject: String(subject || '').trim(),
        errorTag: tagFilter
      }
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  } catch (error) {
    console.error('Mistake Mini-CBT generation error:', error);
    return res.status(500).json({ error: 'Failed to generate Mistake-Reattempt Mini-CBT' });
  }
});

/**
 * GET /api/tests/requests
 * Candidate's custom PDF test requests + remaining daily quota (3/day)
 */
router.get('/requests', authenticate, async (req, res) => {
  try {
    const usage = await getStudentRequestUsage(req.user.email);
    return res.json(usage);
  } catch (error) {
    return res.status(500).json({ error: 'Failed to retrieve custom test requests' });
  }
});

/**
 * POST /api/tests/requests
 * Direct base64 PDF request submission (up to ~1.5 MB PDFs)
 */
router.post('/requests', authenticate, async (req, res) => {
  try {
    const { fileName, pdfBase64, note, preferredTitle, preferredDuration } = req.body || {};
    const result = await persistCustomPdfRequest({
      user: req.user,
      fileName,
      pdfBase64,
      note,
      preferredTitle,
      preferredDuration
    });
    return res.status(201).json({
      message: 'PDF and instructions sent to Administrator!',
      ...result
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ error: error.message || 'Failed to submit PDF request' });
  }
});

/**
 * POST /api/tests/requests/chunk
 * Chunked upload step for larger PDFs (up to 20 MB cleanly across serverless limits)
 */
router.post('/requests/chunk', authenticate, async (req, res) => {
  try {
    const usage = await getStudentRequestUsage(req.user.email);
    if (usage.usedToday >= DAILY_PDF_LIMIT) {
      return res.status(429).json({ error: `Daily limit reached (${DAILY_PDF_LIMIT}/day). Try again tomorrow (12:00 AM IST).` });
    }
    const { uploadId, chunkIndex, totalChunks, data } = req.body || {};
    if (!uploadId || chunkIndex === undefined || !totalChunks || typeof data !== 'string') {
      return res.status(400).json({ error: 'Invalid PDF chunk payload' });
    }
    if (Number(totalChunks) > 25) {
      return res.status(413).json({ error: 'PDF exceeds maximum 20 MB allowed size' });
    }
    await firebaseStore.saveUploadChunk(uploadId, Number(chunkIndex), data);
    return res.json({ ok: true, chunkIndex: Number(chunkIndex), totalChunks: Number(totalChunks) });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to upload PDF chunk' });
  }
});

/**
 * POST /api/tests/requests/finalize
 * Reassemble PDF chunks and create student request
 */
router.post('/requests/finalize', authenticate, async (req, res) => {
  const { uploadId, totalChunks, fileName, note, preferredTitle, preferredDuration } = req.body || {};
  try {
    if (!uploadId || !totalChunks) {
      return res.status(400).json({ error: 'Missing PDF chunk upload parameters' });
    }
    const chunkMap = await firebaseStore.getUploadChunks(uploadId);
    if (!chunkMap) {
      return res.status(400).json({ error: 'PDF upload chunks expired. Please retry.' });
    }
    const parts = [];
    for (let i = 0; i < Number(totalChunks); i++) {
      const part = Array.isArray(chunkMap) ? chunkMap[i] : chunkMap[String(i)];
      if (typeof part !== 'string') {
        return res.status(400).json({ error: `Missing PDF chunk ${i + 1} of ${totalChunks}` });
      }
      parts.push(part);
    }
    const result = await persistCustomPdfRequest({
      user: req.user,
      fileName,
      pdfBase64: parts.join(''),
      note,
      preferredTitle,
      preferredDuration
    });
    await firebaseStore.deleteUploadChunks(uploadId);
    return res.status(201).json({
      message: 'PDF and instructions sent to Administrator!',
      ...result
    });
  } catch (error) {
    if (uploadId) {
      await firebaseStore.deleteUploadChunks(uploadId);
    }
    return res.status(error.statusCode || 500).json({ error: error.message || 'Failed to finalize PDF request' });
  }
});

/**
 * GET /api/tests
 * Returns available tests for students with attempt status, batch/private-email filter & Window Scheduling
 */
router.get('/', authenticate, async (req, res) => {
  try {
    const sqliteUserId = req.user.sqliteId || req.user.id;
    let tests = [];
    try {
      const localRows = await query.all(
        `SELECT t.id, t.test_code, t.title, t.description, t.duration_minutes, 
                t.total_questions, t.subjects, t.hide_results_student, t.allow_retake,
                t.marking_scheme, t.key_overrides, t.target_batches, t.target_emails, t.tab_switch_limit,
                t.practice_mode, t.window_start, t.window_end, t.created_at,
                s.id AS submission_id, s.total_score, s.submitted_at
         FROM tests t
         LEFT JOIN submissions s ON s.id = (
           SELECT s2.id FROM submissions s2
           WHERE s2.test_id = t.id AND s2.user_id = ?
           ORDER BY s2.submitted_at DESC, s2.id DESC LIMIT 1
         )
         WHERE t.is_active = 1
         ORDER BY t.id DESC`,
        [sqliteUserId]
      );
      tests = localRows || [];
    } catch (e) {}

    // Cloud recovery from Firebase (canonical email + test_id/test_code matching)
    if (firebaseStore.isAvailable()) {
      try {
        const fbTests = await firebaseStore.getTests();
        const fbUserSubs = await firebaseStore.getStudentSubmissions(req.user.id, req.user.email);

        if (fbTests && fbTests.length > 0) {
          for (const fbt of fbTests) {
            if (fbt.is_active === 0) continue;
            let existing = tests.find(t => String(t.id) === String(fbt.id) || t.test_code === fbt.test_code);
            const userSub = fbUserSubs.find(s =>
              String(s.test_id) === String(fbt.id) ||
              (s.test_code && fbt.test_code && String(s.test_code) === String(fbt.test_code))
            );

            if (!existing) {
              tests.push({
                id: fbt.id,
                test_code: fbt.test_code,
                title: fbt.title,
                description: fbt.description || '',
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
                created_at: fbt.created_at || new Date().toISOString(),
                submission_id: userSub ? userSub.id : null,
                total_score: userSub ? userSub.total_score : null,
                submitted_at: userSub ? userSub.submitted_at : null
              });
            } else {
              if (fbt.window_start !== undefined) existing.window_start = fbt.window_start;
              if (fbt.window_end !== undefined) existing.window_end = fbt.window_end;
              if (fbt.allow_retake !== undefined) existing.allow_retake = fbt.allow_retake === 0 ? 0 : 1;
              if (fbt.marking_scheme !== undefined) existing.marking_scheme = fbt.marking_scheme;
              if (fbt.key_overrides !== undefined) existing.key_overrides = fbt.key_overrides;
              if (fbt.target_batches !== undefined) existing.target_batches = fbt.target_batches;
              if (fbt.target_emails !== undefined) existing.target_emails = fbt.target_emails;
              if (fbt.tab_switch_limit !== undefined) existing.tab_switch_limit = fbt.tab_switch_limit;
              if (fbt.practice_mode !== undefined) existing.practice_mode = Number(fbt.practice_mode) === 1 ? 1 : 0;
              if (fbt.duration_minutes) existing.duration_minutes = fbt.duration_minutes;
              if (fbt.title) existing.title = fbt.title;
              if (userSub && (!existing.submission_id || new Date(userSub.submitted_at || 0) >= new Date(existing.submitted_at || 0))) {
                existing.submission_id = userSub.id;
                existing.total_score = userSub.total_score;
                existing.submitted_at = userSub.submitted_at;
              }
            }
          }
        }
      } catch (fbErr) {
        console.error('Firebase test sync error:', fbErr.message);
      }
    }

    // Batch / Private-Student Email visibility filter
    const visibleTests = req.user.role === 'ADMIN'
      ? tests
      : tests.filter(t => isCandidateAllowedForTest(req.user, t));

    const clientTz = req.headers['x-timezone-offset'] || req.query.tz;
    const now = new Date();

    const formatted = visibleTests.map(t => {
      let subjectsList = [];
      try {
        subjectsList = typeof t.subjects === 'string' ? JSON.parse(t.subjects) : t.subjects;
      } catch (e) {
        subjectsList = [t.subjects];
      }

      const startDate = parseWindowDate(t.window_start, clientTz);
      const endDate = parseWindowDate(t.window_end, clientTz);

      let windowStatus = 'ACTIVE';
      if (startDate && startDate > now) {
        windowStatus = 'UPCOMING';
      } else if (endDate && endDate < now) {
        windowStatus = 'EXPIRED';
      }

      const targetBatches = parseTargetBatches(t.target_batches);
      const targetEmails = parseTargetEmails(t.target_emails);
      const scheme = resolveMarkingScheme(t.marking_scheme);

      return {
        id: t.id,
        testCode: t.test_code,
        title: t.title,
        description: t.description,
        durationMinutes: t.duration_minutes,
        totalQuestions: t.total_questions,
        subjects: subjectsList || [],
        hideResultsStudent: false,
        allowRetake: t.allow_retake !== 0,
        markingScheme: scheme,
        targetBatches,
        isPrivateForCandidate: targetEmails.length > 0,
        tabSwitchLimit: Number(t.tab_switch_limit) || 0,
        practiceMode: Number(t.practice_mode) === 1,
        createdAt: t.created_at,
        windowStart: t.window_start || null,
        windowEnd: t.window_end || null,
        windowStatus,
        hasSubmitted: !!t.submission_id,
        submissionId: t.submission_id,
        userScore: t.total_score !== null && t.total_score !== undefined ? t.total_score : null,
        submittedAt: t.submitted_at
      };
    });

    return res.json({ tests: formatted });
  } catch (error) {
    console.error('Fetch tests error:', error);
    return res.status(500).json({ error: 'Failed to retrieve tests' });
  }
});

/**
 * POST /api/tests/:id/launch-ticket
 * Issues a short-lived (120s) launch ticket so 7-day JWTs never leak into browser URLs
 */
router.post('/:id/launch-ticket', authenticate, async (req, res) => {
  try {
    const ticket = jwt.sign(
      {
        type: 'exam_ticket',
        testId: String(req.params.id),
        sessionToken: req.session.token,
        userId: req.user.id,
        email: req.user.email
      },
      JWT_SECRET,
      { expiresIn: '120s' }
    );
    return res.json({ ticket });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to generate launch ticket' });
  }
});

/**
 * POST /api/tests/:id/draft
 * Save mid-exam progress & timer checkpoint (crash/reload recovery)
 */
router.post('/:id/draft', authenticate, async (req, res) => {
  try {
    const testId = String(req.params.id);
    const cleanEmail = (req.user.email || '').toLowerCase();
    const {
      answersJson = {},
      currentIdx = 0,
      remainingSec = 0,
      violations = {}
    } = req.body || {};

    const draftKey = `${cleanEmail}_${testId}`;
    const updatedAt = new Date().toISOString();
    const answersStr = typeof answersJson === 'string' ? answersJson : JSON.stringify(answersJson || {});
    const violStr = typeof violations === 'string' ? violations : JSON.stringify(violations || {});

    await query.run(
      `INSERT OR REPLACE INTO exam_drafts
       (draft_key, user_email, test_id, answers_json, current_idx, remaining_sec, violations_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [draftKey, cleanEmail, testId, answersStr, Number(currentIdx) || 0, Math.max(0, Number(remainingSec) || 0), violStr, updatedAt]
    ).catch(() => {});

    if (firebaseStore.isAvailable() && cleanEmail) {
      await firebaseStore.saveDraft(cleanEmail, testId, {
        answersJson: answersStr,
        currentIdx: Number(currentIdx) || 0,
        remainingSec: Math.max(0, Number(remainingSec) || 0),
        violations: typeof violations === 'string' ? JSON.parse(violations || '{}') : (violations || {}),
        updatedAt
      }).catch(() => {});
    }

    return res.json({ ok: true, updatedAt });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to save draft' });
  }
});

router.delete('/:id/draft', authenticate, async (req, res) => {
  try {
    const testId = String(req.params.id);
    const cleanEmail = (req.user.email || '').toLowerCase();
    await query.run(`DELETE FROM exam_drafts WHERE draft_key = ?`, [`${cleanEmail}_${testId}`]).catch(() => {});
    if (firebaseStore.isAvailable() && cleanEmail) {
      await firebaseStore.deleteDraft(cleanEmail, testId).catch(() => {});
    }
    return res.json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to clear draft' });
  }
});

/**
 * GET /api/tests/:id/question/:qNum
 * Fetch full single question (with diagram & options) for Mistake Notebook review
 * Requires prior submission for that paper or Admin role.
 */
router.get('/:id/question/:qNum', authenticate, async (req, res) => {
  try {
    const testId = req.params.id;
    const qNum = req.params.qNum;
    const cleanEmail = (req.user.email || '').toLowerCase();
    const sqliteUserId = req.user.sqliteId || req.user.id;

    let test = await query.get('SELECT * FROM tests WHERE id = ? OR test_code = ?', [testId, testId]).catch(() => null);
    if (!test && firebaseStore.isAvailable()) {
      test = await firebaseStore.getTest(testId);
    }
    if (!test) return res.status(404).json({ error: 'Test not found' });

    if (req.user.role !== 'ADMIN') {
      let hasSub = await query.get(
        `SELECT s.id FROM submissions s LEFT JOIN users u ON u.id = s.user_id
         WHERE s.test_id = ? AND (LOWER(u.email) = ? OR s.user_id = ?) LIMIT 1`,
        [test.id, cleanEmail, sqliteUserId]
      ).catch(() => null);
      if (!hasSub && firebaseStore.isAvailable()) {
        const subs = await firebaseStore.getStudentSubmissions(req.user.id, req.user.email);
        hasSub = subs.find(s =>
          String(s.test_id) === String(test.id) ||
          (test.test_code && s.test_code && String(s.test_code) === String(test.test_code))
        );
      }
      if (!hasSub) {
        return res.status(403).json({ error: 'Question details unlock after test submission' });
      }
    }

    const html = await loadTestHtml(test);
    const detail = html ? extractSingleQuestionDetail(html, qNum) : null;
    if (!detail) return res.status(404).json({ error: 'Question not found in paper' });

    const overrides = normalizeKeyOverrides(test.key_overrides);
    const ov = overrides[String(qNum)];
    if (ov && ov.action === 'bonus') detail.answer = 'BONUS';
    else if (ov && ov.action === 'override' && ov.answer) detail.answer = ov.answer;

    return res.json({ question: detail });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to retrieve question details' });
  }
});

/**
 * GET /api/tests/:id/run
 * Serves the CBT HTML file with security, proctoring, recovery & batch/window enforcement
 */
router.get('/:id/run', authenticate, async (req, res) => {
  try {
    const testId = req.params.id;
    let test = await query.get('SELECT * FROM tests WHERE (id = ? OR test_code = ?) AND is_active = 1', [testId, testId]).catch(() => null);

    if (firebaseStore.isAvailable()) {
      const fbTest = await firebaseStore.getTest((test && test.id) || testId);
      if (!test) {
        test = fbTest;
      } else if (fbTest) {
        if (fbTest.practice_mode !== undefined) test.practice_mode = Number(fbTest.practice_mode) === 1 ? 1 : 0;
        if (fbTest.is_active !== undefined) test.is_active = fbTest.is_active === 0 ? 0 : 1;
        if (fbTest.allow_retake !== undefined) test.allow_retake = fbTest.allow_retake === 0 ? 0 : 1;
        if (fbTest.window_start !== undefined) test.window_start = fbTest.window_start;
        if (fbTest.window_end !== undefined) test.window_end = fbTest.window_end;
        if (fbTest.marking_scheme !== undefined) test.marking_scheme = fbTest.marking_scheme;
        if (fbTest.key_overrides !== undefined) test.key_overrides = fbTest.key_overrides;
        if (fbTest.target_batches !== undefined) test.target_batches = fbTest.target_batches;
        if (fbTest.target_emails !== undefined) test.target_emails = fbTest.target_emails;
        if (fbTest.tab_switch_limit !== undefined) test.tab_switch_limit = fbTest.tab_switch_limit;
      }
    }

    if (!test || (test.is_active === 0 && req.user.role !== 'ADMIN')) {
      return res.status(404).send('<h3>Test not found or currently paused.</h3>');
    }

    if (!isCandidateAllowedForTest(req.user, test)) {
      return res.status(403).send(renderWindowNotice('UPCOMING', `${test.title} (Restricted / Assigned Paper)`, new Date().toISOString()));
    }

    const isRetake = req.query.retake === '1' || req.query.retake === 'true';
    let pastSubmission = null;
    const sqliteUserId = req.user.sqliteId || req.user.id;
    const cleanEmail = (req.user.email || '').toLowerCase();

    if (!isRetake) {
      pastSubmission = await query.get(
        `SELECT s.answers_json, s.total_score, s.submitted_at
         FROM submissions s
         JOIN users u ON u.id = s.user_id
         WHERE s.test_id = ? AND (LOWER(u.email) = ? OR s.user_id = ?)
         ORDER BY s.submitted_at DESC, s.id DESC LIMIT 1`,
        [test.id, cleanEmail, sqliteUserId]
      ).catch(() => null);

      if (!pastSubmission && firebaseStore.isAvailable()) {
        const subs = await firebaseStore.getStudentSubmissions(req.user.id, req.user.email);
        const match = subs.find(s =>
          String(s.test_id) === String(test.id) ||
          (test.test_code && s.test_code && String(s.test_code) === String(test.test_code))
        );
        if (match) {
          pastSubmission = {
            answers_json: typeof match.answers_json === 'string' ? match.answers_json : JSON.stringify(match.answers_json || {}),
            total_score: match.total_score,
            submitted_at: match.submitted_at
          };
        }
      }
    }

    // Window Scheduling & Retake Lock Enforcement
    const clientTz = req.query.tz || req.headers['x-timezone-offset'];
    const now = new Date();
    const startDate = parseWindowDate(test.window_start, clientTz);
    const endDate = parseWindowDate(test.window_end, clientTz);

    if (startDate && startDate > now && req.user.role !== 'ADMIN') {
      return res.status(403).send(renderWindowNotice('UPCOMING', test.title, test.window_start));
    }
    if (endDate && endDate < now && (isRetake || !pastSubmission) && req.user.role !== 'ADMIN') {
      return res.status(403).send(renderWindowNotice('EXPIRED', test.title, test.window_end));
    }
    if (isRetake && Number(test.allow_retake) === 0 && req.user.role !== 'ADMIN') {
      return res.status(403).send(renderWindowNotice('EXPIRED', `${test.title} (Single Attempt Only — Retakes Locked)`, new Date().toISOString()));
    }

    let html = await loadTestHtml(test);
    if (!html) {
      return res.status(404).send('<h3>Test file not found on server storage.</h3>');
    }

    const markingScheme = resolveMarkingScheme(test.marking_scheme);
    const keyOverrides = normalizeKeyOverrides(test.key_overrides);

    // Strip official answers & solutions from HTML in strict mode (skip if practice_mode === 1 or on Rewatch!)
    const isPracticeMode = Number(test.practice_mode) === 1;
    let serverGraded = false;
    let savedDraft = null;
    if (!pastSubmission) {
      const extractedKeys = extractAnswerKeyMap(html);
      if (Object.keys(extractedKeys).length > 0) {
        if (firebaseStore.isAvailable()) {
          firebaseStore.saveTestAnswers(String(test.id), extractedKeys).catch(() => {});
        }
        if (!isPracticeMode) {
          html = stripAnswersFromHtml(html);
          serverGraded = true;
        }
      }

      // Load active mid-exam crash/reload recovery draft if one exists
      const localDraft = await query.get(
        `SELECT * FROM exam_drafts WHERE draft_key = ? OR draft_key = ?`,
        [`${cleanEmail}_${test.id}`, `${cleanEmail}_${testId}`]
      ).catch(() => null);
      let fbDraft = null;
      if (firebaseStore.isAvailable() && cleanEmail) {
        fbDraft = await firebaseStore.getDraft(cleanEmail, test.id);
      }
      const picked = localDraft || fbDraft;
      if (picked && Number(picked.remaining_sec ?? picked.remainingSec ?? 0) > 0) {
        let parsedAns = {};
        let parsedViol = {};
        try {
          const rawAns = picked.answers_json || picked.answersJson || '{}';
          parsedAns = typeof rawAns === 'string' ? JSON.parse(rawAns) : rawAns;
          const rawViol = picked.violations_json || picked.violations || '{}';
          parsedViol = typeof rawViol === 'string' ? JSON.parse(rawViol) : rawViol;
        } catch (e) {}
        savedDraft = {
          answers: parsedAns,
          currentIdx: Number(picked.current_idx ?? picked.currentIdx ?? 0) || 0,
          remainingSec: Number(picked.remaining_sec ?? picked.remainingSec ?? 0),
          violations: parsedViol,
          updatedAt: picked.updated_at || picked.updatedAt || null
        };
      }
    } else {
      // On Rewatch, compute authoritative server summary (so Custom Marking Scheme & Key Overrides reflect cleanly)
      const { answerKeyMap } = await loadTestGradingContext(test, test.id);
      const rewatchGraded = gradeSubmission(pastSubmission.answers_json, answerKeyMap, markingScheme, keyOverrides);
      if (rewatchGraded) {
        pastSubmission.serverSummary = {
          totalScore: rewatchGraded.totalScore,
          maxMarks: rewatchGraded.maxMarks,
          correctCount: rewatchGraded.correctCount,
          incorrectCount: rewatchGraded.incorrectCount,
          unattemptedCount: rewatchGraded.unattemptedCount,
          accuracy: rewatchGraded.accuracy,
          subjectStats: rewatchGraded.subjectStats,
          answerKey: rewatchGraded.answerKey,
          solImgMap: rewatchGraded.solImgMap || {},
          solutionMap: rewatchGraded.solutionMap || {}
        };
      }
    }

    const showCheatProofPopup = await getBooleanSetting('post_submit_proof_popup', false);

    const bridgeCode = createBridgeScript(
      test.id,
      req.session.token,
      req.user.name,
      pastSubmission,
      {
        serverGraded,
        practiceMode: isPracticeMode,
        showCheatProofPopup,
        rollNo: `NTA-${String(req.user.id).slice(-6)}`,
        testCode: test.test_code,
        durationMinutes: test.duration_minutes,
        allowRetake: Number(test.allow_retake) !== 0,
        tabSwitchLimit: Number(test.tab_switch_limit) || 0,
        markingScheme,
        savedDraft,
        userEmail: cleanEmail
      }
    );

    if (html.includes('</body>')) {
      html = html.replace('</body>', `${bridgeCode}\n</body>`);
    } else {
      html += `\n${bridgeCode}`;
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  } catch (error) {
    console.error('Run test error:', error);
    return res.status(500).send('<h3>Error loading exam environment.</h3>');
  }
});

/**
 * POST /api/tests/:id/submit
 * Records student submission, server grades with marking scheme & overrides, clears active draft
 */
router.post('/:id/submit', authenticate, async (req, res) => {
  try {
    const testId = req.params.id;
    let {
      totalScore = 0,
      correctCount = 0,
      incorrectCount = 0,
      unattemptedCount = 0,
      timeTakenSec = 0,
      answersJson = {},
      proctoringPhotos = [],
      violations = {}
    } = req.body;

    let test = await query.get('SELECT * FROM tests WHERE id = ? OR test_code = ?', [testId, testId]).catch(() => null);
    if (!test && firebaseStore.isAvailable()) {
      test = await firebaseStore.getTest(testId);
    }

    const { answerKeyMap, markingScheme, keyOverrides } = await loadTestGradingContext(test, testId);

    let gradedAnswerKey = null;
    let gradedSolImgMap = {};
    let gradedSolutionMap = {};
    let subjectStats = [];
    let questionResults = [];
    const serverGraded = gradeSubmission(answersJson, answerKeyMap, markingScheme, keyOverrides);
    let maxMarks = ((test?.total_questions) || 75) * 4;
    let accuracy = 0;

    if (serverGraded) {
      totalScore = serverGraded.totalScore;
      correctCount = serverGraded.correctCount;
      incorrectCount = serverGraded.incorrectCount;
      unattemptedCount = serverGraded.unattemptedCount;
      maxMarks = serverGraded.maxMarks;
      accuracy = serverGraded.accuracy;
      gradedAnswerKey = serverGraded.answerKey;
      gradedSolImgMap = serverGraded.solImgMap || {};
      gradedSolutionMap = serverGraded.solutionMap || {};
      subjectStats = serverGraded.subjectStats || [];
      questionResults = serverGraded.questionResults || [];
    } else {
      const totalAttempted = correctCount + incorrectCount;
      accuracy = totalAttempted > 0 ? parseFloat(((correctCount / totalAttempted) * 100).toFixed(1)) : 0;
    }

    const deviceInfo = JSON.stringify({
      os: req.session.deviceOs || 'Unknown OS',
      browser: req.session.deviceBrowser || 'Unknown Browser',
      ip: req.session.ipAddress || '127.0.0.1'
    });

    const proctoringJson = typeof proctoringPhotos === 'string' ? proctoringPhotos : JSON.stringify(proctoringPhotos || []);
    const violationsJson = typeof violations === 'string' ? violations : JSON.stringify(violations || {});
    const subjectStatsJson = JSON.stringify(subjectStats);
    const sqliteUserId = req.user.sqliteId || req.user.id;
    const cleanEmail = (req.user.email || '').toLowerCase();

    let maxLocalSubId = 0;
    try {
      const maxRow = await query.get('SELECT MAX(id) AS maxId FROM submissions');
      if (maxRow && maxRow.maxId) maxLocalSubId = Number(maxRow.maxId) || 0;
    } catch (e) {}
    const submissionId = Math.max(maxLocalSubId + 1, Date.now());

    try {
      await query.run(
        `INSERT OR REPLACE INTO submissions 
         (id, user_id, test_id, session_id, total_score, max_marks, correct_count, incorrect_count, 
          unattempted_count, accuracy_percent, time_taken_sec, answers_json, proctoring_photos, violations_json, subject_stats_json, device_info)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          submissionId,
          sqliteUserId,
          test?.id || testId,
          req.session.id,
          totalScore,
          maxMarks,
          correctCount,
          incorrectCount,
          unattemptedCount,
          accuracy,
          timeTakenSec,
          typeof answersJson === 'string' ? answersJson : JSON.stringify(answersJson),
          proctoringJson,
          violationsJson,
          subjectStatsJson,
          deviceInfo
        ]
      );
    } catch (e) {
      console.error('SQLite submission insert error (falling back to Firebase):', e.message);
    }

    if (firebaseStore.isAvailable()) {
      await firebaseStore.saveSubmission({
        id: submissionId,
        user_id: req.user.id,
        user_email: req.user.email,
        user_name: req.user.name,
        test_id: test?.id || testId,
        test_code: test?.test_code || 'CBT',
        test_title: test?.title || 'CBT Paper',
        total_score: totalScore,
        max_marks: maxMarks,
        correct_count: correctCount,
        incorrect_count: incorrectCount,
        unattempted_count: unattemptedCount,
        accuracy_percent: accuracy,
        time_taken_sec: timeTakenSec,
        answers_json: typeof answersJson === 'string' ? answersJson : JSON.stringify(answersJson),
        proctoring_photos: proctoringPhotos || [],
        violations: violations || {},
        subject_stats: subjectStats,
        device_info: deviceInfo,
        submitted_at: new Date().toISOString()
      }).catch(err => console.error('[Firebase] saveSubmission error:', err.message));
    }

    // Clear active crash-recovery draft once submitted
    await query.run(`DELETE FROM exam_drafts WHERE draft_key IN (?, ?)`, [`${cleanEmail}_${test?.id || testId}`, `${cleanEmail}_${testId}`]).catch(() => {});
    if (firebaseStore.isAvailable() && cleanEmail) {
      firebaseStore.deleteDraft(cleanEmail, test?.id || testId).catch(() => {});
    }

    const showCheatProofPopup = await getBooleanSetting('post_submit_proof_popup', false);

    return res.json({
      message: 'Submission successfully recorded and verified',
      submissionId,
      score: totalScore,
      correctCount,
      incorrectCount,
      unattemptedCount,
      maxMarks,
      accuracy,
      showCheatProofPopup,
      answerKey: gradedAnswerKey,
      solImgMap: gradedSolImgMap,
      solutionMap: gradedSolutionMap,
      subjectStats,
      markingScheme,
      serverSummary: {
        totalScore,
        correctCount,
        incorrectCount,
        unattemptedCount,
        maxMarks,
        accuracy,
        showCheatProofPopup,
        solImgMap: gradedSolImgMap,
        solutionMap: gradedSolutionMap,
        subjectStats,
        questionResults
      }
    });
  } catch (error) {
    console.error('Submit test error:', error);
    return res.status(500).json({ error: 'Failed to record test submission' });
  }
});

/**
 * GET /api/tests/:id/my-result
 * Retrieves candidate's own submission details
 */
router.get('/:id/my-result', authenticate, async (req, res) => {
  try {
    const testId = req.params.id;
    const sqliteUserId = req.user.sqliteId || req.user.id;
    let submission = await query.get(
      `SELECT * FROM submissions WHERE test_id = ? AND user_id = ? ORDER BY submitted_at DESC, id DESC LIMIT 1`,
      [testId, sqliteUserId]
    ).catch(() => null);

    if (!submission && firebaseStore.isAvailable()) {
      const subs = await firebaseStore.getStudentSubmissions(req.user.id, req.user.email);
      submission = subs.find(s => String(s.test_id) === String(testId));
    }

    if (!submission) {
      return res.status(404).json({ error: 'No submission found for this test' });
    }

    let answers = {};
    try {
      answers = typeof submission.answers_json === 'string' ? JSON.parse(submission.answers_json) : (submission.answers_json || {});
    } catch (e) {}

    return res.json({
      submission: {
        id: submission.id,
        totalScore: submission.total_score,
        maxMarks: submission.max_marks || 300,
        correct: submission.correct_count || 0,
        incorrect: submission.incorrect_count || 0,
        unattempted: submission.unattempted_count || 0,
        accuracy: submission.accuracy_percent || 0,
        timeTakenSec: submission.time_taken_sec || 0,
        submittedAt: submission.submitted_at,
        answers
      }
    });
  } catch (error) {
    return res.status(500).json({ error: 'Error loading test results' });
  }
});

module.exports = router;
