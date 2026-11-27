const fs = require('fs');
const path = require('path');
const { query } = require('../db');
const firebaseStore = require('../firebase');
const {
  extractAnswerKeyMap,
  resolveMarkingScheme,
  normalizeKeyOverrides
} = require('./answerKeyEngine');

const isVercel = !!process.env.VERCEL;
const envUploadDir = process.env.UPLOAD_DIR;
const uploadDir = isVercel
  ? (envUploadDir && envUploadDir.startsWith('/tmp') ? envUploadDir : '/tmp/uploads')
  : (envUploadDir || path.join(__dirname, '..', 'uploads'));

if (!fs.existsSync(uploadDir)) {
  try { fs.mkdirSync(uploadDir, { recursive: true }); } catch (e) {}
}

/**
 * Normalize target batches list from array, JSON string, or CSV string.
 * Empty array means paper is open to all students.
 */
function parseTargetBatches(raw) {
  if (!raw) return [];
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try { list = JSON.parse(trimmed); } catch (e) { list = trimmed.split(','); }
    } else {
      list = trimmed.split(',');
    }
  }
  const clean = [];
  const seen = new Set();
  for (const item of list) {
    const val = String(item || '').trim();
    if (!val || val.toUpperCase() === 'ALL') continue;
    const key = val.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      clean.push(val);
    }
  }
  return clean;
}

function parseTargetEmails(raw) {
  if (!raw) return [];
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try { list = JSON.parse(trimmed); } catch (e) { list = trimmed.split(/[,;\s]+/); }
    } else {
      list = trimmed.split(/[,;\s]+/);
    }
  }
  const clean = [];
  const seen = new Set();
  for (const item of list) {
    const val = String(item || '').trim().toLowerCase();
    if (!val || !val.includes('@')) continue;
    if (!seen.has(val)) {
      seen.add(val);
      clean.push(val);
    }
  }
  return clean;
}

function isBatchAllowed(userBatch, targetBatchesRaw) {
  const allowed = parseTargetBatches(targetBatchesRaw);
  if (allowed.length === 0) return true;
  const u = String(userBatch || '').trim().toLowerCase();
  if (!u) return false;
  return allowed.some(b => b.toLowerCase() === u);
}

/**
 * Unified candidate visibility check:
 * - If test has specific target_emails, ONLY those emails can access (private/on-demand PDF tests).
 * - Otherwise fallback to target_batches restriction.
 */
function isCandidateAllowedForTest(user, test) {
  if (user && user.role === 'ADMIN') return true;
  const allowedEmails = parseTargetEmails(test && test.target_emails);
  if (allowedEmails.length > 0) {
    const uEmail = String((user && user.email) || '').trim().toLowerCase();
    return Boolean(uEmail && allowedEmails.includes(uEmail));
  }
  return isBatchAllowed(user && user.batch, test && test.target_batches);
}

/**
 * Load raw CBT HTML from local upload cache, embedded metadata, Firebase RTDB, or sample fallback.
 */
async function loadTestHtml(test) {
  if (!test) return '';
  const fileName = test.file_name || `test_${test.id}.html`;
  const filePath = path.join(uploadDir, fileName);

  if (fs.existsSync(filePath)) {
    return fs.readFileSync(filePath, 'utf8');
  }
  if (test.html_content) {
    try { fs.writeFileSync(filePath, test.html_content, 'utf8'); } catch (e) {}
    return test.html_content;
  }
  if (firebaseStore.isAvailable()) {
    const cloudHtml = await firebaseStore.getTestHtml(test.id || test.test_code);
    if (cloudHtml) {
      try { fs.writeFileSync(filePath, cloudHtml, 'utf8'); } catch (e) {}
      return cloudHtml;
    }
  }
  if (test.test_code === 'JEE2026S1') {
    const bundled = path.join(__dirname, '..', 'uploads', 'sample_jee_main_2026.html');
    if (fs.existsSync(bundled)) return fs.readFileSync(bundled, 'utf8');
  }
  return '';
}

