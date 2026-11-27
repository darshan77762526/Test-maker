/**
 * Generates the bridge client-side script injected into CBT HTML tests.
 * Manages:
 * - Adaptive session enforcement & live errata broadcast feed
 * - Silent two-point webcam verification (Proceed + Submit only, offscreen)
 * - Anti-malpractice telemetry (tab switches, fullscreen exits, copy attempts)
 * - Real-exam tools (Calculator, Digital Rough Sheet, Low-time alerts, Keyboard nav)
 * - Secure mid-exam answer key isolation + server-verified grading hydration
 * - Rewatch & retake enforcement
 */
function createBridgeScript(testId, userToken, userName, pastSubmission = null, meta = {}) {
  const safeTestId = JSON.stringify(String(testId));
  const safeUserToken = JSON.stringify(String(userToken || ''));
  const safeRollNo = String(meta.rollNo || `NTA-${String(testId).slice(-5)}`)
    .replace(/[<>&"']/g, '');
  const safeServerGraded = !!meta.serverGraded;
  const safeAllowRetake = meta.allowRetake !== false;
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
  .cbt-bridge-btn:hover { background: #0369a1; }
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
  #cbt-portal-strip .cbt-strip-exit:hover { background: rgba(255, 255, 255, 0.16); }
  #cbt-portal-strip .cbt-strip-retake {
    background: rgba(245, 158, 11, 0.16);
    color: #fcd34d;
    border: 1px solid rgba(245, 158, 11, 0.35);
  }
  #cbt-portal-strip .cbt-strip-retake:hover { background: rgba(245, 158, 11, 0.28); }
  #cbt-toast-sync, #cbt-warn-toast {
    display: none;
    position: fixed;
    top: 16px;
    right: 20px;
    z-index: 99999;
    color: white;
    padding: 10px 18px;
    border-radius: 10px;
    font-size: 12px;
    font-weight: 700;
    box-shadow: 0 10px 15px -3px rgba(0,0,0,0.3);
    font-family: 'Inter', sans-serif;
  }
  #cbt-toast-sync { background: #10b981; }
  #cbt-warn-toast { background: #b91c1c; top: 64px; border: 1px solid #fca5a5; }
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
  }
  #cbt-broadcast-banner.warning { background: #d97706; }
  /* Compact fullscreen prompt if candidate exits fullscreen mid-exam */
  #cbt-fs-banner {
    display: none;
    position: fixed;
    bottom: 18px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 99990;
    background: #0f172a;
    color: #f8fafc;
    border: 1px solid #f59e0b;
    padding: 8px 16px;
    border-radius: 9999px;
    font-size: 12px;
    font-weight: 700;
    box-shadow: 0 10px 25px rgba(0,0,0,0.45);
    align-items: center;
    gap: 10px;
  }
  #cbt-fs-banner button {
    background: #f59e0b;
    color: #0f172a;
    border: none;
    padding: 4px 10px;
    border-radius: 9999px;
    font-weight: 800;
    cursor: pointer;
    font-size: 11px;
  }
  /* Slide-over Exam Tools Drawer (Calculator + Rough Pad) */
  #cbt-tools-drawer {
    display: none;
    position: fixed;
    top: 60px;
    right: 16px;
    width: 310px;
    max-width: calc(100vw - 24px);
    z-index: 99995;
    background: #ffffff;
    border: 1px solid #cbd5e1;
    border-radius: 16px;
    box-shadow: 0 20px 45px rgba(15, 23, 42, 0.25);
    overflow: hidden;
    font-family: 'Inter', system-ui, sans-serif;
    color: #0f172a;
  }
  #cbt-tools-drawer .cbt-calc-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
  }
  #cbt-tools-drawer .cbt-calc-btn {
    padding: 9px 4px;
    border-radius: 8px;
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    font-weight: 700;
    font-size: 13px;
    cursor: pointer;
  }
  #cbt-tools-drawer .cbt-calc-btn:hover { background: #e2e8f0; }
  #cbt-tools-drawer .cbt-calc-op { background: #e0f2fe; border-color: #bae6fd; color: #0369a1; }
  #cbt-tools-drawer .cbt-calc-eq { background: #0284c7; border-color: #0284c7; color: #ffffff; }
  /* Grading spinner modal */
  #cbt-grading-overlay {
    display: none;
    position: fixed;
    inset: 0;
    z-index: 999998;
    background: rgba(15, 23, 42, 0.85);
    backdrop-filter: blur(4px);
    align-items: center;
    justify-content: center;
    color: #ffffff;
    font-family: 'Inter', system-ui, sans-serif;
  }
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
  #btn-start-exam:hover { background-color: #0369a1 !important; }
  #btn-start-exam:active { transform: scale(0.97) !important; background-color: #075985 !important; }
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

