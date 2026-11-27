/**
 * Server-Side Answer Key Extractor, Mid-Exam Key Stripper,
 * Custom Marking Scheme Engine, Subject/Time Analyzer & Key Override Re-Grader
 */

const MARKING_PRESETS = {
  jee_main: { template: 'jee_main', label: 'JEE Main (+4 / -1)', mcqCorrect: 4, mcqWrong: -1, numCorrect: 4, numWrong: -1 },
  jee_main_no_neg_num: { template: 'jee_main_no_neg_num', label: 'JEE Main Numerical Safe (MCQ +4/-1, Num +4/0)', mcqCorrect: 4, mcqWrong: -1, numCorrect: 4, numWrong: 0 },
  neet: { template: 'neet', label: 'NEET Pattern (+4 / -1)', mcqCorrect: 4, mcqWrong: -1, numCorrect: 4, numWrong: -1 },
  no_negative: { template: 'no_negative', label: 'No Negative Marking (+4 / 0)', mcqCorrect: 4, mcqWrong: 0, numCorrect: 4, numWrong: 0 }
};

function resolveMarkingScheme(input) {
  let obj = input;
  if (typeof obj === 'string') {
    const trimmed = obj.trim();
    if (!trimmed) return { ...MARKING_PRESETS.jee_main };
    if (MARKING_PRESETS[trimmed]) return { ...MARKING_PRESETS[trimmed] };
    try {
      obj = JSON.parse(trimmed);
    } catch (e) {
      return { ...MARKING_PRESETS.jee_main };
    }
  }
  if (!obj || typeof obj !== 'object') {
    return { ...MARKING_PRESETS.jee_main };
  }
  const tpl = String(obj.template || 'custom');
  if (tpl !== 'custom' && MARKING_PRESETS[tpl] && obj.mcqCorrect === undefined && obj.numCorrect === undefined) {
    return { ...MARKING_PRESETS[tpl] };
  }
  const numOr = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    template: tpl,
    label: obj.label || (MARKING_PRESETS[tpl]?.label || 'Custom Scheme'),
    mcqCorrect: numOr(obj.mcqCorrect, 4),
    mcqWrong: numOr(obj.mcqWrong, -1),
    numCorrect: numOr(obj.numCorrect, 4),
    numWrong: numOr(obj.numWrong, -1)
  };
}

function normalizeKeyOverrides(input) {
  let obj = input;
  if (!obj) return {};
  if (typeof obj === 'string') {
    try { obj = JSON.parse(obj); } catch (e) { return {}; }
  }
  if (!obj || typeof obj !== 'object') return {};
  const clean = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!v || typeof v !== 'object') continue;
    const action = v.action === 'bonus' ? 'bonus' : (v.action === 'override' ? 'override' : null);
    if (!action) continue;
    clean[String(k)] = {
      action,
      answer: v.answer !== undefined ? String(v.answer).trim() : ''
    };
  }
  return clean;
}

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

function extractStringProp(objStr, propName) {
  const rx = new RegExp(`["']?${propName}["']?\\s*:\\s*(['"])`);
  const m = rx.exec(objStr);
  if (!m) return '';
  const quote = m[1];
  let out = '';
  let escaped = false;
  for (let i = m.index + m[0].length; i < objStr.length; i++) {
    const ch = objStr[i];
    if (escaped) {
      out += '\\' + ch;
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if (ch === quote) {
      break;
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Strip specified object properties inside non-strict JSON JS array literals in O(n).
 */
function maskPropsInArrayLiteral(slice, propNames) {
  const targets = new Set(propNames);
  let out = '';
  let i = 0;
  let inStr = null;
  let escaped = false;

  while (i < slice.length) {
    const ch = slice[i];
    if (inStr) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      i++;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      // Check if this quoted string is an object property key e.g. "answer": or 'solImg':
      let j = i + 1;
      let keyName = '';
      let keyEsc = false;
      while (j < slice.length) {
        const c = slice[j];
        if (keyEsc) {
          keyName += c;
          keyEsc = false;
        } else if (c === '\\') {
          keyEsc = true;
        } else if (c === ch) {
          break;
        } else {
          keyName += c;
        }
        j++;
      }
      if (j < slice.length && slice[j] === ch && targets.has(keyName)) {
        let k = j + 1;
        while (k < slice.length && /\s/.test(slice[k])) k++;
        if (slice[k] === ':') {
          out += slice.slice(i, k + 1) + ' ""';
          k++;
          while (k < slice.length && /\s/.test(slice[k])) k++;
          const valStart = slice[k];
          if (valStart === '"' || valStart === "'" || valStart === '`') {
            k++;
            let vEsc = false;
            while (k < slice.length) {
              if (vEsc) vEsc = false;
              else if (slice[k] === '\\') vEsc = true;
              else if (slice[k] === valStart) { k++; break; }
              k++;
            }
          } else {
            while (k < slice.length && !/[,}\]\r\n]/.test(slice[k])) k++;
          }
          i = k;
          continue;
        }
      }
      inStr = ch;
      out += ch;
      i++;
      continue;
    }

    // Check unquoted identifier key e.g. answer: or solImg:
    if (/[a-zA-Z_$]/.test(ch) && (i === 0 || !/[a-zA-Z0-9_$]/.test(slice[i - 1]))) {
      let j = i;
      while (j < slice.length && /[a-zA-Z0-9_$]/.test(slice[j])) j++;
      const ident = slice.slice(i, j);
      if (targets.has(ident)) {
        let k = j;
        while (k < slice.length && /\s/.test(slice[k])) k++;
        if (slice[k] === ':') {
          out += slice.slice(i, k + 1) + ' ""';
          k++;
          while (k < slice.length && /\s/.test(slice[k])) k++;
          const valStart = slice[k];
          if (valStart === '"' || valStart === "'" || valStart === '`') {
            k++;
            let vEsc = false;
            while (k < slice.length) {
              if (vEsc) vEsc = false;
              else if (slice[k] === '\\') vEsc = true;
              else if (slice[k] === valStart) { k++; break; }
              k++;
            }
          } else {
            while (k < slice.length && !/[,}\]\r\n]/.test(slice[k])) k++;
          }
          i = k;
          continue;
        }
      }
    }

    out += ch;
    i++;
  }
  return out;
}

