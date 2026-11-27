/**
 * Student Examination Catalog, History, Personal Analysis & Mistake Notebook Controller
 */
window.StudentModule = {
  analysisCache: null,
  bookmarksCache: [],

  escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  },

  init() {
    this.bindTabs();
    this.bindButtons();
  },

  bindTabs() {
    const tabBtns = document.querySelectorAll('.student-tab-btn');
    tabBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-target');
        tabBtns.forEach(b => {
          b.classList.remove('active', 'text-sky-600', 'border-sky-600');
          b.classList.add('text-slate-600', 'border-transparent');
        });
        btn.classList.add('active', 'text-sky-600', 'border-sky-600');
        btn.classList.remove('text-slate-600', 'border-transparent');

        document.querySelectorAll('.student-tab-content').forEach(c => c.classList.add('hidden'));
        document.getElementById(target)?.classList.remove('hidden');

        if (target === 'student-tab-catalog') this.loadCatalog();
        if (target === 'student-tab-history') this.loadAttempts();
        if (target === 'student-tab-bookmarks') this.loadBookmarks();
      });
    });
  },

  bindButtons() {
    document.getElementById('btn-refresh-tests')?.addEventListener('click', () => this.loadCatalog());
    document.getElementById('btn-refresh-history')?.addEventListener('click', () => this.loadAttempts());
    document.getElementById('btn-refresh-bookmarks')?.addEventListener('click', () => this.loadBookmarks());
    document.getElementById('bm-subject-filter')?.addEventListener('change', () => this.renderBookmarks());
    document.getElementById('bm-wrong-only')?.addEventListener('change', () => this.renderBookmarks());

    document.getElementById('btn-close-stu-ana')?.addEventListener('click', () => {
      document.getElementById('modal-student-analysis')?.classList.add('hidden');
    });
    document.getElementById('btn-close-bmq')?.addEventListener('click', () => {
      document.getElementById('modal-bookmark-question')?.classList.add('hidden');
    });

    document.getElementById('stu-ana-filters')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.ana-filter-btn');
      if (!btn) return;
      document.querySelectorAll('.ana-filter-btn').forEach(b => {
        b.className = 'ana-filter-btn px-2.5 py-1 rounded-full font-bold bg-slate-100 text-slate-700 text-[11px]';
      });
      btn.className = 'ana-filter-btn px-2.5 py-1 rounded-full font-bold bg-sky-600 text-white text-[11px]';
      this.renderAnalysisQuestions(btn.getAttribute('data-f') || 'all');
    });

    // Refresh test status & attempt history immediately when returning from the exam tab
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && App.token && window.location.hash.startsWith('#/student')) {
        this.loadCatalog();
        this.loadAttempts(true);
      }
    });
  },

  async loadDashboard() {
    if (!App.token) return;

    const welcomeEl = document.getElementById('student-welcome-name');
    if (welcomeEl && App.user) {
      welcomeEl.innerText = `Welcome, ${App.user.name}`;
    }

    this.checkBroadcast();
    await this.loadCatalog();
    this.loadAttempts(true);
  },

  async checkBroadcast() {
    try {
      const res = await App.apiFetch('/api/tests/broadcast');
      const data = await App.safeJson(res);
      const banner = document.getElementById('student-broadcast-alert');
      const msgEl = document.getElementById('student-broadcast-msg');
      if (banner && data.broadcast && data.broadcast.active && data.broadcast.message) {
        if (msgEl) msgEl.innerText = data.broadcast.message;
        banner.classList.remove('hidden');
      } else if (banner) {
        banner.classList.add('hidden');
      }
    } catch (e) {}
  },

  async loadCatalog() {
    const container = document.getElementById('student-tests-grid');
    if (!container) return;

    container.innerHTML = `<div class="col-span-full py-12 text-center text-slate-400 text-xs"><i class="fa-solid fa-spinner fa-spin mr-1.5"></i>Loading available CBT papers...</div>`;

    try {
      const res = await App.apiFetch('/api/tests');
      const data = await App.safeJson(res);
      if (!res.ok) {
        if (data.error === 'SESSION_TERMINATED') {
          App.showSessionTerminated(data.message, data.reason);
          return;
        }
        throw new Error(data.error || 'Failed to load test papers');
      }

      this.renderTests(data.tests || []);
    } catch (err) {
      container.innerHTML = `
        <div class="col-span-full py-12 text-center text-red-500">
          <i class="fa-solid fa-triangle-exclamation text-2xl mb-2"></i>
          <p class="text-xs font-semibold">${this.escHtml(err.message)}</p>
        </div>
      `;
    }
  },

  renderTests(tests) {
    const container = document.getElementById('student-tests-grid');
    if (!container) return;

    if (tests.length === 0) {
      container.innerHTML = `
        <div class="col-span-full py-16 text-center bg-white rounded-2xl border border-slate-200">
          <i class="fa-regular fa-folder-open text-4xl text-slate-300 mb-2"></i>
          <h4 class="font-bold text-slate-700 text-sm">No Active CBT Tests</h4>
          <p class="text-xs text-slate-400 mt-1">Please check back when your administrator publishes a paper for your batch.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = tests.map(test => {
      const durationHours = (test.durationMinutes / 60).toFixed(1).replace('.0', '');
      const subjectBadges = (test.subjects || []).map(s =>
        `<span class="px-2 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[11px] font-semibold">${this.escHtml(s)}</span>`
      ).join(' ');

      const batchBadge = (test.targetBatches && test.targetBatches.length > 0)
        ? `<span class="px-2 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-bold">${this.escHtml(test.targetBatches.join(', '))}</span>`
        : '';

      const strictBadge = test.tabSwitchLimit > 0
        ? `<span class="px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold">Max ${test.tabSwitchLimit} Tab Switches</span>`
        : '';

      const now = new Date();
      let isUpcoming = false;
      let isExpired = false;

      function parseClientDate(str) {
        if (!str) return null;
        const d = new Date(str);
        if (!isNaN(d.getTime())) return d;
        const d2 = new Date(String(str).replace(' ', 'T'));
        if (!isNaN(d2.getTime())) return d2;
        return null;
      }

      const startDate = parseClientDate(test.windowStart);
      const endDate = parseClientDate(test.windowEnd);
      if (startDate) isUpcoming = startDate > now;
      if (endDate) isExpired = endDate < now;

      let windowBadge = '';
      if (isUpcoming && startDate) {
        windowBadge = `<span class="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold"><i class="fa-regular fa-clock mr-1"></i>Opens ${startDate.toLocaleDateString()} ${startDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>`;
      } else if (isExpired) {
        windowBadge = `<span class="px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold"><i class="fa-solid fa-lock mr-1"></i>Window Closed</span>`;
      } else if (endDate) {
        windowBadge = `<span class="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold"><i class="fa-solid fa-calendar-check mr-1"></i>Active until ${endDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>`;
      }

      let actionSection = '';
      if (test.hasSubmitted) {
        let retakeBtn = '';
        if (isExpired) {
          retakeBtn = `
            <button disabled class="py-2 bg-slate-200 text-slate-400 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-sm text-center cursor-not-allowed">
              <i class="fa-solid fa-lock"></i>
              <span>Closed</span>
            </button>
          `;
        } else if (test.allowRetake === false) {
          retakeBtn = `
            <button disabled class="py-2 bg-slate-100 text-slate-500 border border-slate-200 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 text-center cursor-not-allowed">
              <i class="fa-solid fa-lock"></i>
              <span>1 Attempt</span>
            </button>
          `;
        } else {
          retakeBtn = `
            <button type="button" onclick="App.launchTestWindow('${test.id}', true)" class="py-2 bg-amber-500 hover:bg-amber-600 text-slate-900 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-sm text-center cursor-pointer">
              <i class="fa-solid fa-rotate-right"></i>
              <span>Retake</span>
            </button>
          `;
        }

        actionSection = `
          <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-[10px] font-bold text-emerald-700 uppercase tracking-wider">Completed Attempt</span>
              <span class="text-xs font-extrabold ${test.userScore >= 0 ? 'text-emerald-700' : 'text-red-600'}">Score: ${test.userScore !== null ? test.userScore : 0}</span>
            </div>
            <div class="grid grid-cols-2 gap-2 pt-1">
              <button type="button" onclick="App.launchTestWindow('${test.id}', false)" class="py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-sm text-center cursor-pointer">
                <i class="fa-solid fa-square-poll-vertical"></i>
                <span>Rewatch</span>
              </button>
              ${retakeBtn}
            </div>
          </div>
        `;
      } else if (isUpcoming) {
        actionSection = `
          <button disabled class="w-full py-2.5 bg-slate-100 text-slate-400 font-bold text-xs rounded-xl border border-slate-200 cursor-not-allowed flex items-center justify-center gap-2">
            <i class="fa-solid fa-lock text-slate-400"></i>
            <span>Exam Window Not Open</span>
          </button>
        `;
      } else if (isExpired) {
        actionSection = `
          <button disabled class="w-full py-2.5 bg-slate-100 text-slate-400 font-bold text-xs rounded-xl border border-slate-200 cursor-not-allowed flex items-center justify-center gap-2">
            <i class="fa-solid fa-ban text-slate-400"></i>
            <span>Exam Window Closed</span>
          </button>
        `;
      } else {
        actionSection = `
          <button type="button" onclick="App.launchTestWindow('${test.id}', false)" class="w-full py-2.5 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center justify-center gap-2 cursor-pointer">
            <span>Enter CBT Examination</span>
            <i class="fa-solid fa-arrow-right"></i>
          </button>
        `;
      }

      return `
        <div class="bg-white rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition overflow-hidden flex flex-col justify-between p-5 space-y-4">
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 uppercase">${this.escHtml(test.testCode)}</span>
              <div class="flex items-center gap-2">
                ${windowBadge}
                <span class="text-[11px] text-slate-500 font-medium"><i class="fa-regular fa-clock mr-1 text-slate-400"></i>${test.durationMinutes} Mins (${durationHours}h)</span>
              </div>
            </div>
            <h4 class="font-bold text-base text-slate-900 leading-snug">${this.escHtml(test.title)}</h4>
            <p class="text-xs text-slate-500 line-clamp-2">${this.escHtml(test.description || 'Official Computer Based Test')}</p>
            <div class="flex flex-wrap gap-1.5 pt-1">
              ${subjectBadges}
              <span class="px-2 py-0.5 rounded bg-slate-50 text-slate-600 border border-slate-200 text-[11px] font-medium">${test.totalQuestions} Questions</span>
              ${batchBadge}
              ${strictBadge}
            </div>
          </div>
          <div class="pt-2 border-t border-slate-100">
            ${actionSection}
          </div>
        </div>
      `;
    }).join('');
  },

  async loadAttempts(silent = false) {
    const tbody = document.getElementById('student-history-body');
    if (!tbody) return;

    if (!silent) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-center py-8 text-slate-400"><i class="fa-solid fa-spinner fa-spin"></i> Loading test attempts...</td></tr>`;
    }

    try {
      const res = await App.apiFetch('/api/tests/my-attempts');
      const data = await App.safeJson(res);
      if (!res.ok) {
        if (data.error === 'SESSION_TERMINATED') {
          App.showSessionTerminated(data.message, data.reason);
          return;
        }
        throw new Error(data.error || 'Failed to fetch attempt history');
      }

      const attempts = data.attempts || [];
      if (attempts.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7" class="text-center py-10 text-slate-400">
              <i class="fa-regular fa-folder-open text-2xl mb-2 block"></i>
              You haven't completed any examinations yet. Select an exam from the Catalog to begin.
            </td>
          </tr>
        `;
        return;
      }

      tbody.innerHTML = attempts.map(a => {
        const timeMins = Math.round((a.timeTakenSec || 0) / 60);
        return `
          <tr class="hover:bg-slate-50 transition">
            <td class="py-3 px-4">
              <div class="font-bold text-slate-900">${this.escHtml(a.testTitle)}</div>
              <div class="text-[11px] font-mono text-slate-500">${this.escHtml(a.testCode)}</div>
            </td>
            <td class="py-3 px-4 text-center font-extrabold text-sm ${a.totalScore >= 0 ? 'text-emerald-700' : 'text-red-600'}">
              ${a.totalScore} <span class="text-slate-400 font-normal text-[11px]">/ ${a.maxMarks}</span>
            </td>
            <td class="py-3 px-4 text-center font-bold text-slate-700">${a.accuracy}%</td>
            <td class="py-3 px-4 text-center text-[11px]">
              <span class="text-emerald-700 font-bold">${a.correct}</span> / 
              <span class="text-red-600 font-bold">${a.incorrect}</span> / 
              <span class="text-slate-400">${a.unattempted}</span>
            </td>
            <td class="py-3 px-4 text-center text-slate-600 font-mono text-xs">${timeMins}m</td>
            <td class="py-3 px-4 text-slate-500 text-xs">${new Date(a.submittedAt).toLocaleDateString()} ${new Date(a.submittedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
            <td class="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
              <button type="button" onclick="StudentModule.openAnalysisModal('${a.id}')" class="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-[11px] rounded transition cursor-pointer">
                <i class="fa-solid fa-chart-pie"></i>
                <span>Analysis</span>
              </button>
              <button type="button" onclick="App.launchTestWindow('${a.testId}', false)" class="inline-flex items-center gap-1 px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 font-bold text-[11px] rounded transition cursor-pointer">
                <i class="fa-solid fa-eye"></i>
                <span>Rewatch</span>
              </button>
              <button type="button" onclick="App.launchTestWindow('${a.testId}', true)" class="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold text-[11px] rounded transition cursor-pointer">
                <i class="fa-solid fa-rotate-right"></i>
                <span>Retake</span>
              </button>
            </td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-center py-6 text-red-500">${this.escHtml(err.message)}</td></tr>`;
    }
  },

  async openAnalysisModal(submissionId) {
    const modal = document.getElementById('modal-student-analysis');
    if (!modal) return;
    document.getElementById('stu-ana-subject-body').innerHTML = `<tr><td colspan="5" class="py-6 text-center text-slate-400">Calculating personal breakdown...</td></tr>`;
    document.getElementById('stu-ana-q-list').innerHTML = '';
    modal.classList.remove('hidden');

    try {
      const res = await App.apiFetch(`/api/tests/my-attempts/${submissionId}/analysis`);
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Could not load analysis');

      this.analysisCache = data;
      const a = data.attempt;
      document.getElementById('stu-ana-title').innerText = a.testTitle || 'Personal Subject Analysis';
      document.getElementById('stu-ana-subtitle').innerText = `${a.testCode} • Marking: ${data.markingScheme?.label || '+4 / -1'}`;
      document.getElementById('stu-ana-score').innerText = `${a.totalScore} / ${a.maxMarks}`;
      document.getElementById('stu-ana-acc').innerText = `${a.accuracy}%`;
      document.getElementById('stu-ana-cwu').innerText = `${a.correct} / ${a.incorrect} / ${a.unattempted}`;
      document.getElementById('stu-ana-time').innerText = `${Math.round((a.timeTakenSec || 0) / 60)}m`;

      const subs = data.subjectStats || [];
      document.getElementById('stu-ana-subject-body').innerHTML = subs.length === 0
        ? `<tr><td colspan="5" class="py-5 text-center text-slate-400">Subject metadata unavailable for this paper.</td></tr>`
        : subs.map(s => `
            <tr class="hover:bg-slate-50">
              <td class="py-2.5 px-3 font-bold text-slate-900">${this.escHtml(s.subject)}</td>
              <td class="py-2.5 px-3 text-center font-extrabold text-sky-700">${s.score} / ${s.maxMarks}</td>
              <td class="py-2.5 px-3 text-center font-bold text-emerald-700">${s.accuracy}%</td>
              <td class="py-2.5 px-3 text-center"><span class="text-emerald-700 font-bold">${s.correct}</span> / <span class="text-red-600 font-bold">${s.incorrect}</span> / <span class="text-slate-400">${s.unattempted}</span></td>
              <td class="py-2.5 px-3 text-center font-mono text-slate-600">${Math.round((s.timeSec || 0) / 60)}m (${s.avgTimeSec || 0}s/Q)</td>
            </tr>
          `).join('');

      document.querySelectorAll('.ana-filter-btn').forEach(b => {
        b.className = b.dataset.f === 'all'
          ? 'ana-filter-btn px-2.5 py-1 rounded-full font-bold bg-sky-600 text-white text-[11px]'
          : 'ana-filter-btn px-2.5 py-1 rounded-full font-bold bg-slate-100 text-slate-700 text-[11px]';
      });
      this.renderAnalysisQuestions('all');
    } catch (err) {
      document.getElementById('stu-ana-subject-body').innerHTML = `<tr><td colspan="5" class="py-5 text-center text-red-500">${this.escHtml(err.message)}</td></tr>`;
    }
  },

  renderAnalysisQuestions(filter = 'all') {
    const listEl = document.getElementById('stu-ana-q-list');
    if (!listEl || !this.analysisCache) return;
    const rows = this.analysisCache.questionBreakdown || [];
    const bmSet = new Set(this.analysisCache.bookmarkedIds || []);
    const testId = this.analysisCache.attempt.testId;
    const testTitle = this.analysisCache.attempt.testTitle;

    const filtered = rows.filter(r => filter === 'all' || r.behavior === filter);
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="p-6 text-center text-slate-400">No questions match this timing pattern.</div>`;
      return;
    }

    const tagBadge = (b) => {
      if (b === 'time_trap') return `<span class="px-2 py-0.5 rounded bg-red-100 text-red-800 font-bold text-[10px]">Time Trap (Slow + Wrong)</span>`;
      if (b === 'overtime') return `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">Overtime Correct</span>`;
      if (b === 'rushed') return `<span class="px-2 py-0.5 rounded bg-orange-100 text-orange-800 font-bold text-[10px]">Rushed Mistake</span>`;
      if (b === 'quick_skip') return `<span class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-bold text-[10px]">Quick Skip</span>`;
      if (b === 'bonus') return `<span class="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 font-bold text-[10px]">Bonus (+Full)</span>`;
      if (b === 'solid') return `<span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 font-bold text-[10px]">Clean Hit</span>`;
      return `<span class="px-2 py-0.5 rounded bg-red-50 text-red-700 font-bold text-[10px]">${this.escHtml(b)}</span>`;
    };

    listEl.innerHTML = filtered.map(r => {
      const bmId = `${testId}_${r.num}`;
      const isBm = bmSet.has(bmId);
      return `
        <div class="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-extrabold text-slate-900">Q.${r.num}</span>
            <span class="px-2 py-0.5 rounded bg-sky-50 text-sky-700 font-semibold text-[10px]">${this.escHtml(r.subject)}</span>
            ${tagBadge(r.behavior)}
            <span class="font-mono text-[11px] text-slate-600">You: <strong>${this.escHtml(r.response || '--')}</strong> • Key: <strong class="text-emerald-700">${this.escHtml(r.officialAnswer)}</strong></span>
          </div>
          <div class="flex items-center gap-2">
            <span class="font-mono text-slate-500 text-[11px]">${r.timeSec}s</span>
            <span class="font-bold text-[11px] ${r.marks > 0 ? 'text-emerald-700' : r.marks < 0 ? 'text-red-600' : 'text-slate-400'}">${r.marks > 0 ? '+' + r.marks : r.marks}</span>
            <button type="button" onclick="StudentModule.toggleBookmarkFromAnalysis('${this.escHtml(testId)}','${this.escHtml(testTitle)}','${r.num}','${this.escHtml(r.subject)}','${this.escHtml(r.type)}','${this.escHtml(r.response || '')}','${this.escHtml(r.officialAnswer || '')}', this)" class="px-2 py-1 rounded border text-[11px] font-bold ${isBm ? 'bg-amber-100 border-amber-300 text-amber-900' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'}">${isBm ? '★ Saved' : '☆ Save'}</button>
          </div>
        </div>
      `;
    }).join('');
  },

  async toggleBookmarkFromAnalysis(testId, testTitle, qNum, subject, qType, userResponse, officialAnswer, btnEl) {
    try {
      const res = await App.apiFetch('/api/tests/bookmarks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ testId, testTitle, qNum, subject, qType, userResponse, officialAnswer, toggle: true })
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error);
      const id = `${testId}_${qNum}`;
      if (!this.analysisCache.bookmarkedIds) this.analysisCache.bookmarkedIds = [];
      if (data.bookmarked) {
        if (!this.analysisCache.bookmarkedIds.includes(id)) this.analysisCache.bookmarkedIds.push(id);
        btnEl.className = 'px-2 py-1 rounded border text-[11px] font-bold bg-amber-100 border-amber-300 text-amber-900';
        btnEl.innerText = '★ Saved';
        App.toast(`Bookmarked Q.${qNum} in Mistake Notebook`, 'success');
      } else {
        this.analysisCache.bookmarkedIds = this.analysisCache.bookmarkedIds.filter(x => x !== id);
        btnEl.className = 'px-2 py-1 rounded border text-[11px] font-bold bg-white border-slate-300 text-slate-700 hover:bg-slate-100';
        btnEl.innerText = '☆ Save';
        App.toast(`Removed Q.${qNum} from Mistake Notebook`, 'info');
      }
    } catch (err) {
      App.toast(err.message || 'Bookmark failed', 'error');
    }
  },

  async loadBookmarks() {
    const container = document.getElementById('student-bookmarks-list');
    if (!container) return;
    container.innerHTML = `<div class="py-8 text-center text-slate-400 text-xs"><i class="fa-solid fa-spinner fa-spin mr-1"></i>Loading bookmarked questions...</div>`;
    try {
      const res = await App.apiFetch('/api/tests/bookmarks');
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error);
      this.bookmarksCache = data.bookmarks || [];

      const sel = document.getElementById('bm-subject-filter');
      if (sel) {
        const cur = sel.value;
        const subjects = Array.from(new Set(this.bookmarksCache.map(b => b.subject).filter(Boolean)));
        sel.innerHTML = `<option value="">All Subjects</option>` + subjects.map(s => `<option value="${this.escHtml(s)}">${this.escHtml(s)}</option>`).join('');
        sel.value = subjects.includes(cur) ? cur : '';
      }
      this.renderBookmarks();
    } catch (err) {
      container.innerHTML = `<div class="py-8 text-center text-red-500 text-xs">${this.escHtml(err.message)}</div>`;
    }
  },

  renderBookmarks() {
    const container = document.getElementById('student-bookmarks-list');
    if (!container) return;
    const subFilter = document.getElementById('bm-subject-filter')?.value || '';
    const wrongOnly = !!document.getElementById('bm-wrong-only')?.checked;

    const filtered = (this.bookmarksCache || []).filter(b => {
      if (subFilter && b.subject !== subFilter) return false;
      if (wrongOnly) {
        if (!b.userResponse || String(b.userResponse).trim().toUpperCase() === String(b.officialAnswer).trim().toUpperCase()) {
          return false;
        }
      }
      return true;
    });

    if (filtered.length === 0) {
      container.innerHTML = `<div class="py-10 text-center text-slate-400 text-xs">No bookmarked questions yet. Bookmark questions inside Rewatch or Personal Analysis!</div>`;
      return;
    }

    container.innerHTML = filtered.map(b => `
      <div class="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[11px]">★ Q.${this.escHtml(b.qNum)}</span>
            <span class="px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-semibold text-[10px]">${this.escHtml(b.subject || 'General')}</span>
            <span class="text-xs font-bold text-slate-800">${this.escHtml(b.testTitle || 'CBT Paper')}</span>
          </div>
          <div class="flex items-center gap-1.5">
            <button type="button" onclick="StudentModule.viewBookmarkQuestion('${this.escHtml(b.testId)}','${this.escHtml(b.qNum)}','${this.escHtml(b.testTitle)}','${this.escHtml(b.userResponse)}','${this.escHtml(b.officialAnswer)}')" class="px-2.5 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-[11px] font-bold">View Question</button>
            <button type="button" onclick="StudentModule.deleteBookmark('${this.escHtml(b.id)}')" class="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg text-[11px] font-bold">Remove</button>
          </div>
        </div>
        ${b.qText ? `<p class="text-xs text-slate-700 leading-relaxed">${this.escHtml(b.qText)}</p>` : ''}
        <div class="flex flex-wrap gap-4 text-[11px] font-mono pt-1">
          <span>Your Answer: <strong class="text-red-600">${this.escHtml(b.userResponse || 'Unattempted')}</strong></span>
          <span>Official Key: <strong class="text-emerald-700">${this.escHtml(b.officialAnswer || '--')}</strong></span>
        </div>
      </div>
    `).join('');
  },

  async viewBookmarkQuestion(testId, qNum, testTitle, userResp, officialAns) {
    const modal = document.getElementById('modal-bookmark-question');
    const body = document.getElementById('bmq-body');
    if (!modal || !body) return;
    document.getElementById('bmq-title').innerText = `${testTitle} — Question ${qNum}`;
    document.getElementById('bmq-meta').innerText = 'Loading full question & figure...';
    body.innerHTML = `<div class="py-8 text-center text-slate-400"><i class="fa-solid fa-spinner fa-spin mr-1"></i>Loading question...</div>`;
    modal.classList.remove('hidden');

    try {
      const res = await App.apiFetch(`/api/tests/${testId}/question/${qNum}`);
      const data = await App.safeJson(res);
      if (!res.ok || !data.question) throw new Error(data.error || 'Question unavailable');
      const q = data.question;
      document.getElementById('bmq-meta').innerText = `${q.subject} • ${q.type}`;
      body.innerHTML = `
        <div class="text-sm text-slate-900 font-medium leading-relaxed">${this.escHtml(q.text)}</div>
        ${q.qImg ? `<div class="bg-slate-50 border border-slate-200 rounded-xl p-3 text-center"><img src="${q.qImg}" alt="Question Diagram" class="max-h-72 mx-auto rounded object-contain" /></div>` : ''}
        ${Array.isArray(q.options) && q.options.length ? `<div class="space-y-1.5">${q.options.map((o, i) => `<div class="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs"><strong>(${i + 1})</strong> ${this.escHtml(typeof o === 'object' ? (o.text || JSON.stringify(o)) : o)}</div>`).join('')}</div>` : ''}
        <div class="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-wrap gap-6 font-mono text-xs">
          <span>Your Answer: <strong class="text-red-600">${this.escHtml(userResp || 'Unattempted')}</strong></span>
          <span>Official Answer Key: <strong class="text-emerald-800">${this.escHtml(q.answer || officialAns)}</strong></span>
        </div>
      `;
    } catch (err) {
      body.innerHTML = `<div class="py-6 text-center text-red-500">${this.escHtml(err.message)}</div>`;
    }
  },

  async deleteBookmark(id) {
    try {
      const res = await App.apiFetch(`/api/tests/bookmarks/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Delete failed');
      this.bookmarksCache = this.bookmarksCache.filter(b => b.id !== id);
      this.renderBookmarks();
      App.toast('Removed from Mistake Notebook', 'info');
    } catch (e) {
      App.toast(e.message, 'error');
    }
  }
};

window.addEventListener('DOMContentLoaded', () => {
  window.StudentModule.init();
});
