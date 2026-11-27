const fs = require('fs');
const path = require('path');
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

function isBatchAllowed(userBatch, targetBatchesRaw) {
  const allowed = parseTargetBatches(targetBatchesRaw);
  if (allowed.length === 0) return true;
  const u = String(userBatch || '').trim().toLowerCase();
  if (!u) return false;
  return allowed.some(b => b.toLowerCase() === u);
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

module.exports = {
  uploadDir,
  parseTargetBatches,
  isBatchAllowed,
  loadTestHtml,
  loadTestGradingContext
};