/**
 * Extract full array of QUESTIONS objects cleanly (JSON.parse primary, brace parser fallback).
 */
function parseQuestionsArray(htmlContent) {
  const bounds = findQuestionsArrayBounds(htmlContent);
  if (!bounds) return [];
  const slice = htmlContent.slice(bounds.openIdx, bounds.closeIdx + 1);
  try {
    const parsed = JSON.parse(slice);
    if (Array.isArray(parsed)) return parsed;
  } catch (e) {}

  // Regex fallback for non-strict JSON JS object arrays
  const list = [];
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
        const subMatch = objStr.match(/["']?subject["']?\s*:\s*["']([^"']+)["']/);
        const secMatch = objStr.match(/["']?section["']?\s*:\s*["']([^"']+)["']/);
        const textMatch = objStr.match(/["']?text["']?\s*:\s*"((?:\\.|[^"\\])*)"/);
        const qImg = extractStringProp(objStr, 'qImg');
        const solImg = extractStringProp(objStr, 'solImg');
        const solution = extractStringProp(objStr, 'solution');
        if (numMatch) {
          const ansVal = ansMatch ? (ansMatch[1] ?? ansMatch[2] ?? ansMatch[3] ?? '') : '';
          list.push({
            num: Number(numMatch[1]),
            answer: String(ansVal).trim(),
            type: typeMatch ? typeMatch[1].trim() : 'MCQ',
            subject: subMatch ? subMatch[1].trim() : 'General',
            section: secMatch ? secMatch[1].trim() : '',
            text: textMatch ? textMatch[1] : '',
            qImg,
            solImg,
            solution
          });
        }
        objStart = -1;
      }
    }
  }
  return list;
}

/**
 * Extract map of { [questionNum]: { answer, type, subject, section, solImg, solution } } from CBT HTML.
 */
function extractAnswerKeyMap(htmlContent) {
  const questions = parseQuestionsArray(htmlContent);
  const keyMap = {};
  for (const q of questions) {
    if (q && q.num !== undefined && q.answer !== undefined) {
      keyMap[String(q.num)] = {
        answer: String(q.answer).trim(),
        type: String(q.type || 'MCQ').trim(),
        subject: String(q.subject || 'General').trim(),
        section: String(q.section || '').trim(),
        solImg: q.solImg ? String(q.solImg) : '',
        solution: q.solution ? String(q.solution) : (q.explanation ? String(q.explanation) : '')
      };
    }
  }
  return keyMap;
}

/**
 * Extract clean question list (without massive base64 payloads) for Admin key editor & summaries.
 */
function extractQuestionMetaList(htmlContent) {
  const questions = parseQuestionsArray(htmlContent);
  return questions
    .filter(q => q && q.num !== undefined)
    .map(q => ({
      num: Number(q.num),
      subject: String(q.subject || 'General').trim(),
      section: String(q.section || '').trim(),
      type: String(q.type || 'MCQ').trim(),
      text: String(q.text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 260),
      officialAnswer: q.answer !== undefined ? String(q.answer).trim() : '',
      hasDiagram: Boolean(q.qImg || q.hasDiagram)
    }));
}

/**
 * Extract a single full question payload (with diagram and options) for post-submission Mistake Notebook view.
 */
function extractSingleQuestionDetail(htmlContent, qNum) {
  const questions = parseQuestionsArray(htmlContent);
  const target = questions.find(q => q && String(q.num) === String(qNum));
  if (!target) return null;
  return {
    num: Number(target.num),
    subject: String(target.subject || 'General').trim(),
    section: String(target.section || '').trim(),
    type: String(target.type || 'MCQ').trim(),
    text: String(target.text || ''),
    options: Array.isArray(target.options) ? target.options : [],
    qImg: target.qImg || null,
    solImg: target.solImg || null,
    solution: target.solution || target.explanation || null,
    answer: target.answer !== undefined ? String(target.answer).trim() : ''
  };
}

const STRICT_STRIPPED_Q_PROPS = ['answer', 'solImg', 'solution', 'sol', 'explanation', 'hint', 'solutionText'];

/**
 * Strip official answers and inline solutions inside QUESTIONS array before serving HTML in strict exam mode.
 */
function stripAnswersFromHtml(htmlContent) {
  const bounds = findQuestionsArrayBounds(htmlContent);
  if (!bounds) return htmlContent;

  const slice = htmlContent.slice(bounds.openIdx, bounds.closeIdx + 1);

  try {
    const parsed = JSON.parse(slice);
    if (Array.isArray(parsed)) {
      const stripped = parsed.map(q => {
        if (!q || typeof q !== 'object') return q;
        const copy = { ...q };
        for (const prop of STRICT_STRIPPED_Q_PROPS) {
          if (prop in copy) copy[prop] = '';
        }
        return copy;
      });
      return htmlContent.slice(0, bounds.openIdx) + JSON.stringify(stripped) + htmlContent.slice(bounds.closeIdx + 1);
    }
  } catch (e) {}

  const masked = maskPropsInArrayLiteral(slice, STRICT_STRIPPED_Q_PROPS);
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

  const labelMap = { A: '1', B: '2', C: '3', D: '4', '1': 'A', '2': 'B', '3': 'C', '4': 'D' };
  if (String(qType).toUpperCase() === 'MCQ') {
    if (labelMap[u.toUpperCase()] === a.toUpperCase()) return true;
  }

  const uNum = Number(u);
  const aNum = Number(a);
  if (!Number.isNaN(uNum) && !Number.isNaN(aNum)) {
    return Math.abs(uNum - aNum) < 1e-4;
  }
  return false;
}

function isNumericalQuestionType(qType = '', section = '') {
  const upper = String(qType).trim().toUpperCase();
  const secUpper = String(section).trim().toUpperCase();
  if (upper.includes('MCQ')) return false;
  return (
    upper.includes('NUM') ||
    upper.includes('INT') ||
    upper === 'SA' ||
    upper.includes('NAT') ||
    secUpper.includes('SECTION B') ||
    secUpper.includes('NUMERICAL')
  );
}

function classifyQuestionBehavior({ status, isCorrect, isBonus, timeSec }) {
  if (isBonus) return 'bonus';
  if (status === 'correct' || isCorrect) {
    return timeSec >= 150 ? 'overtime' : 'solid';
  }
  if (status === 'incorrect') {
    if (timeSec >= 120) return 'time_trap';
    if (timeSec > 0 && timeSec < 25) return 'rushed';
    return 'incorrect';
  }
  return timeSec > 0 && timeSec < 10 ? 'quick_skip' : 'skipped';
}

/**
 * Grade a candidate submission cleanly on the server with custom marking schemes,
 * bonus drops, answer key overrides, subject-wise metrics, and per-question timing analysis.
 */
function gradeSubmission(answersJson, answerKeyMap, markingSchemeInput = null, keyOverridesInput = null) {
  let answers = {};
  try {
    answers = typeof answersJson === 'string' ? JSON.parse(answersJson) : (answersJson || {});
  } catch (e) {
    answers = {};
  }

  const keys = Object.keys(answerKeyMap || {}).filter(k => {
    const v = answerKeyMap[k];
    return v !== null && v !== undefined && v !== '';
  });
  if (keys.length === 0) return null;

  const scheme = resolveMarkingScheme(markingSchemeInput);
  const overrides = normalizeKeyOverrides(keyOverridesInput);

  let correctCount = 0;
  let incorrectCount = 0;
  let unattemptedCount = 0;
  let totalScore = 0;
  let maxMarks = 0;

  const flatKey = {};
  const solImgMap = {};
  const solutionMap = {};
  const subjectBuckets = new Map();
  const questionResults = [];

  const sortedKeys = keys.slice().sort((a, b) => Number(a) - Number(b));

  for (const qNum of sortedKeys) {
    const meta = answerKeyMap[qNum];
    const baseOfficial = typeof meta === 'object' ? meta.answer : meta;
    const qType = typeof meta === 'object' ? (meta.type || 'MCQ') : 'MCQ';
    const subject = (typeof meta === 'object' && meta.subject) ? meta.subject : 'General';
    const section = (typeof meta === 'object' && meta.section) ? meta.section : '';
    const solImg = (typeof meta === 'object' && meta && meta.solImg) ? String(meta.solImg) : '';
    const solution = (typeof meta === 'object' && meta && meta.solution) ? String(meta.solution) : '';

    const ov = overrides[String(qNum)];
    const isBonus = ov && ov.action === 'bonus';
    const official = (ov && ov.action === 'override' && ov.answer !== '') ? ov.answer : baseOfficial;
    flatKey[qNum] = isBonus ? 'BONUS' : official;
    if (solImg) {
      solImgMap[qNum] = solImg;
    }
    if (solution) {
      solutionMap[qNum] = solution;
    }

    const isNum = isNumericalQuestionType(qType, section);
    const posMark = isNum ? scheme.numCorrect : scheme.mcqCorrect;
    const negMark = isNum ? scheme.numWrong : scheme.mcqWrong;
    maxMarks += posMark;

    if (!subjectBuckets.has(subject)) {
      subjectBuckets.set(subject, {
        subject,
        totalQuestions: 0,
        attempted: 0,
        correct: 0,
        incorrect: 0,
        unattempted: 0,
        score: 0,
        maxMarks: 0,
        timeSec: 0
      });
    }
    const bucket = subjectBuckets.get(subject);
    bucket.totalQuestions += 1;
    bucket.maxMarks += posMark;

    const entry = answers[qNum];
    const resp = entry && entry.response !== undefined ? entry.response : null;
    const respStr = resp !== null && resp !== undefined ? String(resp).trim() : '';
    const timeSec = Math.max(0, Number(entry && entry.timeSec) || 0);
    bucket.timeSec += timeSec;

    let qStatus = 'unattempted';
    let isCorrect = false;
    let marks = 0;

    if (isBonus) {
      qStatus = 'correct';
      isCorrect = true;
      marks = posMark;
      correctCount += 1;
      totalScore += posMark;
      bucket.correct += 1;
      bucket.attempted += 1;
      bucket.score += posMark;
    } else if (!respStr) {
      qStatus = 'unattempted';
      unattemptedCount += 1;
      bucket.unattempted += 1;
    } else if (entry && entry.status && entry.status !== 'answered' && entry.status !== 'answered_marked') {
      qStatus = 'unattempted';
      unattemptedCount += 1;
      bucket.unattempted += 1;
    } else if (isResponseMatch(respStr, official, qType)) {
      qStatus = 'correct';
      isCorrect = true;
      marks = posMark;
      correctCount += 1;
      totalScore += posMark;
      bucket.correct += 1;
      bucket.attempted += 1;
      bucket.score += posMark;
    } else {
      qStatus = 'incorrect';
      marks = negMark;
      incorrectCount += 1;
      totalScore += negMark;
      bucket.incorrect += 1;
      bucket.attempted += 1;
      bucket.score += negMark;
    }

    questionResults.push({
      num: Number(qNum),
      subject,
      section,
      type: qType,
      response: respStr || null,
      officialAnswer: flatKey[qNum],
      status: qStatus,
      isCorrect,
      isBonus: !!isBonus,
      marks,
      timeSec,
      behavior: classifyQuestionBehavior({ status: qStatus, isCorrect, isBonus, timeSec })
    });
  }

  const subjectStats = Array.from(subjectBuckets.values()).map(b => ({
    ...b,
    score: Number(b.score.toFixed(2)),
    accuracy: b.attempted > 0 ? parseFloat(((b.correct / b.attempted) * 100).toFixed(1)) : 0,
    avgTimeSec: b.totalQuestions > 0 ? Math.round(b.timeSec / b.totalQuestions) : 0
  }));

  const attempted = correctCount + incorrectCount;
  const accuracy = attempted > 0 ? parseFloat(((correctCount / attempted) * 100).toFixed(1)) : 0;

  return {
    totalScore: Number(totalScore.toFixed(2)),
    maxMarks: Number(maxMarks.toFixed(2)),
    correctCount,
    incorrectCount,
    unattemptedCount,
    accuracy,
    totalQuestions: keys.length,
    answerKey: flatKey,
    solImgMap,
    solutionMap,
    markingScheme: scheme,
    keyOverrides: overrides,
    subjectStats,
    questionResults
  };
}

module.exports = {
  MARKING_PRESETS,
  resolveMarkingScheme,
  normalizeKeyOverrides,
  extractAnswerKeyMap,
  extractQuestionMetaList,
  extractSingleQuestionDetail,
  stripAnswersFromHtml,
  isResponseMatch,
  gradeSubmission
};
