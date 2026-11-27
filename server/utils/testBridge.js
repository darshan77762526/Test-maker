/**
 * Generates the bridge client-side script injected into CBT HTML tests.
 * Manages:
 * - Single active session enforcement via real-time heartbeat
 * - Automated Proctoring Snapshots (Feature 2)
 * - Live Admin Emergency Broadcast & Errata Banner (Feature 5)
 * - Seamless submission and recording to server database & cloud
 * - Instant detailed performance analysis for student
 * - Automatic rewatch & retake mode
 * - Ultra-smooth instructions checkbox & start button controller
 */
function createBridgeScript(testId, userToken, userName, pastSubmission = null) {
  const safeTestId = JSON.stringify(String(testId));
  const safeUserToken = JSON.stringify(String(userToken || ''));
  const safeUserName = String(userName || 'Candidate')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  let safePastAnswers = 'null';
  try {
    if (pastSubmission && pastSubmission.answers_json) {
      const parsed = typeof pastSubmission.answers_json === 'string' 
        ? JSON.parse(pastSubmission.answers_json) 
        : pastSubmission.answers_json;
      safePastAnswers = JSON.stringify(parsed);
    }
  } catch (e) {
    safePastAnswers = 'null';
  }

  return `
<!-- CBT PLATFORM RUNNER & SECURITY BRIDGE -->
<style>
  #cbt-bridge-overlay {
    display: none;
    position: fixed;
    inset: 0;
    z-index: 999999;
    background: rgba(15, 23, 42, 0.95);
    backdrop-filter: blur(8px);
    color: #ffffff;
    font-family: 'Inter', system-ui, -apple-system, sans-serif;
    align-items: center;
    justify-content: center;
    padding: 24px;
    text-align: center;
  }
  .cbt-bridge-card {
    max-width: 520px;
    background: #1e293b;
    border: 1px solid #334155;
    border-radius: 16px;
    padding: 32px;
    box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.5);
  }
  .cbt-bridge-badge {
    display: inline-block;
    padding: 6px 14px;
    background: #ef4444;
    color: #fff;
    font-weight: 700;
    border-radius: 9999px;
    font-size: 13px;
    margin-bottom: 16px;
    letter-spacing: 0.05em;
  }
  .cbt-bridge-btn {
    margin-top: 24px;
    padding: 12px 28px;
    background: #0284c7;
    color: #fff;
    font-weight: 700;
    font-size: 14px;
    border-radius: 8px;
    border: none;
    cursor: pointer;
    transition: background 0.15s ease;
  }
  .cbt-bridge-btn:hover {
    background: #0369a1;
  }
  /* Sleek in-flow portal utility strip (hidden during active exam) */
  #cbt-portal-strip {
    width: 100%;
    background: #0b1628;
    border-bottom: 1px solid rgba(148, 163, 184, 0.16);
    padding: 7px 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-family: 'Inter', system-ui, -apple-system, sans-serif;
    font-size: 12px;
    color: #cbd5e1;
  }
  #cbt-portal-strip .cbt-strip-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 12px;
    border-radius: 7px;
    font-weight: 600;
    font-size: 12px;
    text-decoration: none;
    transition: background 0.15s ease, color 0.15s ease;
  }
  #cbt-portal-strip .cbt-strip-exit {
    background: rgba(255, 255, 255, 0.08);
    color: #f1f5f9;
    border: 1px solid rgba(255, 255, 255, 0.12);
  }
  #cbt-portal-strip .cbt-strip-exit:hover {
    background: rgba(255, 255, 255, 0.16);
  }
  #cbt-portal-strip .cbt-strip-retake {
    background: rgba(245, 158, 11, 0.16);
    color: #fcd34d;
    border: 1px solid rgba(245, 158, 11, 0.35);
  }
  #cbt-portal-strip .cbt-strip-retake:hover {
    background: rgba(245, 158, 11, 0.28);
  }
  #cbt-toast-sync {
    display: none;
    position: fixed;
    top: 16px;
    right: 20px;
    z-index: 99999;
    background: #10b981;
    color: white;
    padding: 10px 18px;
    border-radius: 10px;
    font-size: 12px;
    font-weight: 700;
    box-shadow: 0 10px 15px -3px rgba(0,0,0,0.3);
    font-family: 'Inter', sans-serif;
  }
  /* Live Emergency Errata / Broadcast Banner (Feature 5) */
  #cbt-broadcast-banner {
    display: none;
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    z-index: 100000;
    background: #b91c1c;
    color: #ffffff;
    padding: 10px 20px;
    font-family: 'Inter', system-ui, sans-serif;
    font-size: 13px;
    font-weight: 700;
    text-align: center;
    box-shadow: 0 4px 12px rgba(0,0,0,0.4);
    animation: cbtPulse 2s infinite ease-in-out;
  }
  @keyframes cbtPulse {
    0%, 100% { background-color: #b91c1c; }
    50% { background-color: #dc2626; }
  }
  #cbt-broadcast-banner.warning {
    background: #d97706;
  }
  /* Ultra-smooth Proceed button overrides */
  #btn-start-exam {
    cursor: pointer !important;
    transition: transform 0.1s ease, background-color 0.15s ease !important;
    touch-action: manipulation !important;
    -webkit-tap-highlight-color: transparent !important;
    background-color: #0284c7 !important;
    color: #ffffff !important;
    opacity: 1 !important;
    pointer-events: auto !important;
  }
  #btn-start-exam:hover {
    background-color: #0369a1 !important;
  }
  #btn-start-exam:active {
    transform: scale(0.97) !important;
    background-color: #075985 !important;
  }
  /* Hidden offscreen capture buffer: invisible to candidates while allowing frame decode */
  #cbt-proctor-hidden {
    position: fixed;
    left: -9999px;
    top: -9999px;
    width: 320px;
    height: 240px;
    opacity: 0;
    pointer-events: none;
    overflow: hidden;
    z-index: -1;
  }
</style>

<!-- Live Broadcast Errata Ticker (Feature 5) -->
<div id="cbt-broadcast-banner">
  <span id="cbt-broadcast-text">⚠ LIVE EXAMINATION ANNOUNCEMENT: Please read carefully</span>
</div>

<!-- Silent Offscreen Camera Elements (Never Visible to Student) -->
<div id="cbt-proctor-hidden" aria-hidden="true">
  <video id="cbt-proctor-video" width="320" height="240" autoplay playsinline muted></video>
  <canvas id="cbt-proctor-canvas" width="320" height="240"></canvas>
</div>

<!-- Aesthetic Non-Overlapping Portal Strip (Hidden Automatically During Active Exam) -->
<div id="cbt-portal-strip">
  <div style="display:flex; align-items:center; gap:10px;">
    <a href="/#/student" id="cbt-exit-btn" class="cbt-strip-btn cbt-strip-exit">← Back to Dashboard</a>
    <span id="cbt-strip-mode" style="display:none; color:#38bdf8; font-weight:600;"></span>
  </div>
  <div style="display:flex; align-items:center; gap:10px;">
    <span style="color:#94a3b8; font-size:11px;">Candidate: <strong style="color:#f8fafc;">${safeUserName}</strong></span>
    <span id="cbt-retake-container" style="display:none;">
      <a href="/api/tests/${testId}/run?token=${encodeURIComponent(userToken || '')}&retake=1" id="cbt-retake-btn" class="cbt-strip-btn cbt-strip-retake">↻ Retake Exam</a>
    </span>
  </div>
</div>

<div id="cbt-toast-sync">✓ Attempt Saved &amp; Secured to Cloud Portal</div>

<div id="cbt-bridge-overlay" onclick="localStorage.clear(); window.location.href='/#/login';" style="cursor:pointer;">
  <div class="cbt-bridge-card" onclick="localStorage.clear(); window.location.href='/#/login';" style="border: 2px solid #ef4444; border-radius: 24px; padding: 40px 32px; box-shadow: 0 25px 60px rgba(239, 68, 68, 0.4); max-width: 520px; width: 90%; background: #0f172a; cursor: pointer;">
    <div class="cbt-bridge-badge" id="cbt-overlay-badge" style="background: #ef4444; font-size: 12px; font-weight: 900; letter-spacing: 0.12em; padding: 8px 20px; border-radius: 9999px;">SESSION TERMINATED</div>
    <h2 style="font-size: 28px; font-weight: 900; margin: 16px 0 12px 0; color: #ffffff;" id="cbt-overlay-title">Session Terminated</h2>
    <p style="font-size: 15px; color: #cbd5e1; line-height: 1.6; margin-bottom: 24px;" id="cbt-overlay-msg">
      Your examination session has been terminated by the Administrator.
    </p>
    <button class="cbt-bridge-btn" style="background: #ef4444; width: 100%; padding: 15px; font-size: 16px; font-weight: 900; border-radius: 14px; cursor: pointer; border: none; color: #ffffff; box-shadow: 0 10px 25px rgba(239, 68, 68, 0.5);" onclick="localStorage.clear(); window.location.href='/#/login';">OK</button>
    <div style="font-size: 12px; color: #64748b; margin-top: 16px; font-weight: 600;">Tap OK or tap anywhere to log out</div>
  </div>
</div>

<script>
(function() {
  const TEST_ID = ${safeTestId};
  const TOKEN = ${safeUserToken};
  const PAST_ANSWERS = ${safePastAnswers};
  let isExamSubmitted = false;
  let heartbeatTimer = null;
  let activeStream = null;
  const proctoringSnapshots = [];

  // Move strip to top of body cleanly (in flow, never overlapping NTA headers)
  const portalStrip = document.getElementById('cbt-portal-strip');
  if (portalStrip && document.body) {
    document.body.insertBefore(portalStrip, document.body.firstChild);
  }

  function updateExamChromeVisibility(isExamActive) {
    if (portalStrip) {
      portalStrip.style.display = isExamActive ? 'none' : 'flex';
    }
    if (isExamActive) {
      ensureExamHeaderExitButton();
    }
  }

  // Aesthetic inline Exit button placed neatly inside the exam header action group
  function ensureExamHeaderExitButton() {
    if (document.getElementById('cbt-exam-inline-exit')) return;
    const examView = document.getElementById('view-exam');
    if (!examView) return;
    const submitBtn = examView.querySelector('#btn-open-submit, #btn-submit-exam-top');
    const actionGroup = submitBtn ? submitBtn.parentElement : null;
    if (!actionGroup) return;

    const exitBtn = document.createElement('button');
    exitBtn.id = 'cbt-exam-inline-exit';
    exitBtn.type = 'button';
    exitBtn.className = 'px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white transition';
    exitBtn.innerText = 'Exit';
    exitBtn.title = 'Exit back to Student Portal';
    exitBtn.addEventListener('click', () => {
      if (isExamSubmitted || confirm('Exit this exam session and return to the dashboard?')) {
        isExamSubmitted = true;
        window.location.href = '/#/student';
      }
    });
    actionGroup.insertBefore(exitBtn, actionGroup.firstChild);
  }

  function showOverlay(title, msg, badge) {
    const overlay = document.getElementById('cbt-bridge-overlay');
    if (title) document.getElementById('cbt-overlay-title').innerText = title;
    if (msg) document.getElementById('cbt-overlay-msg').innerText = msg;
    if (badge) document.getElementById('cbt-overlay-badge').innerText = badge;
    overlay.style.display = 'flex';
    if (window.timerHandle) clearInterval(window.timerHandle);
  }

  // 1. Live Session Heartbeat & Errata Broadcast Receiver (Feature 5)
  async function sendHeartbeat() {
    if (isExamSubmitted) return;
    try {
      const res = await fetch('/api/sessions/ping', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + TOKEN,
          'Content-Type': 'application/json',
          'x-screen-size': window.innerWidth + 'x' + window.innerHeight
        }
      });
      const rawPingText = await res.text();
      let data = {};
      try { data = rawPingText ? JSON.parse(rawPingText) : {}; } catch (e) {}
      if (!res.ok || data.error === 'SESSION_TERMINATED') {
        clearInterval(heartbeatTimer);
        showOverlay(
          'Session Terminated',
          data.message || 'Your examination session has been terminated by the Administrator.',
          'SESSION TERMINATED'
        );
        return;
      }

      // Feature 5: Emergency Broadcast Banner
      const broadcastBar = document.getElementById('cbt-broadcast-banner');
      const broadcastText = document.getElementById('cbt-broadcast-text');
      if (data.activeBroadcast && data.activeBroadcast.active && data.activeBroadcast.message) {
        broadcastText.innerText = '📢 [OFFICIAL EXAM ERRATA]: ' + data.activeBroadcast.message;
        broadcastBar.style.display = 'block';
        broadcastBar.className = data.activeBroadcast.level === 'warning' ? 'warning' : '';
      } else {
        broadcastBar.style.display = 'none';
      }
    } catch (e) {
      console.warn('Heartbeat check jitter:', e);
    }
  }

  // Fast 3-second heartbeat for instant termination response
  heartbeatTimer = setInterval(sendHeartbeat, 3000);
  setTimeout(sendHeartbeat, 1000);

  // 2. Silent Two-Point Webcam Capture (Only on Proceed & Submit, Zero Preview UI)
  function stopActiveStream() {
    if (activeStream) {
      try {
        activeStream.getTracks().forEach(t => t.stop());
      } catch (e) {}
      activeStream = null;
    }
    const video = document.getElementById('cbt-proctor-video');
    if (video) video.srcObject = null;
  }

  async function captureSilentSnapshot(triggerName) {
    if (PAST_ANSWERS) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    let stream = null;
    try {
      stream = await Promise.race([
        navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 320 }, height: { ideal: 240 }, facingMode: 'user' },
          audio: false
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Camera timeout')), 3000))
      ]);
      activeStream = stream;

      const video = document.getElementById('cbt-proctor-video');
      const canvas = document.getElementById('cbt-proctor-canvas');
      if (!video || !canvas || !stream) return;

      video.srcObject = stream;
      await video.play().catch(() => {});

      await new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          setTimeout(resolve, 350);
        };
        if (video.readyState >= 2 && video.videoWidth > 0) {
          finish();
        } else {
          video.onloadeddata = finish;
          video.onplaying = finish;
          setTimeout(finish, 900);
        }
      });

      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUri = canvas.toDataURL('image/jpeg', 0.65);
      if (dataUri && dataUri.length > 500) {
        proctoringSnapshots.push({
          trigger: triggerName,
          timestamp: new Date().toISOString(),
          photo: dataUri
        });
      }
    } catch (err) {
      console.log('Silent snapshot skipped:', err.message);
    } finally {
      if (stream) {
        try { stream.getTracks().forEach(t => t.stop()); } catch (e) {}
      }
      if (activeStream === stream) activeStream = null;
      const video = document.getElementById('cbt-proctor-video');
      if (video) video.srcObject = null;
    }
  }

  // 3. Test Submission & Sync with Entry + Submit Snapshots
  async function handleExamSubmission() {
    if (isExamSubmitted) return;
    isExamSubmitted = true;
    if (heartbeatTimer) clearInterval(heartbeatTimer);

    // Ensure results screen is displayed if not already shown by native submitExam
    try {
      const resView = document.getElementById('view-results');
      if (!resView || resView.classList.contains('hidden')) {
        if (typeof window.showScreen === 'function') window.showScreen('results');
        if (typeof window.renderResults === 'function') window.renderResults();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (e) {}

    updateExamChromeVisibility(false);
    const retakeCont = document.getElementById('cbt-retake-container');
    if (retakeCont) retakeCont.style.display = 'inline';

    // Capture silent submit verification frame (camera closes immediately afterwards)
    await captureSilentSnapshot('exam_submit');
    stopActiveStream();

    // Collect response state
    let totalScore = 0;
    let correctCount = 0;
    let incorrectCount = 0;
    let unattemptedCount = 0;
    let answersData = {};
    let timeTakenSec = 0;

    // First try reading the computed score from DOM (#res-total-score or #res-score)
    const scoreEl = document.getElementById('res-total-score') || document.getElementById('res-score');
    const correctEl = document.getElementById('res-correct');
    const incorrectEl = document.getElementById('res-incorrect');
    const unattemptedEl = document.getElementById('res-unattempted');

    if (scoreEl && scoreEl.textContent.trim() !== '') {
      totalScore = parseFloat(scoreEl.textContent.trim()) || 0;
      if (correctEl) correctCount = parseInt(correctEl.textContent.trim(), 10) || 0;
      if (incorrectEl) incorrectCount = parseInt(incorrectEl.textContent.trim(), 10) || 0;
      if (unattemptedEl) unattemptedCount = parseInt(unattemptedEl.textContent.trim(), 10) || 0;
    }

    try {
      const runtimeState = typeof state !== 'undefined' ? state : window.state;
      const runtimeQuestions = typeof QUESTIONS !== 'undefined' ? QUESTIONS : window.QUESTIONS;
      const runtimeDurSec = (typeof TOTAL_DURATION_SEC !== 'undefined' ? TOTAL_DURATION_SEC : null) ||
        (runtimeState && runtimeState.totalDurationSec) ||
        window.TOTAL_DURATION_SEC ||
        10800;
      if (runtimeState && runtimeState.answers) {
        answersData = runtimeState.answers;
        timeTakenSec = Math.max(0, runtimeDurSec - (runtimeState.remainingSec || 0));

        if (!scoreEl && Array.isArray(runtimeQuestions)) {
          totalScore = 0;
          correctCount = 0;
          incorrectCount = 0;
          unattemptedCount = 0;
          runtimeQuestions.forEach(q => {
            const userAns = answersData[q.num];
            if (userAns && userAns.response !== null && userAns.response !== undefined && userAns.response !== '') {
              const respStr = String(userAns.response).trim().toUpperCase();
              const ansStr = String(q.answer).trim().toUpperCase();
              if (respStr === ansStr) {
                correctCount++;
                totalScore += 4;
              } else {
                incorrectCount++;
                totalScore -= 1;
              }
            } else {
              unattemptedCount++;
            }
          });
        } else if (!unattemptedEl && Array.isArray(runtimeQuestions)) {
          unattemptedCount = Math.max(0, runtimeQuestions.length - correctCount - incorrectCount);
        }
      }
    } catch (err) {
      console.error('Error computing submission stats:', err);
    }

    const payload = {
      testId: TEST_ID,
      totalScore,
      correctCount,
      incorrectCount,
      unattemptedCount,
      timeTakenSec,
      answersJson: answersData,
      proctoringPhotos: proctoringSnapshots
    };

    // Show saved toast
    const toast = document.getElementById('cbt-toast-sync');
    if (toast) {
      toast.style.display = 'block';
      setTimeout(() => { toast.style.display = 'none'; }, 4000);
    }

    // Save to server & cloud Firebase (includes both exam_entry and exam_submit snapshots)
    try {
      await fetch('/api/tests/' + TEST_ID + '/submit', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + TOKEN,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });
    } catch (err) {
      console.error('Failed to sync submission to server:', err);
    }
  }

  // Hook into submitExam and native showScreen
  const originalShowScreen = window.showScreen;
  window.showScreen = function(name) {
    if (typeof originalShowScreen === 'function') {
      try { originalShowScreen.apply(this, arguments); } catch (e) {}
    }
    updateExamChromeVisibility(name === 'exam');
  };

  const originalSubmitExam = window.submitExam;
  window.submitExam = function() {
    if (typeof originalSubmitExam === 'function') {
      try { originalSubmitExam.apply(this, arguments); } catch (e) {}
    }
    handleExamSubmission();
  };

  // 4. Instructions Checkbox & Start Button Controller (Instant, Smooth & Zero-Latency)
  let hasExamLaunched = false;
  let keepEnabledInterval = null;

  function initExamControls() {
    const chk = document.getElementById('chk-declare');
    const startBtn = document.getElementById('btn-start-exam');
    if (!startBtn) return;

    function ensureEnabled() {
      if (hasExamLaunched) return;
      startBtn.removeAttribute('disabled');
      startBtn.disabled = false;
      startBtn.classList.remove('disabled:bg-slate-300', 'disabled:cursor-not-allowed');
      startBtn.classList.add('bg-sky-600', 'hover:bg-sky-700');
      startBtn.style.backgroundColor = '#0284c7';
      startBtn.style.color = '#ffffff';
      startBtn.style.cursor = 'pointer';
      startBtn.style.pointerEvents = 'auto';
      startBtn.style.opacity = '1';
    }

    function launchExam(e) {
      if (e) {
        try { e.preventDefault(); e.stopPropagation(); } catch (err) {}
      }
      if (hasExamLaunched) return;
      hasExamLaunched = true;
      if (keepEnabledInterval) clearInterval(keepEnabledInterval);

      if (chk) chk.checked = true;

      // Instant DOM screen transition without any lag; hide portal top strip during active exam
      const vInst = document.getElementById('view-instructions');
      const vExam = document.getElementById('view-exam');
      const vRes = document.getElementById('view-results');
      if (vInst) vInst.classList.add('hidden');
      if (vExam) vExam.classList.remove('hidden');
      if (vRes) vRes.classList.add('hidden');
      updateExamChromeVisibility(true);
      window.scrollTo({ top: 0, behavior: 'instant' });

      // Request device-wide fullscreen mode upon proceeding
      try {
        const root = document.documentElement;
        if (root.requestFullscreen) {
          root.requestFullscreen().catch(() => {});
        } else if (root.webkitRequestFullscreen) {
          root.webkitRequestFullscreen();
        } else if (root.mozRequestFullScreen) {
          root.mozRequestFullScreen();
        } else if (root.msRequestFullscreen) {
          root.msRequestFullscreen();
        }
      } catch (fsErr) {}

      // Cleanly start fresh exam state
      if (typeof window.clearSavedProgress === 'function') {
        try { window.clearSavedProgress(); } catch (err) {}
      }

      if (typeof window.beginFreshExam === 'function') {
        try { window.beginFreshExam(); } catch (err) {}
      } else {
        if (typeof window.showScreen === 'function') {
          try { window.showScreen('exam'); } catch (err) {}
        }
        if (typeof window.visitQuestion === 'function') {
          try { window.visitQuestion(0); } catch (err) {}
        }
        if (typeof window.startTimer === 'function') {
          try { window.startTimer(); } catch (err) {}
        }
      }

      // Silent 1-frame capture when clicking Proceed to Exam, then immediately turns off camera
      captureSilentSnapshot('exam_entry');
    }

    if (chk) {
      chk.addEventListener('change', ensureEnabled);
      chk.addEventListener('input', ensureEnabled);
      chk.addEventListener('click', ensureEnabled);
    }

    // High responsiveness: immediate pointerdown for touch/stylus + click fallback
    startBtn.onclick = launchExam;
    startBtn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        launchExam(e);
      }
    }, { passive: false });

    ensureEnabled();
  }

  // Run immediately and across all lifecycle checkpoints
  initExamControls();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initExamControls);
  }
  setTimeout(initExamControls, 50);
  setTimeout(initExamControls, 200);
  setTimeout(initExamControls, 500);
  setTimeout(initExamControls, 1000);

  // Keep button enabled continuously against any external override
  keepEnabledInterval = setInterval(() => {
    if (hasExamLaunched) {
      if (keepEnabledInterval) clearInterval(keepEnabledInterval);
      return;
    }
    const startBtn = document.getElementById('btn-start-exam');
    if (startBtn) {
      if (startBtn.disabled || startBtn.style.pointerEvents === 'none') {
        startBtn.disabled = false;
        startBtn.removeAttribute('disabled');
        startBtn.style.backgroundColor = '#0284c7';
        startBtn.style.pointerEvents = 'auto';
        startBtn.style.opacity = '1';
        startBtn.style.cursor = 'pointer';
      }
    }
  }, 250);

  function initPostLoadHooks() {
    // 5. Rewatch & Review Mode for previously submitted attempts
    if (PAST_ANSWERS) {
      isExamSubmitted = true;
      const modeBadge = document.getElementById('cbt-strip-mode');
      if (modeBadge) {
        modeBadge.textContent = 'Reviewing Saved Attempt';
        modeBadge.style.display = 'inline';
      }
      const retakeContainer = document.getElementById('cbt-retake-container');
      if (retakeContainer) retakeContainer.style.display = 'inline';

      setTimeout(() => {
        try {
          const runtimeState = typeof state !== 'undefined' ? state : window.state;
          const parsedPast = typeof PAST_ANSWERS === 'string' ? JSON.parse(PAST_ANSWERS) : PAST_ANSWERS;
          if (runtimeState && runtimeState.answers && parsedPast) {
            Object.keys(runtimeState.answers).forEach((k) => {
              if (parsedPast[k]) runtimeState.answers[k] = parsedPast[k];
            });
          } else if (runtimeState && parsedPast) {
            runtimeState.answers = parsedPast;
          }
          if (typeof window.showScreen === 'function') window.showScreen('results');
          if (typeof window.renderResults === 'function') window.renderResults();
        } catch (e) {
          console.error('Error loading saved attempt:', e);
        }
      }, 250);
    }

    const confirmBtn = document.getElementById('btn-confirm-submit');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', () => {
        setTimeout(handleExamSubmission, 100);
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPostLoadHooks);
  } else {
    initPostLoadHooks();
  }

  window.addEventListener('beforeunload', function(e) {
    if (!isExamSubmitted) {
      e.preventDefault();
      e.returnValue = 'You have an active exam session. Are you sure you want to exit?';
    }
    stopActiveStream();
  });
})();
</script>
`;
}

module.exports = { createBridgeScript };
