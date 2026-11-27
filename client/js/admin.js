/**
 * Admin Console Controller:
 * Live Sessions, Device Auditing, Test Uploading, Results Analytics,
 * Proctoring Snapshots & Emergency Broadcast Errata Dispatcher
 */
window.AdminModule = {
  activeSessionsInterval: null,
  selectedUploadFile: null,
  testsCache: [],
  studentsCache: [],
  requestsCache: [],

  init() {
    this.bindTabs();
    this.bindUploadForm();
    this.bindModal();
    this.bindButtons();
    this.bindBroadcast();
  },

  bindTabs() {
    const tabBtns = document.querySelectorAll('.admin-tab-btn');
    tabBtns.forEach(btn => {
      btn.addEventListener('click', (e) => {
        const target = btn.getAttribute('data-target');
        tabBtns.forEach(b => {
          b.classList.remove('active', 'text-sky-600', 'border-sky-600');
          b.classList.add('text-slate-600', 'border-transparent');
        });
        btn.classList.add('active', 'text-sky-600', 'border-sky-600');
        btn.classList.remove('text-slate-600', 'border-transparent');

        document.querySelectorAll('.admin-tab-content').forEach(c => c.classList.add('hidden'));
        document.getElementById(target)?.classList.remove('hidden');

        // Trigger tab specific loads
        if (target === 'admin-tab-sessions') this.loadSessions();
        if (target === 'admin-tab-results') this.loadResults();
        if (target === 'admin-tab-tests') this.loadTests();
        if (target === 'admin-tab-students') this.loadStudents();
        if (target === 'admin-tab-requests') this.loadRequests();
        if (target === 'admin-tab-broadcast') this.loadBroadcast();
      });
    });
  },

  bindButtons() {
    document.getElementById('btn-refresh-sessions')?.addEventListener('click', () => this.loadSessions());
    document.getElementById('btn-refresh-results')?.addEventListener('click', () => this.loadResults());
    document.getElementById('btn-refresh-students')?.addEventListener('click', () => this.loadStudents());
    document.getElementById('btn-refresh-admin-requests')?.addEventListener('click', () => this.loadRequests());
    document.getElementById('btn-clear-fulfill')?.addEventListener('click', () => {
      document.getElementById('upload-fulfilled-request-id').value = '';
      document.getElementById('upload-target-emails').value = '';
      document.getElementById('upload-fulfill-banner')?.classList.add('hidden');
    });
    document.getElementById('admin-student-search')?.addEventListener('input', (e) => this.renderStudents(e.target.value));
    document.getElementById('admin-toggle-cheat-proof')?.addEventListener('change', (e) => this.toggleCheatProofPopup(e.target.checked));

    document.getElementById('btn-admin-export-csv')?.addEventListener('click', async () => {
      try {
        const res = await fetch('/api/admin/export/csv', {
          headers: { 'Authorization': 'Bearer ' + App.token }
        });
        if (!res.ok) throw new Error('Failed to export CSV');
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'CBT_Exam_Results.csv';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } catch (err) {
        App.toast(err.message || 'CSV export failed', 'error');
      }
    });
  },

  readMarkingScheme(prefix) {
    const tpl = document.getElementById(`${prefix}-marking-template`)?.value || 'jee_main';
    if (tpl !== 'custom') return { template: tpl };
    const p = prefix === 'upload-marking' || prefix === 'upload' ? 'up' : 'ed';
    return {
      template: 'custom',
      label: 'Custom Scheme',
      mcqCorrect: Number(document.getElementById(`${p}-mcq-pos`)?.value ?? 4),
      mcqWrong: Number(document.getElementById(`${p}-mcq-neg`)?.value ?? -1),
      numCorrect: Number(document.getElementById(`${p}-num-pos`)?.value ?? 4),
      numWrong: Number(document.getElementById(`${p}-num-neg`)?.value ?? -1)
    };
  },

  readUploadBatches() {
    const checked = Array.from(document.querySelectorAll('input[name="uploadBatchChk"]:checked')).map(el => el.value);
    const extraRaw = document.getElementById('upload-custom-batches')?.value || '';
    const extras = extraRaw.split(',').map(x => x.trim()).filter(Boolean);
    return Array.from(new Set([...checked, ...extras]));
  },

  bindModal() {
    const closeBtn = document.getElementById('btn-close-result-modal');
    const dismissBtn = document.getElementById('btn-dismiss-modal');
    const modal = document.getElementById('modal-result-detail');
    const closeModal = () => modal?.classList.add('hidden');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    if (dismissBtn) dismissBtn.addEventListener('click', closeModal);

    const editModal = document.getElementById('modal-edit-test');
    const closeEdit = () => editModal?.classList.add('hidden');
    document.getElementById('btn-close-edit-test')?.addEventListener('click', closeEdit);
    document.getElementById('btn-cancel-edit-test')?.addEventListener('click', closeEdit);
    document.getElementById('btn-close-leaderboard')?.addEventListener('click', () => {
      document.getElementById('modal-leaderboard')?.classList.add('hidden');
    });

    const keyOvModal = document.getElementById('modal-key-override');
    const closeKeyOv = () => keyOvModal?.classList.add('hidden');
    document.getElementById('btn-close-keyov')?.addEventListener('click', closeKeyOv);
    document.getElementById('btn-cancel-keyov')?.addEventListener('click', closeKeyOv);
    document.getElementById('btn-save-regrade')?.addEventListener('click', () => this.submitKeyOverridesRegrade());

    document.getElementById('upload-marking-template')?.addEventListener('change', (e) => {
      document.getElementById('upload-custom-marking-box')?.classList.toggle('hidden', e.target.value !== 'custom');
    });
    document.getElementById('edit-test-marking-template')?.addEventListener('change', (e) => {
      document.getElementById('edit-custom-marking-box')?.classList.toggle('hidden', e.target.value !== 'custom');
    });

    const editForm = document.getElementById('form-edit-test');
    if (editForm) {
      editForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const testId = document.getElementById('edit-test-id').value;
        const title = document.getElementById('edit-test-title').value.trim();
        const durationMinutes = document.getElementById('edit-test-duration').value.trim();
        const isActive = document.getElementById('edit-test-active').value === '1';
        const allowRetake = document.getElementById('edit-test-retake').checked;
        const practiceMode = Boolean(document.getElementById('edit-test-practice-mode')?.checked);
        const tabSwitchLimit = Number(document.getElementById('edit-test-tab-limit')?.value || 0);
        const markingScheme = this.readMarkingScheme('edit-test');
        const targetBatches = (document.getElementById('edit-test-batches')?.value || '')
          .split(',').map(x => x.trim()).filter(Boolean);
        const targetEmails = (document.getElementById('edit-test-emails')?.value || '')
          .split(/[,;\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
        const wStartRaw = document.getElementById('edit-test-wstart').value;
        const wEndRaw = document.getElementById('edit-test-wend').value;
        const toIso = (val) => {
          if (!val) return '';
          const d = new Date(val);
          return isNaN(d.getTime()) ? val : d.toISOString();
        };

        const btn = document.getElementById('btn-save-edit-test');
        btn.disabled = true;
        try {
          const res = await fetch(`/api/admin/tests/${testId}`, {
            method: 'PATCH',
            headers: {
              'Authorization': 'Bearer ' + App.token,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              title,
              durationMinutes,
              isActive,
              allowRetake,
              practiceMode,
              markingScheme,
              targetBatches,
              targetEmails,
              tabSwitchLimit,
              windowStart: toIso(wStartRaw),
              windowEnd: toIso(wEndRaw)
            })
          });
          const data = await App.safeJson(res);
          if (!res.ok) throw new Error(data.error || 'Update failed');
          App.toast('Test settings updated!', 'success');
          closeEdit();
          this.loadTests();
          this.loadStats();
        } catch (err) {
          App.toast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      });
    }
  },

  readFileText(file) {
    if (typeof file.text === 'function') {
      return file.text();
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read file from device storage. If stored in iCloud, download it locally first.'));
      reader.readAsText(file, 'utf-8');
    });
  },

  async tryGzipBase64(text) {
    if (typeof CompressionStream === 'undefined') return null;
    try {
      const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
      const buf = await new Response(stream).arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      const sliceSize = 32768;
      for (let i = 0; i < bytes.length; i += sliceSize) {
        const sub = bytes.subarray(i, i + sliceSize);
        binary += String.fromCharCode.apply(null, sub);
      }
      return btoa(binary);
    } catch (e) {
      return null;
    }
  },

  setUploadProgress(visible, label = '', pct = 0) {
    const box = document.getElementById('upload-progress-box');
    const lbl = document.getElementById('upload-progress-label');
    const pctEl = document.getElementById('upload-progress-pct');
    const bar = document.getElementById('upload-progress-bar');
    if (!box) return;
    if (!visible) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    if (lbl) lbl.innerText = label;
    if (pctEl) pctEl.innerText = `${pct}%`;
    if (bar) bar.style.width = `${pct}%`;
  },

  bindUploadForm() {
    const dropZone = document.getElementById('drop-zone');
    const fileInput = document.getElementById('upload-file');
    const fileNameDisplay = document.getElementById('file-name-display');
    const form = document.getElementById('form-upload-test');

    const updateSelectedFile = (file) => {
      this.selectedUploadFile = file || null;
      if (file && fileNameDisplay) {
        const mb = (file.size / 1024 / 1024).toFixed(2);
        fileNameDisplay.innerHTML = `<span class="text-sky-700 font-bold">${escapeHtml(file.name)}</span> (${mb} MB)`;
      } else if (fileNameDisplay) {
        fileNameDisplay.innerText = 'Click or drag & drop CBT HTML here';
      }
    };

    if (dropZone && fileInput) {
      dropZone.addEventListener('click', () => fileInput.click());

      dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('border-sky-500', 'bg-sky-50');
      });

      ['dragleave', 'dragend'].forEach(ev => {
        dropZone.addEventListener(ev, () => {
          dropZone.classList.remove('border-sky-500', 'bg-sky-50');
        });
      });

      dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('border-sky-500', 'bg-sky-50');
        const dropped = e.dataTransfer?.files?.[0];
        if (dropped) {
          try { fileInput.files = e.dataTransfer.files; } catch (err) {}
          updateSelectedFile(dropped);
        }
      });

      fileInput.addEventListener('change', () => {
        updateSelectedFile(fileInput.files?.[0] || null);
      });
    }

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const file = this.selectedUploadFile || fileInput?.files?.[0];
        if (!file) {
          App.toast('Please select an HTML (.html / .htm) CBT test file to upload', 'error');
          return;
        }

        const lowerName = (file.name || '').toLowerCase();
        const lowerType = (file.type || '').toLowerCase();
        if (lowerName.endsWith('.pdf') || lowerType === 'application/pdf') {
          App.toast('PDF files must be converted to CBT HTML first. Please upload a .html / .htm CBT paper.', 'error');
          return;
        }

        if (file.size > 50 * 1024 * 1024) {
          App.toast('File exceeds the 50MB maximum limit.', 'error');
          return;
        }

        const authToken = String(App.token || '').replace(/[\r\n]/g, '').trim();
        if (!authToken) {
          App.toast('Administrator session missing. Please log in again.', 'error');
          return;
        }

        const btn = document.getElementById('btn-submit-upload');
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Parsing & publishing CBT paper...</span>';
        this.setUploadProgress(true, 'Reading test file...', 10);

        try {
          const htmlContent = await this.readFileText(file);
          if (!htmlContent || !htmlContent.trim()) {
            throw new Error('Selected file is empty or unreadable.');
          }
          if (htmlContent.startsWith('%PDF-')) {
            throw new Error('This file is a raw PDF binary. Please upload an exported CBT .html file.');
          }
          const isHtmlExt = /\.(html?|xhtml)$/i.test(lowerName) || lowerType.includes('html');
          const looksLikeHtml = /<(?:!doctype|html|head|body|script|div)/i.test(htmlContent.slice(0, 8192));
          if (!isHtmlExt && !looksLikeHtml) {
            throw new Error('Only .html / .htm CBT exam files are supported.');
          }

          const title = document.getElementById('upload-title').value.trim();
          const durationRaw = document.getElementById('upload-duration').value.trim();
          if (durationRaw && (isNaN(parseInt(durationRaw, 10)) || parseInt(durationRaw, 10) < 1)) {
            throw new Error('Duration must be at least 1 minute.');
          }

          const hideResultsRadio = document.querySelector('input[name="hideResults"]:checked');
          const hideResultsStudent = hideResultsRadio ? hideResultsRadio.value : '0';
          const allowRetakeRadio = document.querySelector('input[name="allowRetake"]:checked');
          const allowRetake = allowRetakeRadio ? allowRetakeRadio.value : '1';
          const practiceMode = document.getElementById('upload-practice-mode')?.checked ? '1' : '0';
          const markingScheme = this.readMarkingScheme('upload');
          const targetBatches = this.readUploadBatches();
          const targetEmails = (document.getElementById('upload-target-emails')?.value || '')
            .split(/[,;\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
          const fulfilledRequestId = document.getElementById('upload-fulfilled-request-id')?.value.trim() || null;
          const tabSwitchLimit = Number(document.getElementById('upload-tab-limit')?.value || 0);

          const toIsoUtc = (val) => {
            if (!val) return null;
            const d = new Date(val);
            return isNaN(d.getTime()) ? val : d.toISOString();
          };
          const wStart = document.getElementById('upload-window-start')?.value;
          const wEnd = document.getElementById('upload-window-end')?.value;
          const windowStart = wStart ? toIsoUtc(wStart) : null;
          const windowEnd = wEnd ? toIsoUtc(wEnd) : null;

          const baseMeta = {
            fileName: file.name,
            title,
            durationMinutes: durationRaw,
            hideResultsStudent,
            allowRetake,
            practiceMode,
            markingScheme,
            targetBatches,
            targetEmails,
            fulfilledRequestId,
            tabSwitchLimit,
            windowStart,
            windowEnd
          };

          const headers = {
            'Authorization': 'Bearer ' + authToken,
            'Content-Type': 'application/json'
          };

          const singleLimit = 1800000;
          let resultData = null;

          if (htmlContent.length <= singleLimit) {
            this.setUploadProgress(true, 'Uploading & publishing test...', 60);
            const res = await fetch('/api/admin/upload', {
              method: 'POST',
              headers,
              body: JSON.stringify({ ...baseMeta, htmlContent })
            });
            resultData = await App.safeJson(res);
            if (!res.ok) throw new Error(resultData.error || 'Failed to upload test file');
          } else {
            this.setUploadProgress(true, 'Compressing large CBT file...', 25);
            const gzB64 = await this.tryGzipBase64(htmlContent);

            if (gzB64 && gzB64.length <= singleLimit) {
              this.setUploadProgress(true, 'Uploading compressed test...', 65);
              const res = await fetch('/api/admin/upload', {
                method: 'POST',
                headers,
                body: JSON.stringify({ ...baseMeta, gzipBase64: gzB64 })
              });
              resultData = await App.safeJson(res);
              if (!res.ok) throw new Error(resultData.error || 'Failed to upload compressed test file');
            } else {
              const payloadStr = gzB64 || htmlContent;
              const isGzipBase64 = !!gzB64;
              const chunkSize = 1200000;
              const totalChunks = Math.ceil(payloadStr.length / chunkSize);
              const uploadId = 'up_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);

              for (let i = 0; i < totalChunks; i++) {
                const pct = 30 + Math.round(((i + 1) / totalChunks) * 55);
                this.setUploadProgress(true, `Uploading part ${i + 1} of ${totalChunks}...`, pct);
                const chunkRes = await fetch('/api/admin/upload/chunk', {
                  method: 'POST',
                  headers,
                  body: JSON.stringify({
                    uploadId,
                    chunkIndex: i,
                    totalChunks,
                    data: payloadStr.slice(i * chunkSize, (i + 1) * chunkSize)
                  })
                });
                const chunkJson = await App.safeJson(chunkRes);
                if (!chunkRes.ok) throw new Error(chunkJson.error || `Chunk ${i + 1} upload failed`);
              }

              this.setUploadProgress(true, 'Finalizing & saving paper to cloud...', 92);
              const finRes = await fetch('/api/admin/upload/finalize', {
                method: 'POST',
                headers,
                body: JSON.stringify({ ...baseMeta, uploadId, totalChunks, isGzipBase64 })
              });
              resultData = await App.safeJson(finRes);
              if (!finRes.ok) throw new Error(resultData.error || 'Failed to finalize test upload');
            }
          }

          this.setUploadProgress(true, 'Published successfully!', 100);
          App.toast('Test paper successfully published and parsed!', 'success');
          form.reset();
          document.getElementById('upload-fulfilled-request-id').value = '';
          document.getElementById('upload-fulfill-banner')?.classList.add('hidden');
          updateSelectedFile(null);

          this.loadStats();
          document.querySelector('[data-target="admin-tab-tests"]')?.click();
        } catch (err) {
          App.toast(err.message || 'Upload failed', 'error');
        } finally {
          this.setUploadProgress(false);
          btn.disabled = false;
          btn.innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i><span>Publish CBT Paper</span>';
        }
      });
    }
  },

  bindBroadcast() {
    const bForm = document.getElementById('form-admin-broadcast');
    const clearBtn = document.getElementById('btn-admin-clear-broadcast');

    if (bForm) {
      bForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const msg = document.getElementById('broadcast-message-input')?.value.trim();
        const levelRadio = document.querySelector('input[name="broadcastLevel"]:checked');
        const level = levelRadio ? levelRadio.value : 'urgent';

        if (!msg) return;

        const btn = document.getElementById('btn-submit-broadcast');
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Dispatching...</span>';

        try {
          const res = await fetch('/api/admin/broadcast', {
            method: 'POST',
            headers: {
              'Authorization': 'Bearer ' + App.token,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ message: msg, level })
          });
          const data = await App.safeJson(res);
          if (!res.ok) throw new Error(data.error);

          App.toast('Live emergency broadcast dispatched!', 'success');
          bForm.reset();
          this.loadBroadcast();
        } catch (err) {
          App.toast(err.message, 'error');
        } finally {
          btn.disabled = false;
          btn.innerHTML = '<i class="fa-solid fa-bullhorn"></i><span>Dispatch Broadcast to All Active Screens</span>';
        }
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener('click', async () => {
        try {
          const res = await fetch('/api/admin/broadcast', {
            method: 'DELETE',
            headers: { 'Authorization': 'Bearer ' + App.token }
          });
          if (res.ok) {
            App.toast('Active broadcast cleared.', 'info');
            this.loadBroadcast();
          }
        } catch (e) {}
      });
    }
  },

  async loadBroadcast() {
    try {
      const res = await fetch('/api/admin/broadcast', {
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      const data = await App.safeJson(res);
      const statusText = document.getElementById('admin-current-broadcast-text');
      const clearBtn = document.getElementById('btn-admin-clear-broadcast');

      if (data.broadcast && data.broadcast.active) {
        if (statusText) {
          statusText.innerHTML = `<span class="text-red-600 font-bold">● Active (${escapeHtml(data.broadcast.level || 'urgent')}):</span> &ldquo;${escapeHtml(data.broadcast.message)}&rdquo; <span class="text-[10px] text-slate-400 font-normal">(${escapeHtml(new Date(data.broadcast.updatedAt).toLocaleTimeString())})</span>`;
        }
        if (clearBtn) clearBtn.classList.remove('hidden');
      } else {
        if (statusText) statusText.innerText = 'No active broadcast dispatched.';
        if (clearBtn) clearBtn.classList.add('hidden');
      }
    } catch (e) {}
  },

  async loadDashboard() {
    await Promise.all([
      this.loadSettings(),
      this.loadStats(),
      this.loadSessions()
    ]);

    if (this.activeSessionsInterval) clearInterval(this.activeSessionsInterval);
    this.activeSessionsInterval = setInterval(() => {
      const isSessionsTabActive = !document.getElementById('admin-tab-sessions')?.classList.contains('hidden');
      if (isSessionsTabActive && App.user?.role === 'ADMIN') {
        this.loadSessions(true);
        this.loadStats();
      }
    }, 15000);
  },

  applyCheatProofUi(enabled) {
    const chk = document.getElementById('admin-toggle-cheat-proof');
    const badge = document.getElementById('admin-proof-status-badge');
    if (chk) chk.checked = Boolean(enabled);
    if (badge) {
      if (enabled) {
        badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200';
        badge.innerText = 'ON (Proof Popup Active)';
      } else {
        badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200';
        badge.innerText = 'OFF (Normal)';
      }
    }
  },

  async loadSettings() {
    try {
      const res = await fetch('/api/admin/settings', {
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      if (!res.ok) return;
      const data = await App.safeJson(res);
      this.applyCheatProofUi(Boolean(data.postSubmitProofPopup));
    } catch (e) {}
  },

  async toggleCheatProofPopup(enabled) {
    const chk = document.getElementById('admin-toggle-cheat-proof');
    if (chk) chk.disabled = true;
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PATCH',
        headers: {
          'Authorization': 'Bearer ' + App.token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ postSubmitProofPopup: Boolean(enabled) })
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to update setting');
      this.applyCheatProofUi(Boolean(data.postSubmitProofPopup));
      App.toast(data.message || 'Setting updated', data.postSubmitProofPopup ? 'success' : 'info');
    } catch (err) {
      this.applyCheatProofUi(!enabled);
      App.toast(err.message || 'Could not update setting', 'error');
    } finally {
      if (chk) chk.disabled = false;
    }
  },

  async loadStats() {
    try {
      const res = await fetch('/api/admin/stats', {
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      const data = await App.safeJson(res);
      if (res.ok) {
        document.getElementById('stat-active-sessions').innerText = data.liveActiveSessions;
        document.getElementById('stat-total-students').innerText = data.totalStudents;
        document.getElementById('stat-total-tests').innerText = data.totalTests;
        document.getElementById('stat-total-submissions').innerText = data.totalSubmissions;
        const badge = document.getElementById('admin-requests-badge');
        if (badge) {
          const pCount = Number(data.pendingRequestsCount) || 0;
          badge.innerText = pCount;
          badge.classList.toggle('hidden', pCount <= 0);
        }
      }
    } catch (e) {}
  },

  async loadSessions(silent = false) {
    const tbody = document.getElementById('table-sessions-body');
    if (!tbody) return;

    if (!silent) {
      tbody.innerHTML = `<tr><td colspan="8" class="text-center py-8 text-slate-400"><i class="fa-solid fa-spinner fa-spin"></i> Polling live devices...</td></tr>`;
    }

    try {
      const res = await fetch('/api/admin/sessions', {
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to fetch sessions');

      const sessions = data.sessions || [];
      if (sessions.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="text-center py-8 text-slate-400">No active candidate sessions recorded.</td></tr>`;
        return;
      }

      tbody.innerHTML = sessions.map(s => {
        let statusBadge = '';
        if (s.liveStatus === 'Active') {
          statusBadge = `<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200"><span class="pulse-indicator"></span>Active</span>`;
        } else if (s.liveStatus === 'Idle') {
          statusBadge = `<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200"><span class="pulse-idle"></span>Idle (${escapeHtml(s.secSincePing)}s)</span>`;
        } else {
          statusBadge = `<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-500 border border-slate-200"><span class="pulse-off"></span>Terminated</span>`;
        }

        const actionBtn = s.isActive ? `
          <button data-session-id="${escapeHtml(s.id)}" onclick="AdminModule.terminateSession(this.getAttribute('data-session-id'))" class="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold text-[11px] rounded transition">
            Terminate
          </button>
        ` : `<span class="text-slate-400 text-[11px] italic">${escapeHtml(s.terminatedReason || 'Closed')}</span>`;

        return `
          <tr class="hover:bg-slate-50 transition">
            <td class="py-3 px-4">
              <div class="font-bold text-slate-900">${escapeHtml(s.studentName)}</div>
              <div class="text-[11px] text-slate-500">${escapeHtml(s.studentEmail)}</div>
            </td>
            <td class="py-3 px-4">${statusBadge}</td>
            <td class="py-3 px-4 font-medium text-slate-700"><i class="fa-brands fa-windows mr-1 text-slate-400"></i>${escapeHtml(s.deviceOs)}</td>
            <td class="py-3 px-4 font-medium text-slate-700">${escapeHtml(s.deviceBrowser)}</td>
            <td class="py-3 px-4 font-mono text-slate-600">${escapeHtml(s.screenSize)}</td>
            <td class="py-3 px-4 font-mono text-slate-600">${escapeHtml(s.ipAddress)}</td>
            <td class="py-3 px-4 text-slate-500">${escapeHtml(new Date(s.loginAt).toLocaleTimeString())}</td>
            <td class="py-3 px-4 text-right">${actionBtn}</td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="8" class="text-center py-6 text-red-500">${escapeHtml(err.message)}</td></tr>`;
    }
  },

  async terminateSession(sessionId) {
    if (!confirm('Are you sure you want to force terminate this candidate session?')) return;
    try {
      const res = await fetch(`/api/admin/sessions/${sessionId}/terminate`, {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      const data = await App.safeJson(res);
      if (res.ok) {
        App.toast('Candidate session forcefully terminated', 'info');
        this.loadSessions();
        this.loadStats();
      } else {
        throw new Error(data.error);
      }
    } catch (err) {
      App.toast(err.message, 'error');
    }
  },

  async loadResults() {
    const tbody = document.getElementById('table-results-body');
    if (!tbody) return;

    tbody.innerHTML = `<tr><td colspan="8" class="text-center py-8 text-slate-400"><i class="fa-solid fa-spinner fa-spin"></i> Loading exam submissions...</td></tr>`;

    try {
      const res = await fetch('/api/admin/results', {
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error);

      const results = data.results || [];
      if (results.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="text-center py-8 text-slate-400">No candidate submissions recorded yet.</td></tr>`;
        return;
      }

      tbody.innerHTML = results.map(r => {
        const timeMins = Math.round(r.timeTakenSec / 60);
        return `
          <tr class="hover:bg-slate-50 transition">
            <td class="py-3 px-4">
              <div class="font-bold text-slate-900">${escapeHtml(r.studentName)}</div>
              <div class="text-[11px] text-slate-500">${escapeHtml(r.studentEmail)}</div>
            </td>
            <td class="py-3 px-4 font-semibold text-slate-800">${escapeHtml(r.testTitle)}</td>
            <td class="py-3 px-4 text-center font-extrabold text-sm ${r.totalScore >= 0 ? 'text-emerald-700' : 'text-red-600'}">
              ${escapeHtml(r.totalScore)} <span class="text-slate-400 font-normal text-[11px]">/ ${escapeHtml(r.maxMarks)}</span>
            </td>
            <td class="py-3 px-4 text-center font-bold text-slate-700">${escapeHtml(r.accuracy)}%</td>
            <td class="py-3 px-4 text-center text-slate-600 font-mono">${timeMins}m</td>
            <td class="py-3 px-4 text-slate-600 text-[11px]">
              <div>${escapeHtml(r.deviceOs)} • ${escapeHtml(r.deviceBrowser)}</div>
              <div class="font-mono text-slate-400 text-[10px]">${escapeHtml(r.deviceIp)}</div>
            </td>
            <td class="py-3 px-4 text-slate-500">${escapeHtml(new Date(r.submittedAt).toLocaleDateString())} ${escapeHtml(new Date(r.submittedAt).toLocaleTimeString())}</td>
            <td class="py-3 px-4 text-right">
              <button data-sub-id="${escapeHtml(r.id)}" onclick="AdminModule.openDetailModal(this.getAttribute('data-sub-id'))" class="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 font-bold text-[11px] rounded transition">
                View Audit
              </button>
            </td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="8" class="text-center py-6 text-red-500">${escapeHtml(err.message)}</td></tr>`;
    }
  },

  async openDetailModal(submissionId) {
    const modal = document.getElementById('modal-result-detail');
    if (!modal) return;

    try {
      const res = await fetch(`/api/admin/results/${submissionId}`, {
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error);

      const sub = data.submission;
      document.getElementById('modal-sub-candidate').innerText = `${sub.studentName} (${sub.studentEmail})`;
      document.getElementById('modal-sub-test').innerText = `${sub.testTitle} • ${sub.testCode}`;

      document.getElementById('modal-kpi-score').innerText = `${sub.totalScore} / ${sub.maxMarks}`;
      document.getElementById('modal-kpi-correct').innerText = sub.correct;
      document.getElementById('modal-kpi-incorrect').innerText = sub.incorrect;
      document.getElementById('modal-kpi-accuracy').innerText = `${sub.accuracy}%`;

      document.getElementById('modal-device-text').innerText = `${sub.device?.os || 'Unknown OS'} • ${sub.device?.browser || 'Unknown Browser'}`;
      document.getElementById('modal-ip-text').innerText = sub.device?.ip || 'N/A';
      document.getElementById('modal-time-text').innerText = `${Math.round(sub.timeTakenSec / 60)} minutes (${sub.timeTakenSec} seconds)`;

      const violEl = document.getElementById('modal-violations-text');
      if (violEl) {
        const v = sub.violations || {};
        const tabs = v.tabSwitches || 0;
        const fsExits = v.fullscreenExits || 0;
        const copies = v.copyAttempts || 0;
        violEl.innerText = `${tabs} Tab Switches • ${fsExits} Fullscreen Exits • ${copies} Copy Attempts`;
        violEl.className = (tabs > 0 || fsExits > 0 || copies > 0) ? 'font-bold text-red-600' : 'font-bold text-emerald-700';
      }

      const answersList = document.getElementById('modal-answers-list');
      const answersEntries = Object.entries(sub.answers || {});

      if (answersEntries.length === 0) {
        answersList.innerHTML = `<div class="p-4 text-center text-slate-400">No question response stream recorded.</div>`;
      } else {
        answersList.innerHTML = answersEntries.map(([qNum, ans]) => {
          let badge = '';
          if (ans.status === 'answered' || (ans.response !== null && ans.response !== '')) {
            badge = `<span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">Answered: ${escapeHtml(ans.response)}</span>`;
          } else if (ans.status === 'marked') {
            badge = `<span class="px-2 py-0.5 rounded bg-purple-100 text-purple-800 font-bold text-[10px]">Marked</span>`;
          } else {
            badge = `<span class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">Unattempted</span>`;
          }

          return `
            <div class="px-4 py-2 flex items-center justify-between hover:bg-slate-50">
              <span class="font-bold text-slate-800">Question ${escapeHtml(qNum)}</span>
              <div class="flex items-center gap-3">
                <span class="text-slate-400 text-[11px]">${escapeHtml(ans.timeSec || 0)}s spent</span>
                ${badge}
              </div>
            </div>
          `;
        }).join('');
      }

      // Render Proctoring Photos Gallery (Feature 2)
      const proctorGallery = document.getElementById('modal-proctor-gallery');
      const proctorCount = document.getElementById('modal-proctor-count');
      const photos = (sub.proctoringPhotos || []).filter(p =>
        p && typeof p.photo === 'string' && /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(p.photo.trim())
      );

      if (proctorCount) proctorCount.innerText = `${photos.length} frames captured`;
      if (proctorGallery) {
        if (photos.length === 0) {
          proctorGallery.innerHTML = `<div class="col-span-full py-4 text-center text-slate-400 text-xs">No webcam proctoring frames recorded for this attempt.</div>`;
        } else {
          proctorGallery.innerHTML = photos.map(p => `
            <div class="border border-slate-200 rounded-lg overflow-hidden bg-white shadow-sm flex flex-col">
              <img src="${escapeHtml(p.photo.trim())}" alt="Proctor Frame" class="w-full h-24 object-cover cursor-pointer hover:opacity-90" onclick="window.open(this.src, '_blank', 'noopener')" />
              <div class="p-1.5 bg-slate-50 text-[10px] space-y-0.5">
                <div class="font-bold text-slate-700 capitalize">${escapeHtml(String(p.trigger || 'snapshot').replace(/_/g, ' '))}</div>
                <div class="text-slate-400 font-mono">${escapeHtml(new Date(p.timestamp).toLocaleTimeString())}</div>
              </div>
            </div>
          `).join('');
        }
      }

      modal.classList.remove('hidden');
    } catch (err) {
      App.toast(err.message, 'error');
    }
  },

  async loadTests() {
    const tbody = document.getElementById('table-tests-body');
    if (!tbody) return;

    tbody.innerHTML = `<tr><td colspan="7" class="text-center py-8 text-slate-400"><i class="fa-solid fa-spinner fa-spin"></i> Loading test catalog...</td></tr>`;

    try {
      const res = await fetch('/api/admin/tests', {
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error);

      const tests = data.tests || [];
      this.testsCache = tests;
      if (tests.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center py-8 text-slate-400">No tests published yet. Upload your first CBT HTML file above!</td></tr>`;
        return;
      }

      tbody.innerHTML = tests.map(t => {
        const statusChip = t.isActive === false
          ? `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200 font-bold text-[10px]">Paused</span>`
          : `<span class="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[10px]">Published</span>`;
        const retakeChip = t.allowRetake === false
          ? `<span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 font-bold text-[10px]">1 Attempt</span>`
          : `<span class="px-2 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 font-bold text-[10px]">Retake On</span>`;
        const practiceChip = t.practiceMode
          ? `<span class="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[10px]">Practice Mode</span>`
          : '';
        const batchChip = (t.targetBatches && t.targetBatches.length > 0)
          ? `<span class="px-2 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 font-bold text-[10px]">${escapeHtml(t.targetBatches.join(', '))}</span>`
          : `<span class="px-2 py-0.5 rounded bg-slate-50 text-slate-500 border border-slate-200 text-[10px]">All Batches</span>`;
        const emailChip = (t.targetEmails && t.targetEmails.length > 0)
          ? `<span class="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[10px]">Private: ${escapeHtml(t.targetEmails.join(', '))}</span>`
          : '';

        let windowBadge = '<span class="text-slate-400">Anytime</span>';
        if (t.windowStart || t.windowEnd) {
          const s = t.windowStart ? escapeHtml(new Date(t.windowStart).toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })) : 'Open';
          const e = t.windowEnd ? escapeHtml(new Date(t.windowEnd).toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })) : 'No deadline';
          windowBadge = `<span class="font-mono text-[10px] text-sky-700 bg-sky-50 px-2 py-0.5 rounded border border-sky-200">${s} → ${e}</span>`;
        }

        return `
          <tr class="hover:bg-slate-50 transition">
            <td class="py-3 px-4 font-mono font-bold text-slate-700">
              <div>${escapeHtml(t.testCode)}</div>
              <div class="mt-1">${statusChip}</div>
            </td>
            <td class="py-3 px-4">
              <div class="font-bold text-slate-900">${escapeHtml(t.title)}</div>
              <div class="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-1.5 items-center">${windowBadge} ${batchChip} ${emailChip} ${practiceChip}</div>
            </td>
            <td class="py-3 px-4 text-center font-medium">${escapeHtml(t.totalQuestions)} Qs</td>
            <td class="py-3 px-4 text-center font-medium">${escapeHtml(t.durationMinutes)}m</td>
            <td class="py-3 px-4 text-center">
              <div class="font-bold text-slate-800">${escapeHtml(t.totalAttempts)}</div>
              <div class="text-[10px] text-slate-400">Avg: ${escapeHtml(t.avgScore || 0)}</div>
            </td>
            <td class="py-3 px-4 text-center space-y-1">${retakeChip}</td>
            <td class="py-3 px-4 text-right space-x-1 whitespace-nowrap">
              <button data-test-id="${escapeHtml(t.id)}" onclick="AdminModule.openLeaderboardModal(this.getAttribute('data-test-id'))" class="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold text-[11px] rounded transition">
                Leaderboard
              </button>
              <button data-test-id="${escapeHtml(t.id)}" onclick="AdminModule.openKeyOverrideModal(this.getAttribute('data-test-id'))" class="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-bold text-[11px] rounded transition">
                Key / Bonus
              </button>
              <button data-test-id="${escapeHtml(t.id)}" onclick="AdminModule.openEditTestModal(this.getAttribute('data-test-id'))" class="px-2 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-[11px] rounded transition">
                Edit
              </button>
              <button data-test-id="${escapeHtml(t.id)}" onclick="App.launchTestWindow(this.getAttribute('data-test-id'), false)" class="px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 font-bold text-[11px] rounded transition">
                Preview
              </button>
              <button data-test-id="${escapeHtml(t.id)}" onclick="AdminModule.deleteTest(this.getAttribute('data-test-id'))" class="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold text-[11px] rounded transition">
                Delete
              </button>
            </td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" class="text-center py-6 text-red-500">${escapeHtml(err.message)}</td></tr>`;
    }
  },

  openEditTestModal(testId) {
    const test = (this.testsCache || []).find(t => String(t.id) === String(testId));
    if (!test) return;
    const toLocalInput = (iso) => {
      if (!iso) return '';
      const d = new Date(iso);
      if (isNaN(d.getTime())) return '';
      return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    };
    document.getElementById('edit-test-id').value = test.id;
    document.getElementById('edit-test-code-label').innerText = `${test.testCode} • ${test.totalQuestions} Questions`;
    document.getElementById('edit-test-title').value = test.title || '';
    document.getElementById('edit-test-duration').value = test.durationMinutes || 180;
    document.getElementById('edit-test-active').value = test.isActive === false ? '0' : '1';
    document.getElementById('edit-test-retake').checked = test.allowRetake !== false;
    const practiceChk = document.getElementById('edit-test-practice-mode');
    if (practiceChk) practiceChk.checked = Boolean(test.practiceMode);
    document.getElementById('edit-test-wstart').value = toLocalInput(test.windowStart);
    document.getElementById('edit-test-wend').value = toLocalInput(test.windowEnd);
    document.getElementById('edit-test-batches').value = (test.targetBatches || []).join(', ');
    document.getElementById('edit-test-emails').value = (test.targetEmails || []).join(', ');
    document.getElementById('edit-test-tab-limit').value = String(test.tabSwitchLimit || 0);

    const ms = test.markingScheme || { template: 'jee_main' };
    const tplEl = document.getElementById('edit-test-marking-template');
    if (tplEl) tplEl.value = ms.template || 'jee_main';
    document.getElementById('edit-custom-marking-box')?.classList.toggle('hidden', ms.template !== 'custom');
    if (ms.mcqCorrect !== undefined) document.getElementById('ed-mcq-pos').value = ms.mcqCorrect;
    if (ms.mcqWrong !== undefined) document.getElementById('ed-mcq-neg').value = ms.mcqWrong;
    if (ms.numCorrect !== undefined) document.getElementById('ed-num-pos').value = ms.numCorrect;
    if (ms.numWrong !== undefined) document.getElementById('ed-num-neg').value = ms.numWrong;

    document.getElementById('modal-edit-test')?.classList.remove('hidden');
  },

  async openKeyOverrideModal(testId) {
    const modal = document.getElementById('modal-key-override');
    const listEl = document.getElementById('keyov-questions-list');
    if (!modal || !listEl) return;
    document.getElementById('keyov-test-id').value = testId;
    listEl.innerHTML = `<div class="py-8 text-center text-slate-400"><i class="fa-solid fa-spinner fa-spin mr-1"></i>Loading questions &amp; official keys...</div>`;
    modal.classList.remove('hidden');

    try {
      const res = await fetch(`/api/admin/tests/${testId}/answer-key`, {
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load answer keys');

      document.getElementById('keyov-test-title').innerText = `Key Override & Re-Grader — ${data.test.title}`;
      const overrides = data.keyOverrides || {};
      const questions = data.questions || [];
      if (questions.length === 0) {
        listEl.innerHTML = `<div class="p-6 text-center text-slate-400">No structured QUESTIONS array found in this HTML paper.</div>`;
        return;
      }

      listEl.innerHTML = questions.map(q => {
        const ov = overrides[String(q.num)] || null;
        const action = ov ? ov.action : 'default';
        const val = ov && ov.answer ? ov.answer : '';
        return `
          <div class="p-3 flex flex-wrap items-center justify-between gap-3 keyov-row" data-qnum="${escapeHtml(q.num)}">
            <div class="flex-1 min-w-[240px]">
              <div class="flex items-center gap-2">
                <span class="font-extrabold text-slate-900">Q.${escapeHtml(q.num)}</span>
                <span class="px-2 py-0.5 rounded bg-sky-50 text-sky-700 font-semibold text-[10px]">${escapeHtml(q.subject)}</span>
                <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">${escapeHtml(q.type)}</span>
                <span class="font-mono text-[11px] text-emerald-700">Base Key: <strong>${escapeHtml(q.officialAnswer || '--')}</strong></span>
              </div>
              <div class="text-[11px] text-slate-500 mt-1 line-clamp-1">${escapeHtml(q.text || '(Image / Diagram question)')}</div>
            </div>
            <div class="flex items-center gap-2">
              <select class="keyov-action px-2 py-1 border border-slate-300 rounded bg-white font-semibold">
                <option value="default" ${action === 'default' ? 'selected' : ''}>Keep Base Key</option>
                <option value="override" ${action === 'override' ? 'selected' : ''}>Override Key</option>
                <option value="bonus" ${action === 'bonus' ? 'selected' : ''}>Drop / Full Bonus</option>
              </select>
              <input type="text" placeholder="New Key" value="${escapeHtml(val)}" class="keyov-val w-24 px-2 py-1 border border-slate-300 rounded font-mono bg-white" />
            </div>
          </div>
        `;
      }).join('');
    } catch (err) {
      listEl.innerHTML = `<div class="p-6 text-center text-red-500">${escapeHtml(err.message)}</div>`;
    }
  },

  async submitKeyOverridesRegrade() {
    const testId = document.getElementById('keyov-test-id')?.value;
    if (!testId) return;
    const keyOverrides = {};
    document.querySelectorAll('#keyov-questions-list .keyov-row').forEach(row => {
      const qNum = row.getAttribute('data-qnum');
      const action = row.querySelector('.keyov-action')?.value || 'default';
      const val = (row.querySelector('.keyov-val')?.value || '').trim();
      if (action === 'bonus') {
        keyOverrides[qNum] = { action: 'bonus', answer: '' };
      } else if (action === 'override' && val !== '') {
        keyOverrides[qNum] = { action: 'override', answer: val };
      }
    });

    const btn = document.getElementById('btn-save-regrade');
    btn.disabled = true;
    try {
      const res = await fetch(`/api/admin/tests/${testId}/regrade`, {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + App.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyOverrides })
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Re-grade failed');
      App.toast(data.message, 'success');
      document.getElementById('modal-key-override')?.classList.add('hidden');
      this.loadTests();
      this.loadResults();
    } catch (err) {
      App.toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  },

  async openLeaderboardModal(testId) {
    const modal = document.getElementById('modal-leaderboard');
    const tbody = document.getElementById('lb-table-body');
    if (!modal || !tbody) return;
    tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-slate-400"><i class="fa-solid fa-spinner fa-spin"></i> Loading rankings...</td></tr>`;
    modal.classList.remove('hidden');

    try {
      const res = await fetch(`/api/admin/tests/${testId}/leaderboard`, {
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load leaderboard');
      document.getElementById('lb-test-title').innerText = `${data.test.title} (${data.test.testCode})`;
      document.getElementById('lb-total-attempts').innerText = data.summary.totalAttempts;
      document.getElementById('lb-top-score').innerText = `${data.summary.topScore} / ${data.test.maxMarks}`;
      document.getElementById('lb-topper-name').innerText = data.summary.topperName || '--';
      document.getElementById('lb-avg-score').innerText = data.summary.avgScore;

      const list = data.rankings || [];
      if (list.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-slate-400">No submissions recorded for this paper yet.</td></tr>`;
        return;
      }
      tbody.innerHTML = list.map(r => `
        <tr class="hover:bg-slate-50">
          <td class="py-2.5 px-3 font-extrabold text-slate-800">#${escapeHtml(r.rank)}</td>
          <td class="py-2.5 px-3">
            <div class="font-bold text-slate-900">${escapeHtml(r.studentName)}</div>
            <div class="text-[10px] text-slate-500">${escapeHtml(r.studentEmail)}</div>
          </td>
          <td class="py-2.5 px-3 text-center font-extrabold ${r.totalScore >= 0 ? 'text-emerald-700' : 'text-red-600'}">${escapeHtml(r.totalScore)} / ${escapeHtml(r.maxMarks)}</td>
          <td class="py-2.5 px-3 text-center font-bold">${escapeHtml(r.accuracy)}%</td>
          <td class="py-2.5 px-3 text-center font-mono">${Math.round((r.timeTakenSec || 0) / 60)}m</td>
          <td class="py-2.5 px-3 text-center font-bold ${r.tabSwitches > 0 ? 'text-red-600' : 'text-emerald-600'}">${escapeHtml(r.tabSwitches || 0)}</td>
        </tr>
      `).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-center py-6 text-red-500">${escapeHtml(err.message)}</td></tr>`;
    }
  },

  async loadStudents() {
    const tbody = document.getElementById('table-students-body');
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-slate-400"><i class="fa-solid fa-spinner fa-spin"></i> Loading candidate roster...</td></tr>`;
    try {
      const res = await fetch('/api/admin/students', {
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load students');
      this.studentsCache = data.students || [];
      this.renderStudents(document.getElementById('admin-student-search')?.value || '');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-center py-6 text-red-500">${escapeHtml(err.message)}</td></tr>`;
    }
  },

  renderStudents(filter = '') {
    const tbody = document.getElementById('table-students-body');
    if (!tbody) return;
    const q = filter.trim().toLowerCase();
    const list = (this.studentsCache || []).filter(s =>
      !q || s.name.toLowerCase().includes(q) || s.email.toLowerCase().includes(q) || (s.batch || '').toLowerCase().includes(q)
    );
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="text-center py-8 text-slate-400">No matching candidates found.</td></tr>`;
      return;
    }
    tbody.innerHTML = list.map(s => {
      const encEmail = encodeURIComponent(s.email);
      const badge = s.disabled
        ? `<span class="px-2 py-0.5 rounded bg-red-100 text-red-700 font-bold text-[10px]">Disabled</span>`
        : `<span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 font-bold text-[10px]">Active</span>`;
      const batchBadge = s.batch
        ? `<span class="px-2 py-0.5 rounded bg-purple-100 text-purple-800 font-bold text-[10px]">${escapeHtml(s.batch)}</span>`
        : `<span class="text-slate-400 text-[10px]">General</span>`;
      return `
        <tr class="hover:bg-slate-50">
          <td class="py-3 px-4">
            <div class="font-bold text-slate-900">${escapeHtml(s.name)}</div>
            <div class="text-[11px] text-slate-500">${escapeHtml(s.email)}</div>
          </td>
          <td class="py-3 px-4 text-center">${batchBadge}</td>
          <td class="py-3 px-4 text-center font-bold text-slate-700">${escapeHtml(s.attemptsCount || 0)}</td>
          <td class="py-3 px-4 text-center">${badge}</td>
          <td class="py-3 px-4 text-slate-500 text-[11px]">${s.createdAt ? escapeHtml(new Date(s.createdAt).toLocaleDateString()) : '--'}</td>
          <td class="py-3 px-4 text-right space-x-1 whitespace-nowrap">
            <button data-email="${escapeHtml(encEmail)}" data-batch="${escapeHtml(s.batch || '')}" onclick="AdminModule.setStudentBatch(this.getAttribute('data-email'), this.getAttribute('data-batch'))" class="px-2 py-1 bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 font-bold text-[11px] rounded">Batch</button>
            <button data-email="${escapeHtml(encEmail)}" onclick="AdminModule.resetStudentPassword(this.getAttribute('data-email'))" class="px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 font-bold text-[11px] rounded">Reset Pass</button>
            <button data-email="${escapeHtml(encEmail)}" onclick="AdminModule.toggleStudentStatus(this.getAttribute('data-email'), ${!s.disabled})" class="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold text-[11px] rounded">${s.disabled ? 'Enable' : 'Disable'}</button>
            <button data-email="${escapeHtml(encEmail)}" onclick="AdminModule.deleteStudent(this.getAttribute('data-email'))" class="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold text-[11px] rounded">Delete</button>
          </td>
        </tr>
      `;
    }).join('');
  },

  async setStudentBatch(encEmail, currentBatch = '') {
    const email = decodeURIComponent(encEmail);
    const nextBatch = prompt(`Set Batch for ${email} (e.g. 11th, 12th, Dropper — leave blank for General):`, currentBatch);
    if (nextBatch === null) return;
    try {
      const res = await fetch(`/api/admin/students/${encEmail}/batch`, {
        method: 'PATCH',
        headers: { 'Authorization': 'Bearer ' + App.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ batch: nextBatch.trim() })
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error);
      App.toast(data.message, 'success');
      this.loadStudents();
    } catch (err) {
      App.toast(err.message, 'error');
    }
  },

  async resetStudentPassword(encEmail) {
    const email = decodeURIComponent(encEmail);
    const newPassword = prompt(`Enter new password (min 6 chars) for ${email}:`);
    if (!newPassword) return;
    try {
      const res = await fetch(`/api/admin/students/${encEmail}/password`, {
        method: 'PATCH',
        headers: { 'Authorization': 'Bearer ' + App.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword })
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error);
      App.toast(data.message, 'success');
    } catch (err) {
      App.toast(err.message, 'error');
    }
  },

  async toggleStudentStatus(encEmail, disabled) {
    try {
      const res = await fetch(`/api/admin/students/${encEmail}/status`, {
        method: 'PATCH',
        headers: { 'Authorization': 'Bearer ' + App.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabled })
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error);
      App.toast(data.message, 'info');
      this.loadStudents();
    } catch (err) {
      App.toast(err.message, 'error');
    }
  },

  async deleteStudent(encEmail) {
    const email = decodeURIComponent(encEmail);
    if (!confirm(`Permanently delete student account ${email}?`)) return;
    try {
      const res = await fetch(`/api/admin/students/${encEmail}`, {
        method: 'DELETE',
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error);
      App.toast(data.message, 'success');
      this.loadStudents();
      this.loadStats();
    } catch (err) {
      App.toast(err.message, 'error');
    }
  },

  async loadRequests() {
    const tbody = document.getElementById('table-requests-body');
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="5" class="text-center py-8 text-slate-400"><i class="fa-solid fa-spinner fa-spin mr-1"></i>Loading PDF requests...</td></tr>`;
    try {
      const res = await fetch('/api/admin/requests', { headers: { 'Authorization': 'Bearer ' + App.token } });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load requests');
      const list = data.requests || [];
      this.requestsCache = list;

      const badge = document.getElementById('admin-requests-badge');
      if (badge) {
        const pCount = Number(data.pendingCount) || 0;
        badge.innerText = pCount;
        badge.classList.toggle('hidden', pCount <= 0);
      }

      if (list.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center py-8 text-slate-400">No custom PDF test requests received yet.</td></tr>`;
        return;
      }

      tbody.innerHTML = list.map(r => {
        const st = String(r.status || 'PENDING').toUpperCase();
        let pill = `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">Pending</span>`;
        if (st === 'PUBLISHED') pill = `<span class="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 font-bold text-[10px]">Published</span>`;
        else if (st === 'REJECTED') pill = `<span class="px-2 py-0.5 rounded bg-red-100 text-red-700 font-bold text-[10px]">Declined</span>`;
        const sizeMb = r.file_size ? `${(r.file_size / 1024 / 1024).toFixed(2)} MB` : '';

        return `
          <tr class="hover:bg-slate-50 align-top">
            <td class="py-3 px-4">
              <div class="font-bold text-slate-900">${escapeHtml(r.user_name || 'Candidate')}</div>
              <div class="text-[11px] text-slate-500">${escapeHtml(r.user_email)}</div>
              <div class="text-[10px] text-slate-400 mt-0.5">${escapeHtml(new Date(r.created_at).toLocaleDateString())} ${escapeHtml(new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</div>
            </td>
            <td class="py-3 px-4">
              <div class="font-mono font-bold text-slate-800 text-[11px]">${escapeHtml(r.file_name)}</div>
              ${sizeMb ? `<div class="text-[10px] text-slate-400">${escapeHtml(sizeMb)}</div>` : ''}
              ${r.preferred_title ? `<div class="text-[10px] text-sky-700 font-semibold mt-0.5">Title: ${escapeHtml(r.preferred_title)}</div>` : ''}
              ${r.preferred_duration ? `<div class="text-[10px] text-slate-500">Dur: ${escapeHtml(r.preferred_duration)}m</div>` : ''}
            </td>
            <td class="py-3 px-4 max-w-xs">
              <div class="text-[11px] text-slate-700 whitespace-pre-wrap">${escapeHtml(r.note)}</div>
              ${r.published_test_code ? `<div class="text-[10px] text-emerald-700 font-bold mt-1">Assigned Test: ${escapeHtml(r.published_test_code)}</div>` : ''}
            </td>
            <td class="py-3 px-4 text-center">${pill}</td>
            <td class="py-3 px-4 text-right space-x-1 whitespace-nowrap">
              <button data-req-id="${escapeHtml(r.id)}" onclick="AdminModule.downloadRequestPdf(this.getAttribute('data-req-id'))" class="px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 font-bold text-[11px] rounded">Download PDF</button>
              <button data-req-id="${escapeHtml(r.id)}" onclick="AdminModule.fulfillRequest(this.getAttribute('data-req-id'))" class="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] rounded">Publish for Student</button>
              <button data-req-id="${escapeHtml(r.id)}" onclick="AdminModule.declineRequest(this.getAttribute('data-req-id'))" class="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold text-[11px] rounded">Decline</button>
              <button data-req-id="${escapeHtml(r.id)}" onclick="AdminModule.deleteRequest(this.getAttribute('data-req-id'))" class="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold text-[11px] rounded">Delete</button>
            </td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="5" class="text-center py-6 text-red-500">${escapeHtml(err.message)}</td></tr>`;
    }
  },

  async downloadRequestPdf(reqId, fileName = null) {
    const matched = (this.requestsCache || []).find(x => String(x.id) === String(reqId));
    const dlName = fileName || (matched && matched.file_name) || 'request.pdf';
    try {
      const res = await fetch(`/api/admin/requests/${encodeURIComponent(reqId)}/pdf`, {
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      if (!res.ok) {
        const d = await App.safeJson(res);
        throw new Error(d.error || 'Failed to download PDF');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = dlName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      App.toast(err.message, 'error');
    }
  },

  fulfillRequest(reqId) {
    const r = (this.requestsCache || []).find(x => String(x.id) === String(reqId));
    if (!r) return;
    document.querySelector('[data-target="admin-tab-upload"]')?.click();
    document.getElementById('upload-fulfilled-request-id').value = r.id;
    document.getElementById('upload-target-emails').value = r.user_email || '';
    if (r.preferred_title) document.getElementById('upload-title').value = r.preferred_title;
    if (r.preferred_duration) document.getElementById('upload-duration').value = r.preferred_duration;
    const banner = document.getElementById('upload-fulfill-banner');
    const txt = document.getElementById('upload-fulfill-text');
    if (txt) txt.innerText = `Creating private test for ${r.user_name || r.user_email} (${r.user_email}) — Note: "${String(r.note || '').slice(0, 90)}"`;
    if (banner) banner.classList.remove('hidden');
    App.toast(`Linked upload to ${r.user_email}. Choose converted CBT HTML and publish!`, 'info');
  },

  async declineRequest(reqId) {
    const adminNote = prompt('Optional reason / note for candidate (cancel to abort):');
    if (adminNote === null) return;
    try {
      const res = await fetch(`/api/admin/requests/${encodeURIComponent(reqId)}`, {
        method: 'PATCH',
        headers: { 'Authorization': 'Bearer ' + App.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'REJECTED', adminNote })
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error);
      App.toast('Request marked as declined', 'info');
      this.loadRequests();
    } catch (err) {
      App.toast(err.message, 'error');
    }
  },

  async deleteRequest(reqId) {
    if (!confirm('Permanently delete this custom PDF request and free stored PDF data?')) return;
    try {
      const res = await fetch(`/api/admin/requests/${encodeURIComponent(reqId)}`, {
        method: 'DELETE',
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      const data = await App.safeJson(res);
      if (!res.ok) throw new Error(data.error);
      App.toast(data.message, 'success');
      this.loadRequests();
    } catch (err) {
      App.toast(err.message, 'error');
    }
  },

  async toggleResultsPolicy(testId, hideResults) {
    try {
      const res = await fetch(`/api/admin/tests/${testId}`, {
        method: 'PATCH',
        headers: {
          'Authorization': 'Bearer ' + App.token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ hideResultsStudent: hideResults })
      });
      if (res.ok) {
        App.toast('Results visibility policy updated', 'info');
        this.loadTests();
      }
    } catch (e) {}
  },

  async deleteTest(testId) {
    if (!confirm('Are you sure you want to permanently delete this test and its submissions?')) return;
    try {
      const res = await fetch(`/api/admin/tests/${testId}`, {
        method: 'DELETE',
        headers: { 'Authorization': 'Bearer ' + App.token }
      });
      const data = await App.safeJson(res);
      if (res.ok) {
        App.toast('Test paper deleted successfully', 'success');
        this.loadTests();
        this.loadStats();
      } else {
        throw new Error(data.error);
      }
    } catch (err) {
      App.toast(err.message, 'error');
    }
  }
};

window.addEventListener('DOMContentLoaded', () => {
  window.AdminModule.init();
});