/**
 * Load authoritative answerKeyMap + markingScheme + keyOverrides for grading or re-grading.
 */
async function loadTestGradingContext(test, fallbackTestId = null) {
  const keyId = (test && test.id) || fallbackTestId;
  let answerKeyMap = null;
  if (firebaseStore.isAvailable() && keyId) {
    answerKeyMap = await firebaseStore.getTestAnswers(keyId);
  }
  if (!answerKeyMap || Object.keys(answerKeyMap).length === 0) {
    const rawHtml = await loadTestHtml(test);
    if (rawHtml) {
      answerKeyMap = extractAnswerKeyMap(rawHtml);
      if (firebaseStore.isAvailable() && keyId && Object.keys(answerKeyMap).length > 0) {
        firebaseStore.saveTestAnswers(String(keyId), answerKeyMap).catch(() => {});
      }
    }
  }
  return {
    answerKeyMap: answerKeyMap || {},
    markingScheme: resolveMarkingScheme(test && test.marking_scheme),
    keyOverrides: normalizeKeyOverrides(test && test.key_overrides)
  };
}

function getIstDayKey(dateInput = Date.now()) {
  const ts = typeof dateInput === 'number' ? dateInput : new Date(dateInput).getTime();
  return new Date(ts + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

const pdfDir = path.join(uploadDir, 'request_pdfs');

function saveLocalRequestPdf(requestId, base64Str) {
  try {
    if (!fs.existsSync(pdfDir)) fs.mkdirSync(pdfDir, { recursive: true });
    const buf = Buffer.from(base64Str, 'base64');
    fs.writeFileSync(path.join(pdfDir, `${String(requestId).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`), buf);
  } catch (e) {}
}

function loadLocalRequestPdf(requestId) {
  try {
    const fp = path.join(pdfDir, `${String(requestId).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
    if (fs.existsSync(fp)) return fs.readFileSync(fp);
  } catch (e) {}
  return null;
}

function deleteLocalRequestPdf(requestId) {
  try {
    const fp = path.join(pdfDir, `${String(requestId).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  } catch (e) {}
}

async function getBooleanSetting(key, defaultVal = false) {
  const cleanKey = String(key || '').trim();
  if (!cleanKey) return defaultVal;
  if (firebaseStore.isAvailable()) {
    const fbVal = await firebaseStore.getSystemSetting(cleanKey);
    if (fbVal !== undefined && fbVal !== null) {
      if (typeof fbVal === 'boolean') return fbVal;
      if (typeof fbVal === 'object' && fbVal.value !== undefined) {
        return fbVal.value === true || fbVal.value === 1 || fbVal.value === '1' || fbVal.value === 'true';
      }
      return fbVal === 1 || fbVal === '1' || fbVal === 'true';
    }
  }
  const row = await query.get(`SELECT value FROM system_config WHERE key = ?`, [cleanKey]).catch(() => null);
  if (row && row.value !== undefined && row.value !== null) {
    return row.value === '1' || row.value === 'true' || row.value === 1;
  }
  return defaultVal;
}

async function setBooleanSetting(key, enabled) {
  const cleanKey = String(key || '').trim();
  const flag = Boolean(enabled);
  if (!cleanKey) return flag;
  await query.run(
    `INSERT OR REPLACE INTO system_config (key, value) VALUES (?, ?)`,
    [cleanKey, flag ? '1' : '0']
  ).catch(() => {});
  if (firebaseStore.isAvailable()) {
    await firebaseStore.setSystemSetting(cleanKey, flag).catch(() => {});
  }
  return flag;
}

module.exports = {
  uploadDir,
  parseTargetBatches,
  parseTargetEmails,
  isBatchAllowed,
  isCandidateAllowedForTest,
  loadTestHtml,
  loadTestGradingContext,
  getIstDayKey,
  saveLocalRequestPdf,
  loadLocalRequestPdf,
  deleteLocalRequestPdf,
  getBooleanSetting,
  setBooleanSetting
};
