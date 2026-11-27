/**
 * Flexible HTML parser for Gemini-generated & custom JEE / CBT test files.
 * Extracts title, duration, question count, and subjects list.
 */
function parseCbtHtml(htmlContent, originalFilename = '') {
  let title = '';
  let durationMinutes = 180;
  let totalQuestions = 0;
  let subjects = [];
  let hasQuestionsArray = false;

  // 1. Extract Title
  const titleTagMatch = htmlContent.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (titleTagMatch && titleTagMatch[1]) {
    title = titleTagMatch[1].replace(/&amp;/g, '&').trim();
  }

  if (!title) {
    const h1Match = htmlContent.match(/<h1[^>]*>([^<]+)<\/h1>/i);
    if (h1Match && h1Match[1]) {
      title = h1Match[1].replace(/&amp;/g, '&').trim();
    }
  }

  if (!title && originalFilename) {
    title = originalFilename
      .replace(/\.html$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim();
  }

  // 2. Extract Duration (supports '=' or ':' and integer or '90 * 60' expressions; ignores CSS 'min-width' fallback)
  const durationExprMatch = htmlContent.match(/(?:TOTAL_DURATION_SEC|totalDurationSec|durationSec|totalSec)\s*[:=]\s*(\d+)\s*(?:\*\s*(\d+))?/i);
  if (durationExprMatch && durationExprMatch[1]) {
    const base = parseInt(durationExprMatch[1], 10);
    const mult = durationExprMatch[2] ? parseInt(durationExprMatch[2], 10) : 1;
    const totalSec = base * mult;
    if (!isNaN(totalSec) && totalSec > 0) {
      durationMinutes = Math.max(1, Math.round(totalSec / 60));
    }
  } else {
    const visibleText = htmlContent
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');
    const fullWordMatch = visibleText.match(/\b(\d{1,3})\s*(?:Minutes|minutes)\b/);
    const shortMatch = visibleText.match(/\b(\d{1,3})\s*(?:mins|min)\b/i);
    const picked = fullWordMatch || shortMatch;
    if (picked && picked[1]) {
      durationMinutes = parseInt(picked[1], 10);
    }
  }

  // 3. Extract Subjects
  const subjectsArrayMatch = htmlContent.match(/(?:const|var|let)\s+SUBJECTS\s*=\s*(\[[^\]]+\])/i);
  if (subjectsArrayMatch && subjectsArrayMatch[1]) {
    try {
      subjects = JSON.parse(subjectsArrayMatch[1].replace(/'/g, '"'));
    } catch (e) {
      // fallback regex for strings in array
      const matches = subjectsArrayMatch[1].match(/['"]([^'"]+)['"]/g);
      if (matches) {
        subjects = matches.map(s => s.replace(/['"]/g, '').trim());
      }
    }
  }

  // 4. Extract Questions count & details without truncating on "];" inside quoted strings
  const questionsStart = htmlContent.search(/(?:const|var|let)\s+(?:QUESTIONS|questions|Questions)\s*=\s*\[/);
  let questionsSlice = '';
  if (questionsStart !== -1) {
    const openIdx = htmlContent.indexOf('[', questionsStart);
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
          questionsSlice = htmlContent.slice(openIdx, i + 1);
          break;
        }
      }
    }
  }

  if (questionsSlice) {
    try {
      const qidMatches = questionsSlice.match(/"qid"\s*:/g) || questionsSlice.match(/\bqid\s*:/g) || questionsSlice.match(/"num"\s*:\s*\d+/g);
      if (qidMatches && qidMatches.length > 0) {
        totalQuestions = qidMatches.length;
        hasQuestionsArray = true;
      }

      if (subjects.length === 0) {
        const subMatches = [...questionsSlice.matchAll(/"subject"\s*:\s*"([^"]+)"/g)];
        if (subMatches.length > 0) {
          subjects = Array.from(new Set(subMatches.map(m => m[1].trim())));
        }
      }
    } catch (err) {
      console.warn('Questions parsing warning:', err);
    }
  }

  // Fallback question count from badges or DOM patterns
  if (totalQuestions === 0) {
    const numMatches = htmlContent.match(/Question\s*(?:No\.?)?\s*(\d+)/gi);
    if (numMatches && numMatches.length > 0) {
      totalQuestions = numMatches.length;
    } else {
      const qCountMatch = htmlContent.match(/(\d+)\s*Questions/i);
      if (qCountMatch) {
        totalQuestions = parseInt(qCountMatch[1], 10);
      }
    }
  }

  // Default subjects if none detected
  if (subjects.length === 0) {
    subjects = ['General'];
  }

  return {
    title: title || 'Untitled CBT Test',
    durationMinutes: durationMinutes || 180,
    totalQuestions: totalQuestions || 75,
    subjects,
    hasQuestionsArray
  };
}

module.exports = { parseCbtHtml };