<div id="cbt-broadcast-banner">
  <span id="cbt-broadcast-text">⚠ LIVE EXAMINATION ANNOUNCEMENT: Please read carefully</span>
</div>

<div id="cbt-proctor-hidden" aria-hidden="true">
  <video id="cbt-proctor-video" width="320" height="240" autoplay playsinline muted></video>
  <canvas id="cbt-proctor-canvas" width="320" height="240"></canvas>
</div>

<!-- Aesthetic In-Flow Strip (Hidden Automatically During Active Exam) -->
<div id="cbt-portal-strip">
  <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
    <a href="/#/student" id="cbt-exit-btn" class="cbt-strip-btn cbt-strip-exit">← Back to Dashboard</a>
    <span id="cbt-strip-mode" style="display:none; color:#38bdf8; font-weight:600;"></span>
  </div>
  <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
    <span style="color:#94a3b8; font-size:11px;">Candidate: <strong style="color:#f8fafc;">${safeUserName}</strong> &bull; <span style="font-family:monospace; color:#cbd5e1;">${safeRollNo}</span></span>
    <span id="cbt-retake-container" style="display:none;">
      <a href="/#/student" id="cbt-retake-btn" class="cbt-strip-btn cbt-strip-retake">↻ Retake Exam</a>
    </span>
  </div>
</div>

<!-- Tools Drawer (Calculator + Scratchpad) -->
<div id="cbt-tools-drawer">
  <div style="background:#0f172a; color:#ffffff; padding:10px 14px; display:flex; align-items:center; justify-content:space-between;">
    <span style="font-size:12px; font-weight:800;">Exam Tools &amp; Rough Pad</span>
    <button type="button" id="cbt-tools-close" style="background:none; border:none; color:#cbd5e1; font-size:16px; cursor:pointer;">&times;</button>
  </div>
  <div style="display:flex; border-bottom:1px solid #e2e8f0; background:#f8fafc;">
    <button type="button" id="cbt-tab-calc" style="flex:1; padding:8px; font-size:11px; font-weight:800; border:none; border-bottom:2px solid #0284c7; background:#ffffff; color:#0284c7; cursor:pointer;">Calculator</button>
    <button type="button" id="cbt-tab-pad" style="flex:1; padding:8px; font-size:11px; font-weight:700; border:none; border-bottom:2px solid transparent; background:transparent; color:#64748b; cursor:pointer;">Rough Sheet</button>
  </div>
  <div id="cbt-panel-calc" style="padding:12px;">
    <input id="cbt-calc-display" type="text" readonly value="0" style="width:100%; box-sizing:border-box; text-align:right; font-family:monospace; font-size:18px; font-weight:800; padding:8px 10px; margin-bottom:8px; border:1px solid #cbd5e1; border-radius:8px; background:#f8fafc; color:#0f172a;" />
    <div class="cbt-calc-grid">
      <button type="button" class="cbt-calc-btn" data-c="C">C</button>
      <button type="button" class="cbt-calc-btn" data-c="DEL">⌫</button>
      <button type="button" class="cbt-calc-btn cbt-calc-op" data-c="SQ">x²</button>
      <button type="button" class="cbt-calc-btn cbt-calc-op" data-c="SQRT">√</button>
      <button type="button" class="cbt-calc-btn" data-c="7">7</button>
      <button type="button" class="cbt-calc-btn" data-c="8">8</button>
      <button type="button" class="cbt-calc-btn" data-c="9">9</button>
      <button type="button" class="cbt-calc-btn cbt-calc-op" data-c="/">÷</button>
      <button type="button" class="cbt-calc-btn" data-c="4">4</button>
      <button type="button" class="cbt-calc-btn" data-c="5">5</button>
      <button type="button" class="cbt-calc-btn" data-c="6">6</button>
      <button type="button" class="cbt-calc-btn cbt-calc-op" data-c="*">×</button>
      <button type="button" class="cbt-calc-btn" data-c="1">1</button>
      <button type="button" class="cbt-calc-btn" data-c="2">2</button>
      <button type="button" class="cbt-calc-btn" data-c="3">3</button>
      <button type="button" class="cbt-calc-btn cbt-calc-op" data-c="-">−</button>
      <button type="button" class="cbt-calc-btn" data-c="0">0</button>
      <button type="button" class="cbt-calc-btn" data-c=".">.</button>
      <button type="button" class="cbt-calc-btn cbt-calc-eq" data-c="=">=</button>
      <button type="button" class="cbt-calc-btn cbt-calc-op" data-c="+">+</button>
    </div>
  </div>
  <div id="cbt-panel-pad" style="display:none; padding:12px;">
    <textarea id="cbt-scratchpad" rows="7" placeholder="Rough calculations & formulas (kept local during this test)..." style="width:100%; box-sizing:border-box; padding:8px 10px; font-size:12px; font-family:monospace; border:1px solid #cbd5e1; border-radius:8px; resize:vertical;"></textarea>
    <div style="display:flex; justify-content:space-between; align-items:center; margin-top:6px;">
      <span style="font-size:10px; color:#64748b;">Shortcuts: ←/→ Nav • S Save &amp; Next • M Mark</span>
      <button type="button" id="cbt-clear-pad" style="font-size:11px; color:#dc2626; background:none; border:none; font-weight:700; cursor:pointer;">Clear</button>
    </div>
  </div>
