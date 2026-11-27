/**
 * Server-Side Answer Key Extractor, Mid-Exam Key Stripper & Official Grading Engine
 * Prevents leaking official answers in HTML source during active exams while
 * supporting full client analysis immediately upon submission and rewatch.
 */

function findQuestionsArrayBounds(htmlContent) {
  if (!htmlContent || typeof htmlContent !== 'string') return null;
  const startSearch = htmlContent.search(/(?:const|var|let)\s+(?:QUESTIONS|questions|Questions)\s*=\s*\[/);
  if (startSearch === -1) return null;

  const openIdx = htmlContent.indexOf('[', startSearch);
  if (openIdx === -1) return null;

  let depth = 0;
  let inStr = null;
  let escaped = false;
  for (let i = openIdx; i < htmlContent.length; i++) {
    const ch = htmlContent[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inStr) {
      if (ch === '\\') escaped = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inStr = ch;
    } else if (ch === '[') {
      depth++;
    } else if (ch === ']') {
      depth--;
      if (depth === 0) {
        return { openIdx, closeIdx: i };
      }
    }
  }
  return null;
}

/**
 * Extract map of { [questionNum]: { answer, type } } from CBT HTML.
 */
function extractAnswerKeyMap(htmlContent) {
  const bounds = findQuestionsArrayBounds(htmlContent);
  if (!bounds) return {};

  const slice = htmlContent.slice(bounds.openIdx, bounds.closeIdx + 1);
  const keyMap = {};

  // Try strict JSON.parse first (fast & exact for compiled papers)
  try {
    const parsed = JSON.parse(slice);
    if (Array.isArray(parsed)) {
      for (const q of parsed) {
        if (q && q.num !== undefined && q.answer !== undefined) {
          keyMap[String(q.num)] = {
            answer: String(q.answer).trim(),
            type: String(q.type || 'MCQ').trim()
          };
        }
      }
      if (Object.keys(keyMap).length > 0) return keyMap;
    }
  } catch (e) {}

  // Object-brace fallback for JS literal arrays containing trailing commas/single quotes
  let objDepth = 0;
  let objStart = -1;
  let inStr = null;
  let escaped = false;
  for (let i = 0; i < slice.length; i++) {
    const ch = slice[i];
    if (escaped) { escaped = false; continue; }
    if (inStr) {
      if (ch === '\\') escaped = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inStr = ch;
    } else if (ch === '{') {
      if (objDepth === 0) objStart = i;
      objDepth++;
    } else if (ch === '}') {
      objDepth--;
      if (objDepth === 0 && objStart !== -1) {
        const objStr = slice.slice(objStart, i + 1);
        const numMatch = objStr.match(/["']?num["']?\s*:\s*(\d+)/);
        const ansMatch = objStr.match(/["']?answer["']?\s*:\s*(?:"([^"]*)"|'([^']*)'|(-?\d+(?:\.\d+)?))/);
        const typeMatch = objStr.match(/["']?type["']?\s*:\s*["']([^"']+)["']/);
        if (numMatch && ansMatch) {
          const ansVal = ansMatch[1] ?? ansMatch[2] ?? ansMatch[3] ?? '';
          keyMap[String(numMatch[1])] = {
            answer: String(ansVal).trim(),
            type: typeMatch ? typeMatch[1].trim() : 'MCQ'
          };
        }
        objStart = -1;
      }
    }
  }

  return keyMap;
}

/**
 * Strip official answers inside QUESTIONS array before serving HTML to active test-takers.
 */
function stripAnswersFromHtml(htmlContent) {
  const bounds = findQuestionsArrayBounds(htmlContent);
  if (!bounds) return htmlContent;

  const slice = htmlContent.slice(bounds.openIdx, bounds.closeIdx + 1);

  // Replace `"answer": "..."` / `answer: '...'` outside image/text strings reliably via JSON or regex
  try {
    const parsed = JSON.parse(slice);
    if (Array.isArray(parsed)) {
      const stripped = parsed.map(q => {
        if (!q || typeof q !== 'object') return q;
        const copy = { ...q };
        if ('answer' in copy) copy.answer = '';
        return copy;
      });
      return htmlContent.slice(0, bounds.openIdx) + JSON.stringify(stripped) + htmlContent.slice(bounds.closeIdx + 1);
    }
  } catch (e) {}

  const masked = slice.replace(/(["']?answer["']?\s*:\s*)(?:"[^"]*"|'[^']*'|-?\d+(?:\.\d+)?)/g, '$1""');
  return htmlContent.slice(0, bounds.openIdx) + masked + htmlContent.slice(bounds.closeIdx + 1);
}

/**
 * Normalize single-choice option labels ('A'..'D' <-> '1'..'4') and compare numerical tolerances.
 */
function isResponseMatch(userResp, officialAns, qType = 'MCQ') {
  if (userResp === null || userResp === undefined || officialAns === null || officialAns === undefined) return false;
  const u = String(userResp).trim();
  const a = String(officialAns).trim();
  if (!u || !a) return false;

  if (u.toUpperCase() === a.toUpperCase()) return true;

  // Map A/B/C/D <-> 1/2/3/4 for MCQs
  const labelMap = { A: '1', B: '2', C: '3', D: '4', '1': 'A', '2': 'B', '3': 'C', '4': 'D' };
  if (String(qType).toUpperCase() === 'MCQ') {
    if (labelMap[u.toUpperCase()] === a.toUpperCase()) return true;
  }

  // Numeric equivalence (e.g. "8" === "08.00")
  const uNum = Number(u);
  const aNum = Number(a);
  if (!Number.isNaN(uNum) && !Number.isNaN(aNum)) {
    return Math.abs(uNum - aNum) < 1e-4;
  }
  return false;
}

/**
 * Grade a candidate submission purely on the server against official answer keys.
 */
function gradeSubmission(answersJson, answerKeyMap) {
  let answers = {};
  try {
    answers = typeof answersJson === 'string' ? JSON.parse(answersJson) : (answersJson || {});
  } catch (e) {
    answers = {};
  }

  const keys = Object.keys(answerKeyMap || {});
  if (keys.length === 0) return null;

  let correctCount = 0;
  let incorrectCount = 0;
  let unattemptedCount = 0;
  let totalScore = 0;

  for (const qNum of keys) {
    const meta = answerKeyMap[qNum];
    const official = typeof meta === 'object' ? meta.answer : meta;
    const qType = typeof meta === 'object' ? meta.type : 'MCQ';
    const entry = answers[qNum];
    const resp = entry && entry.response !== undefined ? entry.response : null;

    if (resp === null || resp === undefined || String(resp).trim() === '') {
      unattemptedCount++;
    } else if (entry && entry.status && entry.status !== 'answered' && entry.status !== 'answered_marked' && String(resp).trim() === '') {
      unattemptedCount++;
    } else if (isResponseMatch(resp, official, qType)) {
      correctCount++;
      totalScore += 4;
    } else {
      incorrectCount++;
      totalScore -= 1;
    }
  }

  const attempted = correctCount + incorrectCount;
  const accuracy = attempted > 0 ? parseFloat(((correctCount / attempted) * 100).toFixed(1)) : 0;
  const maxMarks = keys.length * 4;

  // Plain string map for client UI hydration post-submit
  const flatKey = {};
  for (const qNum of keys) {
    flatKey[qNum] = typeof answerKeyMap[qNum] === 'object' ? answerKeyMap[qNum].answer : answerKeyMap[qNum];
  }

  return {
    totalScore,
    maxMarks,
    correctCount,
    incorrectCount,
    unattemptedCount,
    accuracy,
    totalQuestions: keys.length,
    answerKey: flatKey
  };
}

module.exports = {
  extractAnswerKeyMap,
  stripAnswersFromHtml,
  isResponseMatch,
  gradeSubmission
};
