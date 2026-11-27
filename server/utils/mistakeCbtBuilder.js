/**
 * Self-Contained NTA-Style Mistake-Reattempt Mini-CBT Generator
 * Produces an interactive standalone CBT practice test curated from Mistake Notebook bookmarks.
 */

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonEmbed(data) {
  return JSON.stringify(data)
    .replace(/<\/script/gi, '<\\/script')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function buildMistakeMiniCbtHtml({ questions = [], studentName = 'Candidate', filters = {} }) {
  const safeName = escapeHtml(studentName || 'Candidate');
  const count = questions.length;
  const durationMinutes = Math.max(2, count * 2);
  const filterParts = [];
  if (filters.subject) filterParts.push(`Subject: ${filters.subject}`);
  if (filters.errorTag) filterParts.push(`Error: ${filters.errorTag}`);
  const filterSubtitle = escapeHtml(filterParts.length ? filterParts.join(' • ') : 'All Subjects & Error Tags');
  const titleText = escapeHtml(`Mistake-Reattempt Mini-CBT (${count} Qs)`);
  const embeddedQuestions = safeJsonEmbed(questions);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${titleText}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    body { font-family: 'Inter', system-ui, -apple-system, sans-serif; background: #f1f5f9; color: #0f172a; }
    .hidden { display: none !important; }
    .nta-header { background: linear-gradient(135deg, #0f172a 0%, #0c4a6e 100%); }
    .q-img { max-width: 100%; max-height: 360px; object-fit: contain; display: block; margin: 0 auto; }
    .opt-card { width: 100%; text-align: left; padding: 14px; border-radius: 12px; border: 2px solid #e2e8f0; background: #ffffff; display: flex; align-items: center; gap: 12px; cursor: pointer; touch-action: manipulation; transition: all 0.14s ease; }
    .opt-card:hover { border-color: #0284c7; background: #f0f9ff; }
    .opt-card.selected { border-color: #0284c7 !important; background: #e0f2fe !important; box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.25); }
    .opt-card * { pointer-events: none; }
    .opt-badge { width: 28px; height: 28px; border-radius: 9999px; border: 2px solid #cbd5e1; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 12px; flex-shrink: 0; color: #475569; background: #ffffff; }
    .opt-card.selected .opt-badge { border-color: #0284c7; background: #0284c7; color: #ffffff; }
    .opt-img { max-width: 100%; max-height: 140px; object-fit: contain; display: block; border-radius: 6px; }
    .keypad-btn { padding: 10px 0; border-radius: 8px; border: 1px solid #cbd5e1; background: #ffffff; font-weight: 800; font-size: 16px; cursor: pointer; touch-action: manipulation; }
    .keypad-btn:hover { background: #e2e8f0; }
    .pal-btn { width: 34px; height: 34px; border-radius: 8px; font-weight: 800; font-size: 12px; border: 1.5px solid #cbd5e1; cursor: pointer; }
    .pal-active { outline: 2.5px solid #0284c7; outline-offset: 2px; }
    .st-not_visited { background: #f8fafc; color: #334155; }
    .st-not_answered { background: #fee2e2; border-color: #ef4444; color: #991b1b; }
    .st-answered { background: #16a34a; border-color: #15803d; color: #ffffff; }
    .st-marked { background: #7c3aed; border-color: #6d28d9; color: #ffffff; }
    .st-answered_marked { background: #7c3aed; border-color: #16a34a; color: #ffffff; box-shadow: inset 0 0 0 2px #4ade80; }
  </style>
</head>
<body class="min-h-screen flex flex-col">

  <!-- 1. INSTRUCTIONS SCREEN -->
  <div id="view-instructions" class="flex-1 flex items-center justify-center p-4 sm:p-6">
    <div class="max-w-2xl w-full bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
      <div class="nta-header text-white px-6 py-5 flex items-center justify-between gap-3">
        <div>
          <span class="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded bg-amber-400 text-slate-900">PERSONAL REVISION DRILL</span>
          <h1 class="text-xl font-extrabold mt-2">${titleText}</h1>
          <p class="text-xs text-sky-200 mt-0.5">${filterSubtitle}</p>
        </div>
        <div class="text-right text-xs text-slate-200">
          <div class="font-bold text-white">${safeName}</div>
          <div>${durationMinutes} Mins &bull; +4 / -1</div>
        </div>
      </div>
      <div class="p-6 space-y-4 text-xs sm:text-sm text-slate-700 leading-relaxed">
        <div class="grid grid-cols-3 gap-3 text-center">
          <div class="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <div class="text-[10px] uppercase font-bold text-slate-500">Questions</div>
            <div class="text-lg font-extrabold text-slate-900 mt-0.5">${count}</div>
          </div>
          <div class="bg-sky-50 border border-sky-200 rounded-xl p-3">
            <div class="text-[10px] uppercase font-bold text-sky-700">Duration</div>
            <div class="text-lg font-extrabold text-sky-900 mt-0.5">${durationMinutes} Mins</div>
          </div>
          <div class="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
            <div class="text-[10px] uppercase font-bold text-emerald-700">Marking</div>
            <div class="text-lg font-extrabold text-emerald-800 mt-0.5">+4 / -1</div>
          </div>
        </div>
        <ul class="list-disc pl-5 space-y-1.5 text-xs text-slate-600">
          <li>Curated exclusively from your <strong>Mistake Notebook</strong> (${filterSubtitle}).</li>
          <li>Time allowance is calibrated at <strong>2 minutes per question</strong> with an automatic color-shifting per-question pacing timer.</li>
          <li>Immediate official answer keys &amp; step-by-step solutions unlock right after submitting this Mini-CBT.</li>
        </ul>
        <div class="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
          <button type="button" onclick="window.close()" class="px-4 py-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer">Close Tab</button>
          <button id="btn-start-mini" type="button" class="px-6 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold text-sm shadow cursor-pointer">Start Mini-CBT &rarr;</button>
        </div>
      </div>
    </div>
  </div>

  <!-- 2. ACTIVE EXAM SCREEN -->
  <div id="view-exam" class="hidden flex-1 flex flex-col min-h-screen">
    <header class="nta-header text-white px-4 py-2.5 shadow sticky top-0 z-30">
      <div class="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
        <div>
          <div class="text-sm font-extrabold">${titleText}</div>
          <div class="text-[11px] text-sky-200">${safeName} &bull; ${filterSubtitle}</div>
        </div>
        <div class="flex items-center gap-2 sm:gap-3 flex-wrap">
          <div id="q-timer-pill" class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-emerald-400/50 bg-emerald-500/20 text-emerald-100 text-xs font-bold">
            <span class="text-[10px] uppercase opacity-90">Q Time</span>
            <span id="q-time-spent" class="font-mono font-extrabold">00:00</span>
            <span id="q-target-label" class="font-mono opacity-80">/ 02:00</span>
            <select id="sel-qtarget" class="bg-slate-900/70 text-white border border-white/20 rounded text-[10px] px-1 py-0.5 cursor-pointer">
              <option value="90">90s</option>
              <option value="120" selected>120s</option>
              <option value="180">180s</option>
            </select>
          </div>
          <div class="flex items-center gap-2 bg-slate-900/60 border border-white/15 rounded-lg px-3 py-1">
            <span class="text-[10px] uppercase text-slate-300">Left</span>
            <span id="exam-timer" class="font-mono text-sm font-extrabold text-amber-300">00:00:00</span>
          </div>
          <button id="btn-open-submit" type="button" class="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold shadow cursor-pointer">Submit Mini-CBT</button>
        </div>
      </div>
      <div class="w-full h-1 bg-slate-800 rounded-full overflow-hidden mt-2">
        <div id="q-timer-bar" class="h-full bg-emerald-500 transition-all duration-300" style="width:0%"></div>
      </div>
    </header>

    <div class="max-w-7xl w-full mx-auto flex-1 flex flex-col lg:flex-row">
      <section class="flex-1 flex flex-col bg-white lg:border-r border-slate-200 min-w-0">
        <div class="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 flex-wrap">
            <span id="q-num-lbl" class="font-extrabold text-slate-900 text-sm">Question 1</span>
            <span id="q-sub-lbl" class="text-[11px] font-bold px-2 py-0.5 rounded bg-sky-100 text-sky-800">Subject</span>
            <span id="q-err-lbl" class="hidden text-[11px] font-bold px-2 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200">Error Tag</span>
          </div>
          <span id="q-src-lbl" class="text-[11px] text-slate-500 font-mono">Source</span>
        </div>

        <div class="flex-1 overflow-y-auto p-5 space-y-5">
          <div id="q-text-box" class="border border-slate-200 rounded-xl p-4 bg-white text-sm sm:text-base text-slate-900 leading-relaxed"></div>
          <div id="q-img-box" class="hidden border border-slate-200 rounded-xl p-3 bg-white text-center">
            <img id="q-img-el" class="q-img" alt="Question Figure" />
          </div>

          <div id="mcq-box" class="space-y-2.5">
            <div class="text-xs font-bold uppercase tracking-wider text-slate-500">Select Option:</div>
            <div id="mcq-list" class="grid grid-cols-1 sm:grid-cols-2 gap-3"></div>
          </div>

          <div id="num-box" class="hidden max-w-sm bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <label class="block text-xs font-bold uppercase text-slate-600">Numerical Answer</label>
            <input id="sa-input" type="text" inputmode="decimal" autocomplete="off" placeholder="Enter value..." class="w-full px-3 py-2 text-lg font-mono font-bold bg-white border-2 border-slate-300 rounded-lg focus:border-sky-600 focus:outline-none" />
            <div id="num-keypad" class="grid grid-cols-3 gap-2">
              <button type="button" data-k="7" class="keypad-btn">7</button>
              <button type="button" data-k="8" class="keypad-btn">8</button>
              <button type="button" data-k="9" class="keypad-btn">9</button>
              <button type="button" data-k="4" class="keypad-btn">4</button>
              <button type="button" data-k="5" class="keypad-btn">5</button>
              <button type="button" data-k="6" class="keypad-btn">6</button>
              <button type="button" data-k="1" class="keypad-btn">1</button>
              <button type="button" data-k="2" class="keypad-btn">2</button>
              <button type="button" data-k="3" class="keypad-btn">3</button>
              <button type="button" data-k="-" class="keypad-btn">&minus;</button>
              <button type="button" data-k="0" class="keypad-btn">0</button>
              <button type="button" data-k="." class="keypad-btn">.</button>
              <button type="button" data-k="DEL" class="keypad-btn col-span-2 !bg-amber-50 !text-amber-900 text-xs">Backspace</button>
              <button type="button" data-k="CLR" class="keypad-btn !bg-red-50 !text-red-700 text-xs">Clear</button>
            </div>
          </div>
        </div>

        <div class="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 sticky bottom-0">
          <div class="flex flex-wrap gap-2">
            <button id="btn-save-next" type="button" class="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer">Save &amp; Next</button>
            <button id="btn-clear" type="button" class="px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-semibold text-xs cursor-pointer">Clear</button>
            <button id="btn-save-mark" type="button" class="px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs cursor-pointer">Save &amp; Mark</button>
            <button id="btn-mark-next" type="button" class="px-3 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs cursor-pointer">Mark &amp; Next</button>
          </div>
          <div class="flex gap-2">
            <button id="btn-prev" type="button" class="px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-bold cursor-pointer">&larr; Prev</button>
            <button id="btn-next" type="button" class="px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-bold cursor-pointer">Next &rarr;</button>
          </div>
        </div>
      </section>

      <aside class="w-full lg:w-72 bg-slate-50 p-4 border-t lg:border-t-0 border-slate-200 space-y-4">
        <div class="font-bold text-xs uppercase tracking-wider text-slate-700">Question Palette (${count})</div>
        <div id="palette-grid" class="grid grid-cols-5 sm:grid-cols-6 lg:grid-cols-5 gap-2"></div>
        <div class="pt-3 border-t border-slate-200 grid grid-cols-2 gap-1.5 text-[11px] text-slate-600">
          <div><span class="inline-block w-3 h-3 rounded bg-emerald-600 align-middle mr-1"></span>Answered</div>
          <div><span class="inline-block w-3 h-3 rounded bg-red-200 border border-red-400 align-middle mr-1"></span>Not Ans</div>
          <div><span class="inline-block w-3 h-3 rounded bg-violet-600 align-middle mr-1"></span>Marked</div>
          <div><span class="inline-block w-3 h-3 rounded bg-slate-100 border border-slate-300 align-middle mr-1"></span>Not Visited</div>
        </div>
      </aside>
    </div>
  </div>

  <!-- 3. RESULTS & SOLUTION REVIEW -->
  <div id="view-results" class="hidden flex-1 max-w-5xl w-full mx-auto p-4 sm:p-6 space-y-5">
    <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      <div class="nta-header text-white px-6 py-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-lg font-extrabold">${titleText} — Scorecard</h2>
          <p class="text-xs text-sky-200">${safeName} &bull; ${filterSubtitle}</p>
        </div>
        <div class="flex gap-2">
          <button type="button" onclick="window.location.reload()" class="px-3 py-1.5 rounded-lg bg-amber-400 text-slate-900 font-bold text-xs cursor-pointer">Re-Drill Again</button>
          <button type="button" onclick="window.close()" class="px-3 py-1.5 rounded-lg bg-white/15 text-white font-bold text-xs cursor-pointer">Close</button>
        </div>
      </div>
      <div class="p-5 grid grid-cols-2 sm:grid-cols-5 gap-3 text-center text-xs">
        <div class="bg-slate-50 border border-slate-200 rounded-xl p-3"><div class="text-slate-500 font-bold uppercase text-[10px]">Score</div><div id="res-score" class="text-xl font-extrabold text-slate-900 mt-0.5">0 / ${count * 4}</div></div>
        <div class="bg-emerald-50 border border-emerald-200 rounded-xl p-3"><div class="text-emerald-700 font-bold uppercase text-[10px]">Correct (+4)</div><div id="res-correct" class="text-xl font-extrabold text-emerald-700 mt-0.5">0</div></div>
        <div class="bg-red-50 border border-red-200 rounded-xl p-3"><div class="text-red-600 font-bold uppercase text-[10px]">Incorrect (-1)</div><div id="res-incorrect" class="text-xl font-extrabold text-red-600 mt-0.5">0</div></div>
        <div class="bg-slate-50 border border-slate-200 rounded-xl p-3"><div class="text-slate-500 font-bold uppercase text-[10px]">Skipped (0)</div><div id="res-unattempted" class="text-xl font-extrabold text-slate-700 mt-0.5">0</div></div>
        <div class="bg-sky-50 border border-sky-200 rounded-xl p-3"><div class="text-sky-700 font-bold uppercase text-[10px]">Accuracy</div><div id="res-acc" class="text-xl font-extrabold text-sky-700 mt-0.5">0%</div></div>
      </div>
    </div>

    <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <h3 class="font-extrabold text-sm text-slate-900">Step-by-Step Solution &amp; Mistake Review</h3>
        <div class="flex gap-1.5 text-xs">
          <button type="button" data-f="all" class="rev-f px-3 py-1 rounded-full font-bold bg-sky-600 text-white cursor-pointer">All</button>
          <button type="button" data-f="correct" class="rev-f px-3 py-1 rounded-full font-bold bg-slate-100 text-slate-700 cursor-pointer">Correct</button>
          <button type="button" data-f="incorrect" class="rev-f px-3 py-1 rounded-full font-bold bg-slate-100 text-slate-700 cursor-pointer">Incorrect</button>
          <button type="button" data-f="unattempted" class="rev-f px-3 py-1 rounded-full font-bold bg-slate-100 text-slate-700 cursor-pointer">Skipped</button>
        </div>
      </div>
      <div id="review-list" class="space-y-4"></div>
    </div>
  </div>

  <script>
    const QUESTIONS = ${embeddedQuestions};
    const TOTAL_DURATION_SEC = ${durationMinutes * 60};
    const state = {
      screen: 'instructions',
      currentIdx: 0,
      remainingSec: TOTAL_DURATION_SEC,
      qTargetSec: 120,
      answers: {},
      draftResp: null,
      revFilter: 'all'
    };
    QUESTIONS.forEach(q => {
      state.answers[q.num] = { status: 'not_visited', response: null, timeSec: 0 };
    });

    function esc(s) {
      return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }
    function fmtHMS(sec) {
      const s = Math.max(0, Math.floor(sec));
      const h = String(Math.floor(s / 3600)).padStart(2, '0');
      const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
      const r = String(s % 60).padStart(2, '0');
      return h + ':' + m + ':' + r;
    }
    function fmtMS(sec) {
      const s = Math.max(0, Math.floor(sec));
      return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    }
    function isNumType(q) {
      const t = String(q.type || '').toUpperCase();
      return !t.includes('MCQ') && (t.includes('NUM') || t.includes('INT') || t === 'SA' || t.includes('NAT'));
    }
    function isMatch(u, a, q) {
      if (u === null || u === undefined || a === null || a === undefined) return false;
      const us = String(u).trim();
      const as = String(a).trim();
      if (!us || !as) return false;
      if (us.toUpperCase() === as.toUpperCase()) return true;
      const map = { A:'1', B:'2', C:'3', D:'4', '1':'A', '2':'B', '3':'C', '4':'D' };
      if (!isNumType(q) && map[us.toUpperCase()] === as.toUpperCase()) return true;
      const un = Number(us), an = Number(as);
      if (!Number.isNaN(un) && !Number.isNaN(an)) return Math.abs(un - an) < 1e-4;
      return false;
    }

    function updateQTimerUI() {
      const q = QUESTIONS[state.currentIdx];
      const sec = (q && state.answers[q.num]) ? state.answers[q.num].timeSec : 0;
      const tgt = state.qTargetSec || 120;
      document.getElementById('q-time-spent').textContent = fmtMS(sec);
      document.getElementById('q-target-label').textContent = '/ ' + fmtMS(tgt);
      const pill = document.getElementById('q-timer-pill');
      const bar = document.getElementById('q-timer-bar');
      bar.style.width = Math.min(100, (sec / tgt) * 100) + '%';
      if (sec >= tgt) {
        pill.className = 'flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-red-400/70 bg-red-500/25 text-red-100 text-xs font-bold';
        bar.className = 'h-full bg-red-500 transition-all duration-300';
      } else if (sec >= tgt * 0.75) {
        pill.className = 'flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-amber-400/70 bg-amber-500/25 text-amber-100 text-xs font-bold';
        bar.className = 'h-full bg-amber-500 transition-all duration-300';
      } else {
        pill.className = 'flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-emerald-400/50 bg-emerald-500/20 text-emerald-100 text-xs font-bold';
        bar.className = 'h-full bg-emerald-500 transition-all duration-300';
      }
    }

    function renderPalette() {
      const grid = document.getElementById('palette-grid');
      grid.innerHTML = '';
      QUESTIONS.forEach((q, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        const st = state.answers[q.num]?.status || 'not_visited';
        b.className = 'pal-btn st-' + st + (idx === state.currentIdx ? ' pal-active' : '');
        b.textContent = String(idx + 1);
        b.addEventListener('click', () => visit(idx));
        grid.appendChild(b);
      });
    }

    function renderMcqOptions(q) {
      const listEl = document.getElementById('mcq-list');
      listEl.innerHTML = '';
      const opts = (Array.isArray(q.options) && q.options.length > 0)
        ? q.options
        : [{ label: '1', text: 'Option (A)' }, { label: '2', text: 'Option (B)' }, { label: '3', text: 'Option (C)' }, { label: '4', text: 'Option (D)' }];
      opts.forEach((opt, i) => {
        const isObj = opt && typeof opt === 'object';
        const lbl = isObj ? String(opt.label ?? opt.key ?? (i + 1)) : String(i + 1);
        const imgSrc = isObj ? (opt.img || opt.image || '') : '';
        const txtHtml = isObj ? (opt.text || opt.html || '') : String(opt);
        let bodyHtml = '';
        if (txtHtml) bodyHtml += '<div class="text-sm text-slate-900">' + txtHtml + '</div>';
        if (imgSrc) bodyHtml += '<img src="' + esc(imgSrc) + '" class="opt-img mt-1" alt="Option ' + esc(lbl) + '" />';
        if (!bodyHtml) bodyHtml = '<div class="text-sm text-slate-900">Option ' + esc(lbl) + '</div>';

        const isSel = state.draftResp !== null && state.draftResp !== undefined && String(state.draftResp) === lbl;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('data-opt-label', lbl);
        btn.className = 'opt-card' + (isSel ? ' selected' : '');
        btn.innerHTML = '<span class="opt-badge">' + esc(lbl) + '</span><div class="flex-1 min-w-0">' + bodyHtml + '</div>';
        listEl.appendChild(btn);
      });
    }

    function renderQuestion() {
      const q = QUESTIONS[state.currentIdx];
      if (!q) return;

      document.getElementById('q-num-lbl').textContent = 'Question ' + (state.currentIdx + 1) + ' of ' + QUESTIONS.length;
      document.getElementById('q-sub-lbl').textContent = q.subject || 'General';
      document.getElementById('q-src-lbl').textContent = (q.origTestTitle || 'Source') + ' (Q.' + (q.origQNum || q.num) + ')';
      const errLbl = document.getElementById('q-err-lbl');
      if (q.errorTag) { errLbl.textContent = q.errorTag; errLbl.classList.remove('hidden'); }
      else errLbl.classList.add('hidden');

      document.getElementById('q-text-box').innerHTML = q.text || '<em>Refer diagram below</em>';
      const imgBox = document.getElementById('q-img-box');
      const imgEl = document.getElementById('q-img-el');
      if (q.qImg) { imgEl.src = q.qImg; imgBox.classList.remove('hidden'); }
      else { imgEl.removeAttribute('src'); imgBox.classList.add('hidden'); }

      const mcqBox = document.getElementById('mcq-box');
      const numBox = document.getElementById('num-box');
      if (isNumType(q)) {
        mcqBox.classList.add('hidden');
        numBox.classList.remove('hidden');
        document.getElementById('sa-input').value = state.draftResp || '';
      } else {
        numBox.classList.add('hidden');
        mcqBox.classList.remove('hidden');
        renderMcqOptions(q);
      }
      updateQTimerUI();
      renderPalette();
    }

    function readDraft() {
      const q = QUESTIONS[state.currentIdx];
      if (isNumType(q)) {
        const v = document.getElementById('sa-input').value.trim();
        return v === '' ? null : v;
      }
      return state.draftResp;
    }

    function visit(idx) {
      if (idx < 0 || idx >= QUESTIONS.length) return;
      state.currentIdx = idx;
      const q = QUESTIONS[state.currentIdx];
      if (q && state.answers[q.num]) {
        if (state.answers[q.num].status === 'not_visited') state.answers[q.num].status = 'not_answered';
        state.draftResp = state.answers[q.num].response;
      } else {
        state.draftResp = null;
      }
      renderQuestion();
    }

    let timerHandle = null;
    function startClock() {
      if (timerHandle) clearInterval(timerHandle);
      document.getElementById('exam-timer').textContent = fmtHMS(state.remainingSec);
      timerHandle = setInterval(() => {
        if (state.screen !== 'exam') return;
        state.remainingSec = Math.max(0, state.remainingSec - 1);
        document.getElementById('exam-timer').textContent = fmtHMS(state.remainingSec);
        const q = QUESTIONS[state.currentIdx];
        if (q && state.answers[q.num]) state.answers[q.num].timeSec += 1;
        updateQTimerUI();
        if (state.remainingSec <= 0) submitMiniCbt();
      }, 1000);
    }

    function submitMiniCbt() {
      if (timerHandle) clearInterval(timerHandle);
      state.screen = 'results';
      document.getElementById('view-exam').classList.add('hidden');
      document.getElementById('view-results').classList.remove('hidden');

      let score = 0, cor = 0, inc = 0, un = 0;
      const rows = QUESTIONS.map((q, idx) => {
        const ent = state.answers[q.num] || {};
        const valid = (ent.status === 'answered' || ent.status === 'answered_marked') && ent.response !== null && String(ent.response).trim() !== '';
        let st = 'unattempted';
        if (valid) {
          if (isMatch(ent.response, q.answer, q)) { st = 'correct'; cor++; score += 4; }
          else { st = 'incorrect'; inc++; score -= 1; }
        } else {
          un++;
        }
        return { q, idx, ent, st };
      });
      const att = cor + inc;
      const acc = att > 0 ? ((cor / att) * 100).toFixed(1) : '0';
      document.getElementById('res-score').textContent = score + ' / ' + (QUESTIONS.length * 4);
      document.getElementById('res-correct').textContent = cor;
      document.getElementById('res-incorrect').textContent = inc;
      document.getElementById('res-unattempted').textContent = un;
      document.getElementById('res-acc').textContent = acc + '%';
      window._miniRows = rows;
      renderReview();
    }

    function renderReview() {
      const listEl = document.getElementById('review-list');
      const rows = (window._miniRows || []).filter(r => state.revFilter === 'all' || r.st === state.revFilter);
      if (rows.length === 0) {
        listEl.innerHTML = '<div class="py-8 text-center text-slate-400 text-xs">No questions in this filter.</div>';
        return;
      }
      listEl.innerHTML = rows.map(r => {
        const badgeCls = r.st === 'correct' ? 'bg-emerald-100 text-emerald-800' : r.st === 'incorrect' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-600';
        const badgeLbl = r.st === 'correct' ? 'Correct (+4)' : r.st === 'incorrect' ? 'Incorrect (-1)' : 'Skipped (0)';
        return '<div class="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/40">' +
          '<div class="flex flex-wrap items-center justify-between gap-2">' +
            '<div class="flex items-center gap-2 flex-wrap">' +
              '<span class="font-extrabold text-slate-900 text-sm">Q.' + (r.idx + 1) + '</span>' +
              '<span class="px-2 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-bold">' + esc(r.q.subject) + '</span>' +
              (r.q.errorTag ? '<span class="px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">' + esc(r.q.errorTag) + '</span>' : '') +
              '<span class="px-2 py-0.5 rounded text-[10px] font-bold ' + badgeCls + '">' + badgeLbl + '</span>' +
            '</div>' +
            '<span class="text-[11px] font-mono text-slate-500">' + fmtMS(r.ent.timeSec || 0) + ' &bull; ' + esc(r.q.origTestTitle || '') + '</span>' +
          '</div>' +
          '<div class="text-sm text-slate-900 leading-relaxed">' + (r.q.text || '') + '</div>' +
          (r.q.qImg ? '<div class="bg-white border border-slate-200 rounded-lg p-2"><img src="' + esc(r.q.qImg) + '" class="q-img" alt="Question" /></div>' : '') +
          '<div class="p-2.5 rounded-lg bg-white border border-slate-200 flex flex-wrap gap-5 font-mono text-xs">' +
            '<span>Your Answer: <strong class="' + (r.st === 'correct' ? 'text-emerald-700' : 'text-red-600') + '">' + esc((r.st === 'unattempted') ? 'Skipped' : (r.ent.response || '--')) + '</strong></span>' +
            '<span>Official Key: <strong class="text-emerald-800">' + esc(r.q.answer || '--') + '</strong></span>' +
          '</div>' +
          (r.q.solution ? '<div class="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-slate-800"><strong class="text-emerald-900">Solution:</strong> ' + r.q.solution + '</div>' : '') +
          (r.q.solImg ? '<div class="p-3 rounded-lg bg-emerald-50 border border-emerald-200 space-y-1"><div class="text-[11px] font-bold text-emerald-900 uppercase">Step-by-Step Solution</div><img src="' + esc(r.q.solImg) + '" class="q-img" alt="Solution" /></div>' : '') +
        '</div>';
      }).join('');
    }

    document.getElementById('btn-start-mini').addEventListener('click', () => {
      state.screen = 'exam';
      document.getElementById('view-instructions').classList.add('hidden');
      document.getElementById('view-exam').classList.remove('hidden');
      visit(0);
      startClock();
    });
    document.getElementById('mcq-list').addEventListener('click', (e) => {
      const btn = e.target.closest('.opt-card');
      if (!btn) return;
      const lbl = btn.getAttribute('data-opt-label');
      if (lbl === null) return;
      state.draftResp = lbl;
      document.getElementById('mcq-list').querySelectorAll('.opt-card').forEach(b => {
        b.classList.toggle('selected', b === btn);
      });
    });
    document.getElementById('sel-qtarget').addEventListener('change', (e) => {
      state.qTargetSec = Number(e.target.value) || 120;
      updateQTimerUI();
    });
    document.getElementById('num-keypad').addEventListener('click', (e) => {
      const b = e.target.closest('[data-k]');
      if (!b) return;
      const inp = document.getElementById('sa-input');
      const k = b.getAttribute('data-k');
      if (k === 'CLR') inp.value = '';
      else if (k === 'DEL') inp.value = inp.value.slice(0, -1);
      else if (k === '-') { if (inp.value === '') inp.value = '-'; }
      else if (k === '.') { if (!inp.value.includes('.')) inp.value += '.'; }
      else inp.value += k;
      state.draftResp = inp.value.trim() || null;
    });
    document.getElementById('sa-input').addEventListener('input', (e) => {
      const cleaned = e.target.value.replace(/[^0-9.-]/g, '');
      if (cleaned !== e.target.value) e.target.value = cleaned;
      state.draftResp = cleaned.trim() || null;
    });
    document.getElementById('btn-save-next').addEventListener('click', () => {
      const v = readDraft();
      const q = QUESTIONS[state.currentIdx];
      state.answers[q.num].response = v;
      state.answers[q.num].status = (v !== null && v !== '') ? 'answered' : 'not_answered';
      if (state.currentIdx < QUESTIONS.length - 1) visit(state.currentIdx + 1);
      else renderQuestion();
    });
    document.getElementById('btn-save-mark').addEventListener('click', () => {
      const v = readDraft();
      const q = QUESTIONS[state.currentIdx];
      state.answers[q.num].response = v;
      state.answers[q.num].status = (v !== null && v !== '') ? 'answered_marked' : 'marked';
      if (state.currentIdx < QUESTIONS.length - 1) visit(state.currentIdx + 1);
      else renderQuestion();
    });
    document.getElementById('btn-mark-next').addEventListener('click', () => {
      const q = QUESTIONS[state.currentIdx];
      state.answers[q.num].response = null;
      state.answers[q.num].status = 'marked';
      if (state.currentIdx < QUESTIONS.length - 1) visit(state.currentIdx + 1);
      else renderQuestion();
    });
    document.getElementById('btn-clear').addEventListener('click', () => {
      const q = QUESTIONS[state.currentIdx];
      state.answers[q.num].response = null;
      state.answers[q.num].status = 'not_answered';
      state.draftResp = null;
      renderQuestion();
    });
    document.getElementById('btn-prev').addEventListener('click', () => visit(state.currentIdx - 1));
    document.getElementById('btn-next').addEventListener('click', () => visit(state.currentIdx + 1));
    document.getElementById('btn-open-submit').addEventListener('click', () => {
      if (confirm('Submit your Mistake-Reattempt Mini-CBT and view scorecard & solutions?')) submitMiniCbt();
    });
    document.querySelectorAll('.rev-f').forEach(btn => {
      btn.addEventListener('click', () => {
        state.revFilter = btn.getAttribute('data-f') || 'all';
        document.querySelectorAll('.rev-f').forEach(b => {
          b.className = (b === btn)
            ? 'rev-f px-3 py-1 rounded-full font-bold bg-sky-600 text-white cursor-pointer'
            : 'rev-f px-3 py-1 rounded-full font-bold bg-slate-100 text-slate-700 cursor-pointer';
        });
        renderReview();
      });
    });
  </script>
</body>
</html>`;
}

module.exports = { buildMistakeMiniCbtHtml };