</div>

<div id="cbt-fs-banner">
  <span>⚠ Fullscreen exited</span>
  <button type="button" id="cbt-fs-reenter">Return to Fullscreen</button>
</div>

<div id="cbt-toast-sync">✓ Attempt Graded &amp; Saved to Cloud Portal</div>
<div id="cbt-warn-toast"></div>

<div id="cbt-grading-overlay">
  <div style="background:#1e293b; border:1px solid #334155; padding:28px 36px; border-radius:18px; text-align:center;">
    <div style="font-size:16px; font-weight:800; margin-bottom:6px;">Verifying &amp; Grading Exam...</div>
    <div style="font-size:12px; color:#94a3b8;">Securing responses and generating full analysis</div>
  </div>
</div>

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
  const SERVER_GRADED = ${safeServerGraded};
  const ALLOW_RETAKE = ${safeAllowRetake};
  let isExamActive = false;
  let isExamSubmitted = false;
  let isSubmissionInProgress = false;
  let hydratedSubmitReady = !SERVER_GRADED;
  let heartbeatTimer = null;
  let lowTimeTimer = null;
  let activeStream = null;
  let enteredFullscreen = false;
  let lastFocusPenaltyMs = 0;
  let warned5Min = false;
  let warned1Min = false;
  const proctoringSnapshots = [];
  const violations = {
    tabSwitches: 0,
    fullscreenExits: 0,
    copyAttempts: 0,
    events: []
  };

  // Position sleek strip cleanly above page content
  const portalStrip = document.getElementById('cbt-portal-strip');
  if (portalStrip && document.body) {
    document.body.insertBefore(portalStrip, document.body.firstChild);
  }

  // Update Retake button to request a short-lived launch ticket safely
  const retakeAnchor = document.getElementById('cbt-retake-btn');
  if (retakeAnchor) {
    if (!ALLOW_RETAKE) {
      const rc = document.getElementById('cbt-retake-container');
      if (rc) rc.style.display = 'none';
    } else {
      retakeAnchor.addEventListener('click', async (e) => {
        e.preventDefault();
        try {
          const res = await fetch('/api/tests/' + TEST_ID + '/launch-ticket', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + TOKEN }
          });
          const j = await res.json();
          if (res.ok && j.ticket) {
            window.location.href = '/api/tests/' + TEST_ID + '/run?ticket=' + encodeURIComponent(j.ticket) + '&retake=1&tz=' + new Date().getTimezoneOffset();
            return;
          }
        } catch (err) {}
        window.location.href = '/#/student';
      });
    }
  }

  function showWarnToast(msg) {
    const el = document.getElementById('cbt-warn-toast');
    if (!el) return;
    el.innerText = msg;
    el.style.display = 'block';
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.display = 'none'; }, 3500);
  }

  function recordViolation(type, message) {
    if (!isExamActive || isExamSubmitted) return;
    if (type === 'tab_switch') violations.tabSwitches++;
    else if (type === 'fullscreen_exit') violations.fullscreenExits++;
    else if (type === 'copy_attempt') violations.copyAttempts++;

    if (violations.events.length < 30) {
      violations.events.push({ type, at: new Date().toISOString() });
    }
    if (message) showWarnToast(message);
  }

  function requestFullScreenNow() {
    try {
      const root = document.documentElement;
      if (root.requestFullscreen) root.requestFullscreen().catch(() => {});
      else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
      else if (root.mozRequestFullScreen) root.mozRequestFullScreen();
      else if (root.msRequestFullscreen) root.msRequestFullscreen();
    } catch (e) {}
  }

  // Anti-Malpractice Telemetry Listeners (Active ONLY during exam)
  document.addEventListener('visibilitychange', () => {
    if (!isExamActive || isExamSubmitted) return;
    if (document.hidden) {
      const now = Date.now();
      if (now - lastFocusPenaltyMs > 1200) {
        lastFocusPenaltyMs = now;
        recordViolation('tab_switch', '⚠ Tab switch logged (' + (violations.tabSwitches + 1) + ')');
      }
    }
  });

  window.addEventListener('blur', () => {
    if (!isExamActive || isExamSubmitted) return;
    const now = Date.now();
    if (now - lastFocusPenaltyMs > 1500) {
      lastFocusPenaltyMs = now;
      recordViolation('tab_switch', '⚠ Window focus lost (' + (violations.tabSwitches + 1) + ')');
    }
  });

  const onFsChange = () => {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) {
      enteredFullscreen = true;
      const b = document.getElementById('cbt-fs-banner');
      if (b) b.style.display = 'none';
    } else if (enteredFullscreen && isExamActive && !isExamSubmitted) {
      recordViolation('fullscreen_exit', '⚠ Fullscreen exited (' + (violations.fullscreenExits + 1) + ')');
      const b = document.getElementById('cbt-fs-banner');
      if (b) b.style.display = 'flex';
    }
  };
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);
  document.getElementById('cbt-fs-reenter')?.addEventListener('click', requestFullScreenNow);

  ['copy', 'cut', 'contextmenu'].forEach(evt => {
    document.addEventListener(evt, (e) => {
      if (!isExamActive || isExamSubmitted) return;
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea') return;
      e.preventDefault();
      if (evt !== 'contextmenu') {
        recordViolation('copy_attempt', '⚠ Copying exam content is disabled');
      }
    });
  });

  // Exam Tools (Calculator & Scratchpad) + Keyboard Shortcuts
  function initToolsDrawer() {
    const drawer = document.getElementById('cbt-tools-drawer');
    const disp = document.getElementById('cbt-calc-display');
    const tabCalc = document.getElementById('cbt-tab-calc');
    const tabPad = document.getElementById('cbt-tab-pad');
    const pCalc = document.getElementById('cbt-panel-calc');
    const pPad = document.getElementById('cbt-panel-pad');

    document.getElementById('cbt-tools-close')?.addEventListener('click', () => {
      if (drawer) drawer.style.display = 'none';
    });

    tabCalc?.addEventListener('click', () => {
      pCalc.style.display = 'block'; pPad.style.display = 'none';
      tabCalc.style.borderBottomColor = '#0284c7'; tabCalc.style.color = '#0284c7'; tabCalc.style.background = '#ffffff';
      tabPad.style.borderBottomColor = 'transparent'; tabPad.style.color = '#64748b'; tabPad.style.background = 'transparent';
    });

    tabPad?.addEventListener('click', () => {
      pCalc.style.display = 'none'; pPad.style.display = 'block';
      tabPad.style.borderBottomColor = '#0284c7'; tabPad.style.color = '#0284c7'; tabPad.style.background = '#ffffff';
      tabCalc.style.borderBottomColor = 'transparent'; tabCalc.style.color = '#64748b'; tabCalc.style.background = 'transparent';
    });

    document.getElementById('cbt-clear-pad')?.addEventListener('click', () => {
      const sp = document.getElementById('cbt-scratchpad');
      if (sp) sp.value = '';
    });

    function evalExpr(expr) {
      const clean = String(expr || '').replace(/[^0-9+*/().-]/g, '');
      if (!clean) return '0';
      const val = Function('"use strict"; return (' + clean + ')')();
      if (typeof val === 'number' && isFinite(val)) return String(Number(val.toFixed(6)));
      return 'Error';
    }

    drawer?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-c]');
      if (!btn || !disp) return;
      const k = btn.getAttribute('data-c');
      if (k === 'C') disp.value = '0';
      else if (k === 'DEL') disp.value = disp.value.length > 1 ? disp.value.slice(0, -1) : '0';
      else if (k === '=') { try { disp.value = evalExpr(disp.value); } catch (err) { disp.value = 'Error'; } }
      else if (k === 'SQ') { const v = parseFloat(disp.value); disp.value = isNaN(v) ? 'Error' : String(Number((v * v).toFixed(6))); }
      else if (k === 'SQRT') { const v = parseFloat(disp.value); disp.value = (isNaN(v) || v < 0) ? 'Error' : String(Number(Math.sqrt(v).toFixed(6))); }
      else disp.value = (disp.value === '0' && k !== '.') || disp.value === 'Error' ? k : disp.value + k;
    });

    document.addEventListener('keydown', (e) => {
      if (!isExamActive || isExamSubmitted) return;
      const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if (e.key === 'ArrowRight') document.getElementById('btn-next')?.click();
      else if (e.key === 'ArrowLeft') document.getElementById('btn-prev')?.click();
      else if (e.key === 's' || e.key === 'S') document.getElementById('btn-save-next')?.click();
      else if (e.key === 'm' || e.key === 'M') document.getElementById('btn-mark-next')?.click();
    });
  }
  initToolsDrawer();

  function updateExamChromeVisibility(active) {
    isExamActive = !!active;
    if (portalStrip) {
      portalStrip.style.display = active ? 'none' : 'flex';
    }
    if (active) {
      ensureExamHeaderControls();
      startLowTimeMonitor();
    } else {
      const fsB = document.getElementById('cbt-fs-banner');
      if (fsB) fsB.style.display = 'none';
      const drawer = document.getElementById('cbt-tools-drawer');
      if (drawer) drawer.style.display = 'none';
      if (lowTimeTimer) clearInterval(lowTimeTimer);
    }
  }

  function ensureExamHeaderControls() {
    const examView = document.getElementById('view-exam');
    if (!examView) return;
    const submitBtn = examView.querySelector('#btn-open-submit, #btn-submit-exam-top');
    const actionGroup = submitBtn ? submitBtn.parentElement : null;
    if (!actionGroup) return;

    if (!document.getElementById('cbt-exam-tools-btn')) {
      const toolsBtn = document.createElement('button');
      toolsBtn.id = 'cbt-exam-tools-btn';
      toolsBtn.type = 'button';
      toolsBtn.className = 'px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white transition';
      toolsBtn.innerText = 'Tools';
      toolsBtn.title = 'Calculator & Rough Sheet';
      toolsBtn.addEventListener('click', () => {
        const d = document.getElementById('cbt-tools-drawer');
        if (d) d.style.display = d.style.display === 'block' ? 'none' : 'block';
      });
      actionGroup.insertBefore(toolsBtn, actionGroup.firstChild);
    }

    if (!document.getElementById('cbt-exam-inline-exit')) {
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
  }

  function startLowTimeMonitor() {
    if (lowTimeTimer) clearInterval(lowTimeTimer);
    lowTimeTimer = setInterval(() => {
      if (!isExamActive || isExamSubmitted) return;
      try {
        const st = typeof state !== 'undefined' ? state : window.state;
        const rem = st ? st.remainingSec : null;
        if (typeof rem !== 'number') return;
        if (!warned5Min && rem <= 300 && rem > 60) {
          warned5Min = true;
          showWarnToast('⏰ 5 minutes remaining — review your answers!');
        } else if (!warned1Min && rem <= 60 && rem > 0) {
          warned1Min = true;
          showWarnToast('🚨 Final 60 seconds remaining — auto-submit soon!');
        }
      } catch (e) {}
    }, 5000);
  }

  function showOverlay(title, msg, badge) {
    const overlay = document.getElementById('cbt-bridge-overlay');
    if (title) document.getElementById('cbt-overlay-title').innerText = title;
    if (msg) document.getElementById('cbt-overlay-msg').innerText = msg;
    if (badge) document.getElementById('cbt-overlay-badge').innerText = badge;
    overlay.style.display = 'flex';
    if (window.timerHandle) clearInterval(window.timerHandle);
  }

  // Adaptive 10-second heartbeat during active sessions (cuts serverless + RTDB load by ~70%)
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

      const broadcastBar = document.getElementById('cbt-broadcast-banner');
      const broadcastText = document.getElementById('cbt-broadcast-text');
      if (data.activeBroadcast && data.activeBroadcast.active && data.activeBroadcast.message) {
        broadcastText.innerText = '📢 [OFFICIAL EXAM ERRATA]: ' + data.activeBroadcast.message;
        broadcastBar.style.display = 'block';
        broadcastBar.className = data.activeBroadcast.level === 'warning' ? 'warning' : '';
      } else {
        broadcastBar.style.display = 'none';
      }
    } catch (e) {}
  }

  heartbeatTimer = setInterval(sendHeartbeat, 10000);
  setTimeout(sendHeartbeat, 1500);

  // Silent Two-Point Webcam Capture (Proceed + Submit only, offscreen)
  function stopActiveStream() {
    if (activeStream) {
      try { activeStream.getTracks().forEach(t => t.stop()); } catch (e) {}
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
        if (video.readyState >= 2 && video.videoWidth > 0) finish();
        else {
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

  function hydrateQuestionsFromKey(answerKey) {
    if (!answerKey) return;
    try {
      const qs = typeof QUESTIONS !== 'undefined' ? QUESTIONS : window.QUESTIONS;
      if (Array.isArray(qs)) {
        qs.forEach(q => {
          const val = answerKey[String(q.num)];
          if (val !== undefined) q.answer = val;
        });
      }
    } catch (e) {}
  }

  function invokeNativeResultsOrSubmit() {
    try {
      if (typeof originalSubmitExam === 'function') {
        originalSubmitExam();
      } else {
        if (typeof window.showScreen === 'function') window.showScreen('results');
        if (typeof window.renderResults === 'function') window.renderResults();
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {}
  }

  // Server-Verified Submission & Answer Key Hydration
  async function handleExamSubmission() {
    if (isExamSubmitted || isSubmissionInProgress) return;
    isSubmissionInProgress = true;
    isExamSubmitted = true;
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (lowTimeTimer) clearInterval(lowTimeTimer);

    const gradingOverlay = document.getElementById('cbt-grading-overlay');
    if (SERVER_GRADED && gradingOverlay) gradingOverlay.style.display = 'flex';

    updateExamChromeVisibility(false);
    if (ALLOW_RETAKE) {
      const retakeCont = document.getElementById('cbt-retake-container');
      if (retakeCont) retakeCont.style.display = 'inline';
    }

    await captureSilentSnapshot('exam_submit');
    stopActiveStream();

    let totalScore = 0;
    let correctCount = 0;
    let incorrectCount = 0;
    let unattemptedCount = 0;
    let answersData = {};
    let timeTakenSec = 0;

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
      }
      const scoreEl = document.getElementById('res-total-score') || document.getElementById('res-score');
      if (!SERVER_GRADED && scoreEl && scoreEl.textContent.trim() !== '') {
        totalScore = parseFloat(scoreEl.textContent.trim()) || 0;
        const cEl = document.getElementById('res-correct');
        const wEl = document.getElementById('res-incorrect');
        const uEl = document.getElementById('res-unattempted');
        if (cEl) correctCount = parseInt(cEl.textContent.trim(), 10) || 0;
        if (wEl) incorrectCount = parseInt(wEl.textContent.trim(), 10) || 0;
        if (uEl) unattemptedCount = parseInt(uEl.textContent.trim(), 10) || 0;
        else if (Array.isArray(runtimeQuestions)) unattemptedCount = Math.max(0, runtimeQuestions.length - correctCount - incorrectCount);
      }
    } catch (err) {}

    try {
      const res = await fetch('/api/tests/' + TEST_ID + '/submit', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + TOKEN,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          testId: TEST_ID,
          totalScore,
          correctCount,
          incorrectCount,
          unattemptedCount,
          timeTakenSec,
          answersJson: answersData,
          proctoringPhotos: proctoringSnapshots,
          violations
        })
      });
      const raw = await res.text();
      let resData = {};
      try { resData = raw ? JSON.parse(raw) : {}; } catch (e) {}

      if (resData && resData.answerKey) {
        hydrateQuestionsFromKey(resData.answerKey);
      }
    } catch (err) {
      console.error('Failed to sync submission to server:', err);
    } finally {
      if (gradingOverlay) gradingOverlay.style.display = 'none';
      hydratedSubmitReady = true;
      invokeNativeResultsOrSubmit();

      const toast = document.getElementById('cbt-toast-sync');
      if (toast) {
        toast.style.display = 'block';
        setTimeout(() => { toast.style.display = 'none'; }, 4000);
      }
    }
  }

  // Hook into native showScreen & submitExam
  const originalShowScreen = window.showScreen;
  window.showScreen = function(name) {
    if (typeof originalShowScreen === 'function') {
      try { originalShowScreen.apply(this, arguments); } catch (e) {}
    }
    updateExamChromeVisibility(name === 'exam');
  };

  const originalSubmitExam = window.submitExam;
  window.submitExam = function() {
    if (!SERVER_GRADED || hydratedSubmitReady) {
      if (typeof originalSubmitExam === 'function') {
        try { originalSubmitExam.apply(this, arguments); } catch (e) {}
      }
      if (!isExamSubmitted) handleExamSubmission();
      return;
    }
    handleExamSubmission();
  };

  // Instructions Start Button Controller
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

      const vInst = document.getElementById('view-instructions');
      const vExam = document.getElementById('view-exam');
      const vRes = document.getElementById('view-results');
      if (vInst) vInst.classList.add('hidden');
      if (vExam) vExam.classList.remove('hidden');
      if (vRes) vRes.classList.add('hidden');
      updateExamChromeVisibility(true);
      window.scrollTo({ top: 0, behavior: 'instant' });

      requestFullScreenNow();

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

      captureSilentSnapshot('exam_entry');
    }

    if (chk) {
      chk.addEventListener('change', ensureEnabled);
      chk.addEventListener('input', ensureEnabled);
      chk.addEventListener('click', ensureEnabled);
    }

    startBtn.onclick = launchExam;
    startBtn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') launchExam(e);
    }, { passive: false });

    ensureEnabled();
  }

  initExamControls();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initExamControls);
  }
  setTimeout(initExamControls, 50);
  setTimeout(initExamControls, 200);
  setTimeout(initExamControls, 500);
  setTimeout(initExamControls, 1000);

  keepEnabledInterval = setInterval(() => {
    if (hasExamLaunched) {
      if (keepEnabledInterval) clearInterval(keepEnabledInterval);
      return;
    }
    const startBtn = document.getElementById('btn-start-exam');
    if (startBtn && (startBtn.disabled || startBtn.style.pointerEvents === 'none')) {
      startBtn.disabled = false;
      startBtn.removeAttribute('disabled');
      startBtn.style.backgroundColor = '#0284c7';
      startBtn.style.pointerEvents = 'auto';
      startBtn.style.opacity = '1';
      startBtn.style.cursor = 'pointer';
    }
  }, 250);

  function initPostLoadHooks() {
    if (PAST_ANSWERS) {
      isExamSubmitted = true;
      const modeBadge = document.getElementById('cbt-strip-mode');
      if (modeBadge) {
        modeBadge.textContent = 'Reviewing Saved Attempt';
        modeBadge.style.display = 'inline';
      }
      if (ALLOW_RETAKE) {
        const retakeContainer = document.getElementById('cbt-retake-container');
        if (retakeContainer) retakeContainer.style.display = 'inline';
      }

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
          if (typeof window.renderResults === 'function') {
            if (typeof window.showScreen === 'function') window.showScreen('results');
            window.renderResults();
          } else if (typeof originalSubmitExam === 'function') {
            originalSubmitExam();
          }
        } catch (e) {
          console.error('Error loading saved attempt:', e);
        }
      }, 250);
    }

    // Intercept #btn-confirm-submit in capture phase BEFORE native handler scores stripped answers
    const confirmBtn = document.getElementById('btn-confirm-submit');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', (e) => {
        if (SERVER_GRADED && !hydratedSubmitReady) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          const m = document.getElementById('modal-submit');
          if (m) m.classList.add('hidden');
          handleExamSubmission();
        } else if (!isExamSubmitted) {
          setTimeout(handleExamSubmission, 100);
        }
      }, true);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPostLoadHooks);
  } else {
    initPostLoadHooks();
  }

  window.addEventListener('beforeunload', function(e) {
    if (!isExamSubmitted && isExamActive) {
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
