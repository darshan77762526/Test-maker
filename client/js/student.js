/**
 * Student Examination Catalog, History, Personal Analysis & Mistake Notebook Controller
 */
window.StudentModule = {
  analysisCache: null,
  bookmarksCache: [],
  activeErrorTagFilter: '',
  charts: { trend: null, subject: null, errors: null },

  escHtml(str) {
    return typeof window.escapeHtml === 'function'
      ? window.escapeHtml(str)
      : String(str ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
  },

  safeImgSrc(url) {
    const raw = String(url ?? '').trim();
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(raw)) return raw;
    if (/^https?:\/\/[^\s"'<>]+$/i.test(raw)) return raw;
    return '';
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
        if (target === 'student-tab-progress') this.loadProgressAnalytics();
        if (target === 'student-tab-bookmarks') this.loadBookmarks();
        if (target === 'student-tab-requests') this.loadRequests();
      });
    });
  },

  bindButtons() {
    document.getElementById('btn-refresh-tests')?.addEventListener('click', () => this.loadCatalog());
    document.getElementById('btn-refresh-history')?.addEventListener('click', () => this.loadAttempts());
    document.getElementById('btn-refresh-progress')?.addEventListener('click', () => this.loadProgressAnalytics());
    document.getElementById('btn-refresh-bookmarks')?.addEventListener('click', () => this.loadBookmarks());
    document.getElementById('btn-launch-mistake-cbt')?.addEventListener('click', () => this.launchMistakeMiniCbt());
    document.getElementById('btn-refresh-requests')?.addEventListener('click', () => this.loadRequests());
    document.getElementById('bm-subject-filter')?.addEventListener('change', () => this.renderBookmarks());
    document.getElementById('bm-wrong-only')?.addEventListener('change', () => this.renderBookmarks());
    document.getElementById('bm-error-tag-filters')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.bm-tag-pill');
      if (!btn) return;
      this.activeErrorTagFilter = btn.getAttribute('data-error-tag') || '';
      document.querySelectorAll('#bm-error-tag-filters .bm-tag-pill').forEach(p => {
        const isSel = (p.getAttribute('data-error-tag') || '') === this.activeErrorTagFilter;
        p.className = isSel
          ? 'bm-tag-pill px-2.5 py-1 rounded-full font-bold bg-sky-600 text-white cursor-pointer'
          : 'bm-tag-pill px-2.5 py-1 rounded-full font-bold bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 cursor-pointer';
      });
      this.renderBookmarks();
    });

    document.getElementById('req-pdf-file')?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      const lbl = document.getElementById('req-pdf-name');
      if (lbl) lbl.innerText = f ? `${f.name} (${(f.size / 1024 / 1024).toFixed(2)} MB)` : 'No PDF selected yet';
    });
    document.getElementById('form-custom-pdf-request')?.addEventListener('submit', (e) => this.submitPdfRequest(e));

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

      const privateBadge = test.isPrivateForCandidate
        ? `<span class="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold"><i class="fa-solid fa-user-lock mr-1"></i>Personal Test</span>`
        : '';

      const strictBadge = test.tabSwitchLimit > 0
        ? `<span class="px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold">Max ${escapeHtml(test.tabSwitchLimit)} Tab Switches</span>`
        : '';

      const practiceBadge = test.practiceMode
        ? `<span class="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold"><i class="fa-solid fa-lightbulb mr-1"></i>Practice Mode</span>`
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
            <button type="button" data-test-id="${escapeHtml(test.id)}" onclick="App.launchTestWindow(this.getAttribute('data-test-id'), true)" class="py-2 bg-amber-500 hover:bg-amber-600 text-slate-900 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-sm text-center cursor-pointer">
              <i class="fa-solid fa-rotate-right"></i>
              <span>Retake</span>
            </button>
          `;
        }

        actionSection = `
          <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-[10px] font-bold text-emerald-700 uppercase tracking-wider">Completed Attempt</span>
              <span class="text-xs font-extrabold ${test.userScore >= 0 ? 'text-emerald-700' : 'text-red-600'}">Score: ${test.userScore !== null ? escapeHtml(test.userScore) : 0}</span>
            </div>
            <div class="grid grid-cols-2 gap-2 pt-1">
              <button type="button" data-test-id="${escapeHtml(test.id)}" onclick="App.launchTestWindow(this.getAttribute('data-test-id'), false)" class="py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-sm text-center cursor-pointer">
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
          <button type="button" data-test-id="${escapeHtml(test.id)}" onclick="App.launchTestWindow(this.getAttribute('data-test-id'), false)" class="w-full py-2.5 bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs rounded-xl shadow-sm transition flex items-center justify-center gap-2 cursor-pointer">
            <span>Enter CBT Examination</span>
            <i class="fa-solid fa-arrow-right"></i>
          </button>
        `;
      }

      return `
        <div class="bg-white rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition overflow-hidden flex flex-col justify-between p-5 space-y-4">
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 uppercase">${escapeHtml(test.testCode)}</span>
              <div class="flex items-center gap-2">
                ${windowBadge}
                <span class="text-[11px] text-slate-500 font-medium"><i class="fa-regular fa-clock mr-1 text-slate-400"></i>${escapeHtml(test.durationMinutes)} Mins (${escapeHtml(durationHours)}h)</span>
              </div>
            </div>
            <h4 class="font-bold text-base text-slate-900 leading-snug">${escapeHtml(test.title)}</h4>
            <p class="text-xs text-slate-500 line-clamp-2">${escapeHtml(test.description || 'Official Computer Based Test')}</p>
            <div class="flex flex-wrap gap-1.5 pt-1">
              ${subjectBadges}
              <span class="px-2 py-0.5 rounded bg-slate-50 text-slate-600 border border-slate-200 text-[11px] font-medium">${escapeHtml(test.totalQuestions)} Questions</span>
              ${batchBadge}
              ${privateBadge}
              ${practiceBadge}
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
              <div class="font-bold text-slate-900">${escapeHtml(a.testTitle)}</div>
              <div class="text-[11px] font-mono text-slate-500">${escapeHtml(a.testCode)}</div>
            </td>
            <td class="py-3 px-4 text-center font-extrabold text-sm ${a.totalScore >= 0 ? 'text-emerald-700' : 'text-red-600'}">
              ${escapeHtml(a.totalScore)} <span class="text-slate-400 font-normal text-[11px]">/ ${escapeHtml(a.maxMarks)}</span>
            </td>
            <td class="py-3 px-4 text-center font-bold text-slate-700">${escapeHtml(a.accuracy)}%</td>
            <td class="py-3 px-4 text-center text-[11px]">
              <span class="text-emerald-700 font-bold">${escapeHtml(a.correct)}</span> / 
              <span class="text-red-600 font-bold">${escapeHtml(a.incorrect)}</span> / 
              <span class="text-slate-400">${escapeHtml(a.unattempted)}</span>
            </td>
            <td class="py-3 px-4 text-center text-slate-600 font-mono text-xs">${timeMins}m</td>
            <td class="py-3 px-4 text-slate-500 text-xs">${escapeHtml(new Date(a.submittedAt).toLocaleDateString())} ${escapeHtml(new Date(a.submittedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</td>
            <td class="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
              <button type="button" data-sub-id="${escapeHtml(a.id)}" onclick="StudentModule.openAnalysisModal(this.getAttribute('data-sub-id'))" class="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-[11px] rounded transition cursor-pointer">
                <i class="fa-solid fa-chart-pie"></i>
                <span>Analysis</span>
              </button>
              <button type="button" data-test-id="${escapeHtml(a.testId)}" onclick="App.launchTestWindow(this.getAttribute('data-test-id'), false)" class="inline-flex items-center gap-1 px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 font-bold text-[11px] rounded transition cursor-pointer">
                <i class="fa-solid fa-eye"></i>
                <span>Rewatch</span>
              </button>
              <button type="button" data-test-id="${escapeHtml(a.testId)}" onclick="App.launchTestWindow(this.getAttribute('data-test-id'), true)" class="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold text-[11px] rounded transition cursor-pointer">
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
            <span class="font-extrabold text-slate-900">Q.${escapeHtml(r.num)}</span>
            <span class="px-2 py-0.5 rounded bg-sky-50 text-sky-700 font-semibold text-[10px]">${escapeHtml(r.subject)}</span>
            ${tagBadge(r.behavior)}
            <span class="font-mono text-[11px] text-slate-600">You: <strong>${escapeHtml(r.response || '--')}</strong> • Key: <strong class="text-emerald-700">${escapeHtml(r.officialAnswer)}</strong></span>
          </div>
          <div class="flex items-center gap-2">
            <span class="font-mono text-slate-500 text-[11px]">${escapeHtml(r.timeSec)}s</span>
            <span class="font-bold text-[11px] ${r.marks > 0 ? 'text-emerald-700' : r.marks < 0 ? 'text-red-600' : 'text-slate-400'}">${r.marks > 0 ? '+' + escapeHtml(r.marks) : escapeHtml(r.marks)}</span>
            <button type="button" data-qnum="${escapeHtml(r.num)}" onclick="StudentModule.toggleBookmarkByQNum(this.getAttribute('data-qnum'), this)" class="px-2 py-1 rounded border text-[11px] font-bold ${isBm ? 'bg-amber-100 border-amber-300 text-amber-900' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'}">${isBm ? '★ Saved' : '☆ Save'}</button>
          </div>
        </div>
      `;
    }).join('');
  },

  toggleBookmarkByQNum(qNum, btnEl) {
    if (!this.analysisCache || !this.analysisCache.attempt) return;
    const rows = this.analysisCache.questionBreakdown || [];
    const r = rows.find(item => String(item.num) === String(qNum));
    if (!r) return;
    const { testId, testTitle } = this.analysisCache.attempt;
    return this.toggleBookmarkFromAnalysis(testId, testTitle, r.num, r.subject, r.type, r.response || '', r.officialAnswer || '', btnEl);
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

  getErrorTagBadgeHtml(tag) {
    const t = String(tag || '').trim();
    if (!t) return '';
    const palette = {
      'Silly Mistake': 'bg-amber-100 text-amber-800 border-amber-300',
      'Concept Gap': 'bg-red-100 text-red-800 border-red-300',
      'Formula Forgot': 'bg-purple-100 text-purple-800 border-purple-300',
      'Time Pressure': 'bg-orange-100 text-orange-800 border-orange-300',
      'Calculation Error': 'bg-rose-100 text-rose-800 border-rose-300'
    };
    const cls = palette[t] || 'bg-slate-100 text-slate-700 border-slate-300';
    return `<span class="px-2 py-0.5 rounded border font-bold text-[10px] ${cls}">${escapeHtml(t)}</span>`;
  },

  renderBookmarks() {
    const container = document.getElementById('student-bookmarks-list');
    if (!container) return;
    const subFilter = document.getElementById('bm-subject-filter')?.value || '';
    const wrongOnly = !!document.getElementById('bm-wrong-only')?.checked;
    const tagFilter = this.activeErrorTagFilter || '';

    const filtered = (this.bookmarksCache || []).filter(b => {
      if (subFilter && b.subject !== subFilter) return false;
      if (tagFilter && String(b.errorTag || '').trim() !== tagFilter) return false;
      if (wrongOnly) {
        if (!b.userResponse || String(b.userResponse).trim().toUpperCase() === String(b.officialAnswer).trim().toUpperCase()) {
          return false;
        }
      }
      return true;
    });

    if (filtered.length === 0) {
      container.innerHTML = `<div class="py-10 text-center text-slate-400 text-xs">No bookmarked questions match the selected filters. Bookmark or tag questions inside Rewatch or Personal Analysis!</div>`;
      return;
    }

    container.innerHTML = filtered.map(b => `
      <div class="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[11px]">★ Q.${escapeHtml(b.qNum)}</span>
            <span class="px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-semibold text-[10px]">${escapeHtml(b.subject || 'General')}</span>
            ${this.getErrorTagBadgeHtml(b.errorTag)}
            <span class="text-xs font-bold text-slate-800">${escapeHtml(b.testTitle || 'CBT Paper')}</span>
          </div>
          <div class="flex items-center gap-1.5">
            <button type="button" data-bm-id="${escapeHtml(b.id)}" onclick="StudentModule.openBookmarkById(this.getAttribute('data-bm-id'))" class="px-2.5 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-[11px] font-bold">View Question</button>
            <button type="button" data-bm-id="${escapeHtml(b.id)}" onclick="StudentModule.deleteBookmark(this.getAttribute('data-bm-id'))" class="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg text-[11px] font-bold">Remove</button>
          </div>
        </div>
        ${b.qText ? `<p class="text-xs text-slate-700 leading-relaxed">${escapeHtml(b.qText)}</p>` : ''}
        <div class="flex flex-wrap gap-4 text-[11px] font-mono pt-1">
          <span>Your Answer: <strong class="text-red-600">${escapeHtml(b.userResponse || 'Unattempted')}</strong></span>
          <span>Official Key: <strong class="text-emerald-700">${escapeHtml(b.officialAnswer || '--')}</strong></span>
        </div>
      </div>
    `).join('');
  },

  openBookmarkById(bmId) {
    const b = (this.bookmarksCache || []).find(item => String(item.id) === String(bmId));
    if (!b) return;
    return this.viewBookmarkQuestion(b.testId, b.qNum, b.testTitle, b.userResponse, b.officialAnswer);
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
      const res = await App.apiFetch(`/api/tests/${encodeURIComponent(testId)}/question/${encodeURIComponent(qNum)}`);
      const data = await App.safeJson(res);
      if (!res.ok || !data.question) throw new Error(data.error || 'Question unavailable');
      const q = data.question;
      const safeQImg = this.safeImgSrc(q.qImg);
      const safeSolImg = this.safeImgSrc(q.solImg);
      document.getElementById('bmq-meta').innerText = `${q.subject} • ${q.type}`;
      body.innerHTML = `
        <div class="text-sm text-slate-900 font-medium leading-relaxed">${escapeHtml(q.text)}</div>
        ${safeQImg ? `<div class="bg-slate-50 border border-slate-200 rounded-xl p-3 text-center"><img src="${escapeHtml(safeQImg)}" alt="Question Diagram" class="max-h-72 mx-auto rounded object-contain" /></div>` : ''}
        ${Array.isArray(q.options) && q.options.length ? `<div class="space-y-1.5">${q.options.map((o, i) => `<div class="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs"><strong>(${i + 1})</strong> ${escapeHtml(typeof o === 'object' ? (o.text || JSON.stringify(o)) : o)}</div>`).join('')}</div>` : ''}
        <div class="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-wrap gap-6 font-mono text-xs">
          <span>Your Answer: <strong class="text-red-600">${escapeHtml(userResp || 'Unattempted')}</strong></span>
          <span>Official Answer Key: <strong class="text-emerald-800">${escapeHtml(q.answer || officialAns)}</strong></span>
        </div>
        ${q.solution ? `<div class="bg-sky-50 border border-sky-200 rounded-xl p-3 text-xs text-slate-800"><div class="font-bold text-sky-900 uppercase mb-1">Verified Solution</div><div>${escapeHtml(String(q.solution).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())}</div></div>` : ''}
        ${safeSolImg ? `<div class="bg-sky-50 border border-sky-200 rounded-xl p-3 space-y-1"><div class="text-[11px] font-bold text-sky-900 uppercase">Solution</div><img src="${escapeHtml(safeSolImg)}" alt="Solution Diagram" class="max-h-72 mx-auto rounded object-contain" /></div>` : ''}
      `;
    } catch (err) {
      body.innerHTML = `<div class="py-6 text-center text-red-500">${escapeHtml(err.message)}</div>`;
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
  },

  async launchMistakeMiniCbt() {
    if (!App.token) {
      App.toast('Please sign in first.', 'error');
      return;
    }
    const subject = document.getElementById('bm-subject-filter')?.value || '';
    const errorTag = this.activeErrorTagFilter || '';
    const btn = document.getElementById('btn-launch-mistake-cbt');
    const win = window.open('about:blank', '_blank');

    if (btn) btn.disabled = true;
    try {
      const res = await App.apiFetch('/api/tests/mistake-cbt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject, errorTag, limit: 20 })
      });
      if (!res.ok) {
        const errData = await App.safeJson(res);
        throw new Error(errData.error || 'Could not generate Mistake Mini-CBT');
      }
      const html = await res.text();
      if (win && !win.closed) {
        win.document.open();
        win.document.write(html);
        win.document.close();
      } else {
        const blobUrl = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
        window.location.href = blobUrl;
      }
    } catch (err) {
      if (win && !win.closed) win.close();
      App.toast(err.message || 'Mini-CBT launch failed', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async loadProgressAnalytics() {
    try {
      const res = await App.apiFetch('/api/tests/my-analytics');
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load analytics');

      const sum = data.summary || {};
      const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.innerText = String(val);
      };
      setTxt('prog-kpi-tests', sum.totalAttempts || 0);
      setTxt('prog-kpi-score', `${sum.avgScorePct || 0}%`);
      setTxt('prog-kpi-acc', `${sum.avgAccuracyPct || 0}%`);
      setTxt('prog-kpi-bookmarks', sum.totalBookmarks || 0);

      this.renderProgressCharts(data);
    } catch (err) {
      App.toast(err.message || 'Failed to load progress charts', 'error');
    }
  },

  renderProgressCharts(data) {
    const timeline = data.timeline || [];
    const subAvgs = data.subjectAverages || [];
    const tagCounts = data.errorTagCounts || {};

    document.getElementById('prog-trend-empty')?.classList.toggle('hidden', timeline.length > 0);
    document.getElementById('prog-subject-empty')?.classList.toggle('hidden', subAvgs.length > 0);
    const totalTagged = Object.values(tagCounts).reduce((a, b) => a + (Number(b) || 0), 0);
    document.getElementById('prog-error-empty')?.classList.toggle('hidden', totalTagged > 0);

    if (typeof Chart === 'undefined') return;

    ['trend', 'subject', 'errors'].forEach(k => {
      if (this.charts[k]) {
        try { this.charts[k].destroy(); } catch (e) {}
        this.charts[k] = null;
      }
    });

    const trendCanvas = document.getElementById('chart-progress-trend');
    if (trendCanvas) {
      const ctx = trendCanvas.getContext('2d');
      this.charts.trend = new Chart(ctx, {
        type: 'line',
        data: {
          labels: timeline.map((t, idx) => `${(t.testTitle || 'Test').slice(0, 18)} (#${idx + 1})`),
          datasets: [
            {
              label: 'Score %',
              data: timeline.map(t => t.scorePct),
              borderColor: '#0284c7',
              backgroundColor: 'rgba(2, 132, 199, 0.14)',
              fill: true,
              tension: 0.3
            },
            {
              label: 'Accuracy %',
              data: timeline.map(t => t.accuracy),
              borderColor: '#10b981',
              backgroundColor: 'rgba(16, 185, 129, 0.12)',
              fill: false,
              tension: 0.3
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: { y: { min: 0, max: 100 } }
        }
      });
    }

    const subCanvas = document.getElementById('chart-subject-bars');
    if (subCanvas) {
      const ctx = subCanvas.getContext('2d');
      this.charts.subject = new Chart(ctx, {
        type: 'bar',
        data: {
          labels: subAvgs.map(s => s.subject),
          datasets: [
            {
              label: 'Avg Accuracy %',
              data: subAvgs.map(s => s.avgAccuracyPct),
              backgroundColor: '#10b981'
            },
            {
              label: 'Avg Score %',
              data: subAvgs.map(s => s.avgScorePct),
              backgroundColor: '#0284c7'
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: { y: { min: 0, max: 100 } }
        }
      });
    }

    const errCanvas = document.getElementById('chart-error-doughnut');
    if (errCanvas) {
      const ctx = errCanvas.getContext('2d');
      const tagLabels = Object.keys(tagCounts);
      this.charts.errors = new Chart(ctx, {
        type: 'doughnut',
        data: {
          labels: tagLabels,
          datasets: [{
            data: tagLabels.map(k => Number(tagCounts[k]) || 0),
            backgroundColor: ['#f59e0b', '#ef4444', '#8b5cf6', '#f97316', '#e11d48']
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' } }
        }
      });
    }
  },

  async readFileAsBase64(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    const sliceSize = 32768;
    for (let i = 0; i < bytes.length; i += sliceSize) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + sliceSize));
    }
    return btoa(bin);
  },

  setReqProgress(visible, label = '', pct = 0) {
    const box = document.getElementById('req-progress-box');
    const lbl = document.getElementById('req-progress-label');
    const pctEl = document.getElementById('req-progress-pct');
    const bar = document.getElementById('req-progress-bar');
    if (!box) return;
    if (!visible) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    if (lbl) lbl.innerText = label;
    if (pctEl) pctEl.innerText = `${pct}%`;
    if (bar) bar.style.width = `${pct}%`;
  },

  async loadRequests() {
    const listEl = document.getElementById('student-requests-list');
    const badgeEl = document.getElementById('req-quota-badge');
    const btnEl = document.getElementById('btn-submit-pdf-request');
    if (!listEl) return;
    listEl.innerHTML = `<div class="py-8 text-center text-slate-400 text-xs"><i class="fa-solid fa-spinner fa-spin mr-1"></i>Loading your requests...</div>`;

    try {
      const res = await App.apiFetch('/api/tests/requests');
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load requests');

      const rem = data.remainingToday ?? 3;
      const limit = data.dailyLimit ?? 3;
      if (badgeEl) {
        badgeEl.innerText = `${rem} / ${limit} Left Today`;
        badgeEl.className = rem > 0
          ? 'px-2.5 py-1 rounded-full bg-sky-50 text-sky-800 border border-sky-200 font-extrabold text-[11px] whitespace-nowrap'
          : 'px-2.5 py-1 rounded-full bg-red-50 text-red-700 border border-red-200 font-extrabold text-[11px] whitespace-nowrap';
      }
      if (btnEl) btnEl.disabled = rem <= 0;

      const list = data.requests || [];
      if (list.length === 0) {
        listEl.innerHTML = `<div class="py-10 text-center text-slate-400 text-xs">You have not sent any custom PDF test requests yet.</div>`;
        return;
      }

      listEl.innerHTML = list.map(r => {
        const st = String(r.status || 'PENDING').toUpperCase();
        let pill = `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">Pending Review</span>`;
        if (st === 'PUBLISHED') pill = `<span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">Ready &amp; Assigned</span>`;
        else if (st === 'REJECTED') pill = `<span class="px-2 py-0.5 rounded bg-red-100 text-red-700 font-bold text-[10px]">Declined</span>`;

        const launchBtn = (st === 'PUBLISHED' && r.published_test_id)
          ? `<button type="button" data-test-id="${escapeHtml(r.published_test_id)}" onclick="App.launchTestWindow(this.getAttribute('data-test-id'), false)" class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold">Start Custom Test →</button>`
          : '';

        const sizeMb = r.file_size ? `${(r.file_size / 1024 / 1024).toFixed(2)} MB` : '';
        return `
          <div class="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-2 text-xs">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2 flex-wrap">
                ${pill}
                <span class="font-bold text-slate-900">${this.escHtml(r.preferred_title || r.file_name)}</span>
                ${sizeMb ? `<span class="text-[10px] text-slate-500 font-mono">(${sizeMb})</span>` : ''}
              </div>
              <span class="text-[10px] text-slate-400">${new Date(r.created_at).toLocaleDateString()} ${new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <div class="text-[11px] text-slate-700 bg-white border border-slate-200 rounded-lg p-2.5">${this.escHtml(r.note)}</div>
            ${r.admin_note ? `<div class="text-[11px] text-sky-900 bg-sky-50 border border-sky-200 rounded-lg p-2"><strong>Admin Note:</strong> ${this.escHtml(r.admin_note)}</div>` : ''}
            ${launchBtn ? `<div class="pt-1 flex justify-end">${launchBtn}</div>` : ''}
          </div>
        `;
      }).join('');
    } catch (err) {
      listEl.innerHTML = `<div class="py-8 text-center text-red-500 text-xs">${this.escHtml(err.message)}</div>`;
    }
  },

  async submitPdfRequest(e) {
    e.preventDefault();
    const fileInput = document.getElementById('req-pdf-file');
    const file = fileInput?.files?.[0];
    const note = document.getElementById('req-note')?.value.trim();
    const preferredTitle = document.getElementById('req-title')?.value.trim() || '';
    const preferredDuration = document.getElementById('req-duration')?.value.trim() || '';

    if (!file) { App.toast('Please attach a PDF file.', 'error'); return; }
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      App.toast('Only .pdf files are supported.', 'error'); return;
    }
    if (file.size > 20 * 1024 * 1024) { App.toast('PDF exceeds 20 MB maximum limit.', 'error'); return; }
    if (!note || note.length < 3) { App.toast('Please enter instructions explaining how you want this test made.', 'error'); return; }

    const btn = document.getElementById('btn-submit-pdf-request');
    btn.disabled = true;
    this.setReqProgress(true, 'Reading PDF...', 15);

    try {
      const pdfBase64 = await this.readFileAsBase64(file);
      let resData = null;

      if (pdfBase64.length <= 1600000) {
        this.setReqProgress(true, 'Sending PDF & instructions to Admin...', 65);
        const res = await App.apiFetch('/api/tests/requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileName: file.name, pdfBase64, note, preferredTitle, preferredDuration })
        });
        resData = await App.safeJson(res);
        if (!res.ok) throw new Error(resData.error || 'Failed to submit PDF');
      } else {
        const chunkSize = 1200000;
        const totalChunks = Math.ceil(pdfBase64.length / chunkSize);
        const uploadId = 'req_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
        for (let i = 0; i < totalChunks; i++) {
          const pct = 25 + Math.round(((i + 1) / totalChunks) * 60);
          this.setReqProgress(true, `Uploading PDF part ${i + 1} of ${totalChunks}...`, pct);
          const cRes = await App.apiFetch('/api/tests/requests/chunk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uploadId, chunkIndex: i, totalChunks, data: pdfBase64.slice(i * chunkSize, (i + 1) * chunkSize) })
          });
          const cJson = await App.safeJson(cRes);
          if (!cRes.ok) throw new Error(cJson.error || `Chunk ${i + 1} failed`);
        }
        this.setReqProgress(true, 'Finalizing custom request...', 92);
        const fRes = await App.apiFetch('/api/tests/requests/finalize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId, totalChunks, fileName: file.name, note, preferredTitle, preferredDuration })
        });
        resData = await App.safeJson(fRes);
        if (!fRes.ok) throw new Error(resData.error || 'Finalize failed');
      }

      this.setReqProgress(true, 'Submitted!', 100);
      App.toast(resData.message || 'PDF sent to Admin!', 'success');
      document.getElementById('form-custom-pdf-request')?.reset();
      const lbl = document.getElementById('req-pdf-name');
      if (lbl) lbl.innerText = 'No PDF selected yet';
      await this.loadRequests();
    } catch (err) {
      App.toast(err.message || 'Upload failed', 'error');
    } finally {
      this.setReqProgress(false);
      btn.disabled = false;
    }
  }
};

window.addEventListener('DOMContentLoaded', () => {
  window.StudentModule.init();
});
