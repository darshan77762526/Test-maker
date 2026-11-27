/**
 * Generates the bridge client-side script injected into CBT HTML tests.
 * Manages:
 * - Adaptive session enforcement & live errata broadcast feed
 * - Silent two-point webcam verification (Proceed + Submit only, offscreen)
 * - Anti-malpractice telemetry & optional configurable tab-switch auto-submit limit
 * - Mid-exam answer & timer recovery across browser crashes / iPad reloads
 * - Real-exam tools (Calculator, Digital Rough Sheet, Low-time alerts, Keyboard nav)
 * - Secure mid-exam answer key isolation + server-verified grading & custom marking hydration
 * - Personal Subject Analysis + Rewatch Question Bookmarking to Mistake Notebook
 * - Rewatch & retake enforcement
 */
function createBridgeScript(testId, userToken, userName, pastSubmission = null, meta = {}) {
  const safeTestId = JSON.stringify(String(testId));
  const safeUserToken = JSON.stringify(String(userToken || ''));
  const safeUserEmail = JSON.stringify(String(meta.userEmail || '').trim().toLowerCase());
  const safeRollNo = String(meta.rollNo || `NTA-${String(testId).slice(-5)}`)
    .replace(/[<>&"']/g, '');
  const safeServerGraded = !!meta.serverGraded;
  const safeAllowRetake = meta.allowRetake !== false;
  const safeTabSwitchLimit = Math.max(0, Number(meta.tabSwitchLimit) || 0);
  const safeMarkingScheme = JSON.stringify(meta.markingScheme || {});
  const safeSavedDraft = meta.savedDraft ? JSON.stringify(meta.savedDraft) : 'null';
  const safePastSummary = (pastSubmission && pastSubmission.serverSummary) ? JSON.stringify(pastSubmission.serverSummary) : 'null';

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
  #cbt-cheat-proof-modal {
    display: none;
    position: fixed;
    inset: 0;
    z-index: 1000010;
    background: rgba(15, 23, 42, 0.82);
    backdrop-filter: blur(5px);
    align-items: center;
    justify-content: center;
    padding: 16px;
    font-family: 'Inter', system-ui, sans-serif;
  }
  #cbt-cheat-proof-card {
    background: #ffffff;
    border: 2px solid #10b981;
    border-radius: 20px;
    max-width: 560px;
    width: 100%;
    padding: 24px;
    box-shadow: 0 25px 60px rgba(15, 23, 42, 0.45);
    text-align: center;
    color: #0f172a;
  }
  .cbt-proof-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    margin: 16px 0;
  }
  .cbt-proof-slot {
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    border-radius: 12px;
    padding: 8px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  }
  .cbt-proof-img {
    width: 100%;
    height: 150px;
    object-fit: cover;
    border-radius: 8px;
    border: 1px solid #cbd5e1;
    background: #0f172a;
  }
  .cbt-proof-fallback {
    width: 100%;
    height: 150px;
    border-radius: 8px;
    border: 1px dashed #cbd5e1;
    background: #f1f5f9;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 11px;
    font-weight: 600;
    color: #64748b;
    padding: 8px;
  }
  .cbt-proof-btn {
    width: 100%;
    padding: 11px 16px;
    border-radius: 12px;
    border: none;
    background: #059669;
    color: #ffffff;
    font-weight: 800;
    font-size: 13px;
    cursor: pointer;
  }
  .cbt-proof-btn:hover { background: #047857; }
  .cbt-bm-controls {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .cbt-bm-tag-select {
    padding: 4px 8px;
    border-radius: 8px;
    font-size: 11px;
    font-weight: 600;
    border: 1px solid #cbd5e1;
    background: #ffffff;
    color: #334155;
    cursor: pointer;
    font-family: 'Inter', system-ui, sans-serif;
  }
  .cbt-bm-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: 8px;
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    color: #334155;
    transition: all 0.15s ease;
  }
  .cbt-bm-btn.active {
    background: #fef3c7;
    border-color: #f59e0b;
    color: #92400e;
  }
  .cbt-live-save-btn {
    padding: 5px 10px;
    border-radius: 8px;
    font-size: 12px;
    font-weight: 700;
    border: 1px solid rgba(255, 255, 255, 0.22);
    background: rgba(255, 255, 255, 0.12);
    color: #ffffff;
    cursor: pointer;
    transition: all 0.15s ease;
  }
  .cbt-live-save-btn:hover { background: rgba(255, 255, 255, 0.22); }
  .cbt-live-save-btn.saved {
    background: rgba(245, 158, 11, 0.28);
    border-color: #fbbf24;
    color: #fde68a;
  }
  .cbt-qt-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 8px;
    border: 1px solid rgba(16, 185, 129, 0.45);
    background: rgba(16, 185, 129, 0.16);
    color: #a7f3d0;
    font-size: 11px;
    font-weight: 700;
    font-family: 'Inter', system-ui, sans-serif;
  }
  .cbt-qt-pill.cbt-qt-amber {
    border-color: rgba(245, 158, 11, 0.65);
    background: rgba(245, 158, 11, 0.22);
    color: #fde68a;
  }
  .cbt-qt-pill.cbt-qt-red {
    border-color: rgba(239, 68, 68, 0.75);
    background: rgba(239, 68, 68, 0.24);
    color: #fecaca;
  }
  .cbt-qt-select {
    background: rgba(15, 23, 42, 0.65);
    color: #f8fafc;
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 6px;
    font-size: 10px;
    font-weight: 700;
    padding: 2px 4px;
    cursor: pointer;
  }
  #cbt-qt-bar-wrap {
    width: 100%;
    height: 3px;
    background: rgba(148, 163, 184, 0.25);
    border-radius: 9999px;
    overflow: hidden;
    margin-top: 6px;
  }
  #cbt-qt-bar {
    height: 100%;
    width: 0%;
    background: #10b981;
    transition: width 0.35s ease, background-color 0.25s ease;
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

<div id="cbt-cheat-proof-modal">
  <div id="cbt-cheat-proof-card">
    <div style="display:inline-block; background:#dcfce7; color:#166534; font-size:11px; font-weight:800; letter-spacing:0.08em; padding:5px 14px; border-radius:9999px; border:1px solid #86efac;">
      PROCTORING VERIFICATION COMPLETE
    </div>
    <h2 id="cbt-proof-headline" style="font-size:20px; font-weight:900; color:#065f46; margin:14px 0 6px 0; line-height:1.3;">
      Congratulation for not being done cheating in the test
    </h2>
    <p style="font-size:12px; color:#475569; margin:0;">
      ${safeUserName} &bull; ${safeRollNo} &bull; Captured Identity Proof Frames
    </p>
    <div id="cbt-proof-photos-grid" class="cbt-proof-grid"></div>
    <button type="button" id="btn-close-cheat-proof" class="cbt-proof-btn">
      Continue to Scorecard
    </button>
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
  const USER_EMAIL = ${safeUserEmail};
  const PAST_ANSWERS = ${safePastAnswers};
  const PAST_SUMMARY = ${safePastSummary};
  const SERVER_GRADED = ${safeServerGraded};
  const PRACTICE_MODE = ${Boolean(meta.practiceMode)};
  const SHOW_CHEAT_PROOF_POPUP = ${Boolean(meta.showCheatProofPopup)};
  const HAS_NATIVE_Q_TIMER = !!document.getElementById('q-timer-pill');
  const ERROR_TAGS = ['Silly Mistake', 'Concept Gap', 'Formula Forgot', 'Time Pressure', 'Calculation Error'];
  const ALLOW_RETAKE = ${safeAllowRetake};
  const TAB_SWITCH_LIMIT = ${safeTabSwitchLimit};
  const MARKING_SCHEME = ${safeMarkingScheme};
  const SERVER_DRAFT = ${safeSavedDraft};
  const DRAFT_LS_KEY = 'cbt_draft_' + TEST_ID + '_' + USER_EMAIL;

  let isExamActive = false;
  let isExamSubmitted = false;
  let isSubmissionInProgress = false;
  let hydratedSubmitReady = !SERVER_GRADED;
  let heartbeatTimer = null;
  let lowTimeTimer = null;
  let qTimerInterval = null;
  let qTimerTargetSec = (() => {
    try {
      const saved = Number(localStorage.getItem('cbt_qtimer_target'));
      return [90, 120, 180].includes(saved) ? saved : 120;
    } catch (e) { return 120; }
  })();
  let localDraftTimer = null;
  let serverDraftTimer = null;
  let activeStream = null;
  let enteredFullscreen = false;
  let lastFocusPenaltyMs = 0;
  let warned5Min = false;
  let warned1Min = false;
  let autoTriggeredByTabLimit = false;
  let bookmarkedSet = new Set();
  const bookmarkedTagsMap = {};
  const hiddenStrictNodes = [];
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

  function showSyncToast(msg) {
    const toast = document.getElementById('cbt-toast-sync');
    if (!toast) return;
    toast.textContent = msg;
    toast.style.display = 'block';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { toast.style.display = 'none'; }, 3800);
  }

  function showWarnToast(msg) {
    const el = document.getElementById('cbt-warn-toast');
    if (!el) return;
    el.innerText = msg;
    el.style.display = 'block';
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.display = 'none'; }, 4000);
  }

  // Crash/Reload Recovery Helpers
  function buildDraftPayload() {
    try {
      const st = typeof state !== 'undefined' ? state : window.state;
      if (!st || !st.answers) return null;
      return {
        answers: st.answers,
        currentIdx: Number(st.currentIdx) || 0,
        remainingSec: Math.max(0, Number(st.remainingSec) || 0),
        violations: {
          tabSwitches: violations.tabSwitches,
          fullscreenExits: violations.fullscreenExits,
          copyAttempts: violations.copyAttempts
        },
        updatedAt: new Date().toISOString()
      };
    } catch (e) {
      return null;
    }
  }

  function persistLocalDraftNow() {
    if (!isExamActive || isExamSubmitted || PAST_ANSWERS) return;
    const payload = buildDraftPayload();
    if (!payload) return;
    try {
      localStorage.setItem(DRAFT_LS_KEY, JSON.stringify(payload));
    } catch (e) {}
  }

  async function syncServerDraftNow(useBeacon = false) {
    if (!isExamActive || isExamSubmitted || PAST_ANSWERS) return;
    const payload = buildDraftPayload();
    if (!payload) return;
    const bodyStr = JSON.stringify({
      answersJson: payload.answers,
      currentIdx: payload.currentIdx,
      remainingSec: payload.remainingSec,
      violations: payload.violations
    });
    if (useBeacon && navigator.sendBeacon) {
      try {
        fetch('/api/tests/' + TEST_ID + '/draft', {
          method: 'POST',
          keepalive: true,
          headers: { 'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
          body: bodyStr
        }).catch(() => {});
        return;
      } catch (e) {}
    }
    try {
      await fetch('/api/tests/' + TEST_ID + '/draft', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
        body: bodyStr
      });
    } catch (e) {}
  }

  function clearDraftCheckpoints() {
    try { localStorage.removeItem(DRAFT_LS_KEY); } catch (e) {}
    if (typeof window.clearSavedProgress === 'function') {
      try { window.clearSavedProgress(); } catch (e) {}
    }
  }

  function pickFreshestRecoveryDraft() {
    if (PAST_ANSWERS) return null;
    let lsDraft = null;
    try {
      const raw = localStorage.getItem(DRAFT_LS_KEY);
      if (raw) lsDraft = JSON.parse(raw);
    } catch (e) {}

    const candidates = [SERVER_DRAFT, lsDraft].filter(d => d && d.answers && Number(d.remainingSec) > 0);
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
    const chosen = candidates[0];
    if (chosen.updatedAt && (Date.now() - new Date(chosen.updatedAt).getTime() > 24 * 3600 * 1000)) {
      return null;
    }
    return chosen;
  }

  function startDraftCheckpointing() {
    if (localDraftTimer) clearInterval(localDraftTimer);
    if (serverDraftTimer) clearInterval(serverDraftTimer);
    localDraftTimer = setInterval(persistLocalDraftNow, 4000);
    serverDraftTimer = setInterval(() => { syncServerDraftNow(false); }, 18000);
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
        clearDraftCheckpoints();
        try {
          await fetch('/api/tests/' + TEST_ID + '/draft', {
            method: 'DELETE',
            headers: { 'Authorization': 'Bearer ' + TOKEN }
          }).catch(() => {});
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

  function recordViolation(type, message) {
    if (!isExamActive || isExamSubmitted) return;
    if (type === 'tab_switch') {
      violations.tabSwitches++;
      persistLocalDraftNow();
      syncServerDraftNow(true);
      if (TAB_SWITCH_LIMIT > 0) {
        if (violations.tabSwitches >= TAB_SWITCH_LIMIT) {
          if (!autoTriggeredByTabLimit) {
            autoTriggeredByTabLimit = true;
            showWarnToast('🚨 Tab switch limit (' + TAB_SWITCH_LIMIT + ') reached — auto-submitting exam now!');
            setTimeout(() => { handleExamSubmission(); }, 450);
          }
          return;
        }
        message = '⚠ Tab switch ' + violations.tabSwitches + '/' + TAB_SWITCH_LIMIT + ' — Reaching ' + TAB_SWITCH_LIMIT + ' switches auto-submits exam!';
      }
    } else if (type === 'fullscreen_exit') {
      violations.fullscreenExits++;
      persistLocalDraftNow();
    } else if (type === 'copy_attempt') {
      violations.copyAttempts++;
    }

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
      persistLocalDraftNow();
      syncServerDraftNow(true);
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

  window.addEventListener('pagehide', () => {
    if (isExamActive && !isExamSubmitted) {
      persistLocalDraftNow();
      syncServerDraftNow(true);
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

  // Save draft checkpoint right after candidate interacts during exam & refresh Q timer
  document.addEventListener('click', () => {
    if (isExamActive && !isExamSubmitted) {
      setTimeout(persistLocalDraftNow, 80);
      if (!HAS_NATIVE_Q_TIMER) setTimeout(syncPerQuestionTimer, 20);
      setTimeout(syncLiveSaveBtn, 20);
    }
  });
  document.addEventListener('input', () => {
    if (isExamActive && !isExamSubmitted) setTimeout(persistLocalDraftNow, 150);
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
      const raw = String(expr || '').trim();
      if (!raw) return '0';

      // Tokenize numbers, arithmetic operators, and parentheses without eval/Function
      const tokens = [];
      let i = 0;
      while (i < raw.length) {
        const ch = raw[i];
        if (/\\s/.test(ch)) { i++; continue; }
        if ((ch >= '0' && ch <= '9') || ch === '.') {
          let numStr = '';
          let dotCount = 0;
          while (i < raw.length && ((raw[i] >= '0' && raw[i] <= '9') || raw[i] === '.')) {
            if (raw[i] === '.') dotCount++;
            if (dotCount > 1) return 'Error';
            numStr += raw[i++];
          }
          if (numStr === '.') return 'Error';
          const parsed = Number(numStr);
          if (!Number.isFinite(parsed)) return 'Error';
          tokens.push({ type: 'num', value: parsed });
          continue;
        }
        if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '(' || ch === ')') {
          tokens.push({ type: ch, value: ch });
          i++;
          continue;
        }
        return 'Error';
      }

      if (tokens.length === 0) return '0';
      let pos = 0;

      function parseExpr(depth) {
        if (depth > 80) throw new Error('Nesting limit exceeded');
        let left = parseTerm(depth);
        while (pos < tokens.length && (tokens[pos].type === '+' || tokens[pos].type === '-')) {
          const op = tokens[pos++].type;
          const right = parseTerm(depth);
          left = op === '+' ? left + right : left - right;
        }
        return left;
      }

      function parseTerm(depth) {
        let left = parseFactor(depth);
        while (pos < tokens.length && (tokens[pos].type === '*' || tokens[pos].type === '/')) {
          const op = tokens[pos++].type;
          const right = parseFactor(depth);
          left = op === '*' ? left * right : left / right;
        }
        return left;
      }

      function parseFactor(depth) {
        if (pos >= tokens.length) throw new Error('Unexpected end of expression');
        const tok = tokens[pos];
        if (tok.type === '+' || tok.type === '-') {
          pos++;
          const v = parseFactor(depth + 1);
          return tok.type === '-' ? -v : v;
        }
        if (tok.type === '(') {
          pos++;
          const inner = parseExpr(depth + 1);
          if (pos >= tokens.length || tokens[pos].type !== ')') {
            throw new Error('Unmatched parenthesis');
          }
          pos++;
          return inner;
        }
        if (tok.type === 'num') {
          pos++;
          return tok.value;
        }
        throw new Error('Unexpected token');
      }

      try {
        const val = parseExpr(0);
        if (pos !== tokens.length || typeof val !== 'number' || !Number.isFinite(val)) {
          return 'Error';
        }
        const normalized = Object.is(val, -0) ? 0 : Number(val.toFixed(6));
        return String(normalized);
      } catch (err) {
        return 'Error';
      }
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

  function enforceStrictModeUi(hide) {
    if (PRACTICE_MODE) return;
    try {
      if (hide) {
        const keySel = document.getElementById('sel-keymode');
        if (keySel) {
          keySel.value = 'click';
          keySel.disabled = true;
          const wrap = keySel.closest('div');
          if (wrap) wrap.style.display = 'none';
        }

        const rtState = typeof state !== 'undefined' ? state : window.state;
        if (rtState) {
          rtState.autoShowKey = false;
          rtState.keyRevealedForCurrent = false;
        }

        const qScroll = document.getElementById('question-scroll-area');
        const qText = document.getElementById('q-text-box');
        const mcqBox = document.getElementById('mcq-container');
        const akToggle = document.getElementById('btn-toggle-ak-single');
        const akFullToggle = document.getElementById('btn-toggle-ak-full');
        const panel = (akToggle && akToggle.closest('.rounded-xl')) || (akFullToggle && akFullToggle.closest('.rounded-xl'));
        if (panel && (!qText || !panel.contains(qText)) && (!mcqBox || !panel.contains(mcqBox)) && (!qScroll || panel !== qScroll)) {
          if (panel.style.display !== 'none') {
            hiddenStrictNodes.push({ el: panel, prevDisplay: panel.style.display });
            panel.style.display = 'none';
          }
        }
        ['btn-toggle-ak-single', 'btn-toggle-ak-full', 'ak-inline-badge', 'ak-inline-detail', 'ak-inline-sol-wrap', 'ak-full-grid'].forEach(id => {
          const el = document.getElementById(id);
          if (el && el.style.display !== 'none') {
            hiddenStrictNodes.push({ el, prevDisplay: el.style.display });
            el.style.display = 'none';
          }
        });
      } else {
        while (hiddenStrictNodes.length > 0) {
          const item = hiddenStrictNodes.pop();
          if (item && item.el) item.el.style.display = item.prevDisplay || '';
        }
      }
    } catch (e) {}
  }

  function formatMmSs(totalSec) {
    const s = Math.max(0, Math.floor(Number(totalSec) || 0));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return mm + ':' + ss;
  }

  function syncPerQuestionTimer() {
    const pill = document.getElementById('q-timer-pill');
    const elapsedEl = document.getElementById('cbt-qt-elapsed');
    const targetEl = document.getElementById('cbt-qt-target');
    const bar = document.getElementById('cbt-qt-bar');
    if (!pill || !elapsedEl || !targetEl || !bar || HAS_NATIVE_Q_TIMER) return;

    let sec = 0;
    try {
      const st = typeof state !== 'undefined' ? state : window.state;
      const qs = typeof QUESTIONS !== 'undefined' ? QUESTIONS : window.QUESTIONS;
      const curQ = (Array.isArray(qs) && st && typeof st.currentIdx === 'number') ? qs[st.currentIdx] : null;
      if (curQ && st.answers && st.answers[curQ.num]) {
        sec = Math.max(0, Number(st.answers[curQ.num].timeSec) || 0);
      }
    } catch (e) {}

    const tgt = qTimerTargetSec || 120;
    elapsedEl.textContent = formatMmSs(sec);
    targetEl.textContent = '/ ' + formatMmSs(tgt);

    const pct = Math.min(100, Math.round((sec / tgt) * 100));
    bar.style.width = pct + '%';

    pill.classList.remove('cbt-qt-amber', 'cbt-qt-red');
    if (sec >= tgt) {
      pill.classList.add('cbt-qt-red');
      pill.setAttribute('data-state', 'red');
      bar.style.backgroundColor = '#ef4444';
    } else if (sec >= tgt * 0.75) {
      pill.classList.add('cbt-qt-amber');
      pill.setAttribute('data-state', 'amber');
      bar.style.backgroundColor = '#f59e0b';
    } else {
      pill.setAttribute('data-state', 'emerald');
      bar.style.backgroundColor = '#10b981';
    }
  }

  function ensurePerQuestionTimer() {
    if (HAS_NATIVE_Q_TIMER) return;
    const examView = document.getElementById('view-exam');
    if (!examView) return;
    const headerEl = examView.querySelector('header') || examView.firstElementChild;
    const submitBtn = examView.querySelector('#btn-open-submit, #btn-submit-exam-top');
    const actionGroup = submitBtn ? submitBtn.parentElement : headerEl;
    if (!headerEl || !actionGroup) return;

    if (!document.getElementById('q-timer-pill')) {
      const pill = document.createElement('div');
      pill.id = 'q-timer-pill';
      pill.className = 'cbt-qt-pill';
      pill.setAttribute('data-state', 'emerald');
      pill.innerHTML =
        '<span style="text-transform:uppercase; font-size:10px; opacity:0.9;">Q Time</span>' +
        '<span id="cbt-qt-elapsed" style="font-family:monospace; font-weight:800; font-size:12px;">00:00</span>' +
        '<span id="cbt-qt-target" style="font-family:monospace; font-size:11px; opacity:0.8;">/ 02:00</span>' +
        '<select id="cbt-qt-select" class="cbt-qt-select" title="Per-Question Target">' +
          '<option value="90"' + (qTimerTargetSec === 90 ? ' selected' : '') + '>90s</option>' +
          '<option value="120"' + (qTimerTargetSec === 120 ? ' selected' : '') + '>120s</option>' +
          '<option value="180"' + (qTimerTargetSec === 180 ? ' selected' : '') + '>180s</option>' +
        '</select>';
      actionGroup.insertBefore(pill, actionGroup.firstChild);

      const sel = pill.querySelector('#cbt-qt-select');
      if (sel) {
        sel.addEventListener('change', (e) => {
          const v = Number(e.target.value);
          if ([90, 120, 180].includes(v)) {
            qTimerTargetSec = v;
            try { localStorage.setItem('cbt_qtimer_target', String(v)); } catch (err) {}
            syncPerQuestionTimer();
          }
        });
      }
    } else {
      document.getElementById('q-timer-pill').style.display = 'inline-flex';
    }

    if (!document.getElementById('cbt-qt-bar-wrap')) {
      const barWrap = document.createElement('div');
      barWrap.id = 'cbt-qt-bar-wrap';
      barWrap.innerHTML = '<div id="cbt-qt-bar"></div>';
      headerEl.appendChild(barWrap);
    } else {
      document.getElementById('cbt-qt-bar-wrap').style.display = 'block';
    }

    syncPerQuestionTimer();
  }

  function updateExamChromeVisibility(active) {
    isExamActive = !!active;
    if (portalStrip) {
      portalStrip.style.display = active ? 'none' : 'flex';
    }
    if (active) {
      if (!PRACTICE_MODE && !PAST_ANSWERS && !isExamSubmitted) {
        enforceStrictModeUi(true);
      }
      ensureExamHeaderControls();
      ensurePerQuestionTimer();
      startLowTimeMonitor();
      startDraftCheckpointing();
      if (qTimerInterval) clearInterval(qTimerInterval);
      if (!HAS_NATIVE_Q_TIMER) {
        qTimerInterval = setInterval(syncPerQuestionTimer, 400);
      }
      loadMyBookmarkedSet();
    } else {
      const fsB = document.getElementById('cbt-fs-banner');
      if (fsB) fsB.style.display = 'none';
      const drawer = document.getElementById('cbt-tools-drawer');
      if (drawer) drawer.style.display = 'none';
      if (!HAS_NATIVE_Q_TIMER) {
        const qp = document.getElementById('q-timer-pill');
        if (qp) qp.style.display = 'none';
        const qbw = document.getElementById('cbt-qt-bar-wrap');
        if (qbw) qbw.style.display = 'none';
      }
      if (lowTimeTimer) clearInterval(lowTimeTimer);
      if (localDraftTimer) clearInterval(localDraftTimer);
      if (serverDraftTimer) clearInterval(serverDraftTimer);
      if (qTimerInterval) clearInterval(qTimerInterval);
    }
  }

  function ensureExamHeaderControls() {
    const examView = document.getElementById('view-exam');
    if (!examView) return;
    const submitBtn = examView.querySelector('#btn-open-submit, #btn-submit-exam-top');
    const actionGroup = submitBtn ? submitBtn.parentElement : null;
    if (!actionGroup) return;

    if (!document.getElementById('cbt-exam-save-q')) {
      const saveQBtn = document.createElement('button');
      saveQBtn.id = 'cbt-exam-save-q';
      saveQBtn.type = 'button';
      saveQBtn.className = 'cbt-live-save-btn';
      saveQBtn.textContent = '☆ Save Q';
      saveQBtn.title = 'Save current question to Mistake Notebook';
      saveQBtn.addEventListener('click', async () => {
        const info = getActiveLiveQuestionInfo();
        if (!info || !info.qNum) return;
        saveQBtn.disabled = true;
        try {
          const { curQ, qNum, userResponse } = info;
          const res = await fetch('/api/tests/bookmarks', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              testId: TEST_ID,
              testTitle: document.title || 'CBT Paper',
              qNum,
              subject: curQ ? (curQ.subject || 'General') : 'General',
              qType: curQ ? (curQ.type || 'MCQ') : 'MCQ',
              qText: curQ ? (curQ.text || '') : '',
              options: curQ && Array.isArray(curQ.options) ? curQ.options : [],
              userResponse,
              officialAnswer: PRACTICE_MODE && curQ && curQ.answer ? String(curQ.answer) : '',
              errorTag: bookmarkedTagsMap[qNum] || '',
              toggle: true
            })
          });
          const data = await res.json();
          if (res.ok) {
            if (data.bookmarked) {
              bookmarkedSet.add(qNum);
              showSyncToast('★ Saved Q.' + qNum + ' to Mistake Notebook');
            } else {
              bookmarkedSet.delete(qNum);
              bookmarkedTagsMap[qNum] = '';
              showSyncToast('Removed Q.' + qNum + ' from Mistake Notebook');
            }
            syncLiveSaveBtn();
          }
        } catch (err) {}
        saveQBtn.disabled = false;
      });
      actionGroup.insertBefore(saveQBtn, actionGroup.firstChild);
      syncLiveSaveBtn();
    }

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
      exitBtn.title = 'Save progress & exit to Student Portal';
      exitBtn.addEventListener('click', async () => {
        if (isExamSubmitted || confirm('Save current answers & timer and return to the dashboard?')) {
          persistLocalDraftNow();
          await syncServerDraftNow(true);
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

  // Adaptive 10-second heartbeat during active sessions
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
        const title = data.reason === 'account_disabled_by_admin' ? 'Account Disabled' : 'Session Terminated';
        showOverlay(
          title,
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

  function hydrateQuestionsFromKey(answerKey, solImgMap, solutionMap) {
    if (!answerKey && !solImgMap && !solutionMap) return;
    try {
      const qs = typeof QUESTIONS !== 'undefined' ? QUESTIONS : window.QUESTIONS;
      if (Array.isArray(qs)) {
        qs.forEach(q => {
          const k = String(q.num);
          if (answerKey && answerKey[k] !== undefined) q.answer = answerKey[k];
          if (solImgMap && solImgMap[k]) q.solImg = solImgMap[k];
          if (solutionMap && solutionMap[k]) q.solution = solutionMap[k];
        });
      }
    } catch (e) {}
  }

  function escBridgeText(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showCheatProofModal(snapshots) {
    const modal = document.getElementById('cbt-cheat-proof-modal');
    const grid = document.getElementById('cbt-proof-photos-grid');
    if (!modal || !grid) return;

    const list = Array.isArray(snapshots)
      ? snapshots.filter(s => s && typeof s.photo === 'string' && s.photo.startsWith('data:image/'))
      : [];
    const chosen = list.length >= 2
      ? [list[0], list[list.length - 1]]
      : list.length === 1
        ? [list[0], null]
        : [null, null];
    const labels = ['Proof Image 1 (Test Start)', 'Proof Image 2 (Test Submit)'];

    grid.innerHTML = '';
    chosen.forEach((snap, idx) => {
      const slot = document.createElement('div');
      slot.className = 'cbt-proof-slot';

      const cap = document.createElement('div');
      cap.style.cssText = 'font-size:11px; font-weight:700; color:#334155;';
      cap.textContent = labels[idx] || ('Proof Image ' + (idx + 1));

      if (snap && snap.photo) {
        const img = document.createElement('img');
        img.className = 'cbt-proof-img';
        img.alt = labels[idx];
        img.src = snap.photo;
        slot.appendChild(img);
      } else {
        const fb = document.createElement('div');
        fb.className = 'cbt-proof-fallback';
        fb.textContent = 'Camera frame not captured';
        slot.appendChild(fb);
      }

      slot.appendChild(cap);
      if (snap && snap.timestamp) {
        const tsEl = document.createElement('div');
        tsEl.style.cssText = 'font-size:10px; color:#64748b; font-family:monospace;';
        try { tsEl.textContent = new Date(snap.timestamp).toLocaleTimeString(); } catch (e) {}
        slot.appendChild(tsEl);
      }
      grid.appendChild(slot);
    });

    const closeBtn = document.getElementById('btn-close-cheat-proof');
    if (closeBtn && !closeBtn._cbtBound) {
      closeBtn._cbtBound = true;
      closeBtn.addEventListener('click', () => {
        modal.style.display = 'none';
      });
    }
    if (!modal._cbtBackdropBound) {
      modal._cbtBackdropBound = true;
      modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.style.display = 'none';
      });
    }
    modal.style.display = 'flex';
  }

  // Ensure displayed scorecard reflects custom marking schemes, bonus drops & subject breakdown
  function applyServerSummaryToScorecard(summary) {
    if (!summary) return;
    try {
      const setTxt = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.textContent = String(v);
      };
      setTxt('res-total-score', summary.totalScore);
      setTxt('res-score', summary.totalScore);
      setTxt('res-correct', summary.correctCount);
      setTxt('res-incorrect', summary.incorrectCount);
      setTxt('res-unattempted', summary.unattemptedCount);
      setTxt('res-accuracy', summary.accuracy + '%');

      // Inject/update clean Subject-Wise Analysis panel above #review-list
      const reviewList = document.getElementById('review-list');
      if (reviewList && Array.isArray(summary.subjectStats) && summary.subjectStats.length > 0) {
        let box = document.getElementById('cbt-subject-analysis-box');
        if (!box) {
          box = document.createElement('div');
          box.id = 'cbt-subject-analysis-box';
          box.style.cssText = 'background:#ffffff; border:1px solid #cbd5e1; border-radius:14px; padding:16px; margin-bottom:16px; font-family:Inter,system-ui,sans-serif;';
          reviewList.parentElement.insertBefore(box, reviewList);
        }
        const rowsHtml = summary.subjectStats.map(s => (
          '<tr style="border-top:1px solid #e2e8f0;">' +
            '<td style="padding:8px 10px; font-weight:700; color:#0f172a;">' + escBridgeText(s.subject) + '</td>' +
            '<td style="padding:8px 10px; text-align:center; font-weight:800; color:#0369a1;">' + s.score + ' / ' + s.maxMarks + '</td>' +
            '<td style="padding:8px 10px; text-align:center; font-weight:700; color:#047857;">' + s.accuracy + '%</td>' +
            '<td style="padding:8px 10px; text-align:center; font-size:12px;"><span style="color:#059669;font-weight:700;">' + s.correct + '</span> / <span style="color:#dc2626;font-weight:700;">' + s.incorrect + '</span> / <span style="color:#64748b;">' + s.unattempted + '</span></td>' +
            '<td style="padding:8px 10px; text-align:center; font-family:monospace; color:#475569;">' + Math.round((s.timeSec || 0) / 60) + 'm (' + (s.avgTimeSec || 0) + 's/Q)</td>' +
          '</tr>'
        )).join('');
        box.innerHTML =
          '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">' +
            '<h4 style="margin:0; font-size:13px; font-weight:800; color:#0f172a;">Personal Subject-Wise Performance &amp; Pacing</h4>' +
            '<span style="font-size:11px; color:#64748b;">Score: <strong>' + summary.totalScore + ' / ' + summary.maxMarks + '</strong></span>' +
          '</div>' +
          '<div style="overflow-x:auto;">' +
            '<table style="width:100%; border-collapse:collapse; font-size:12px; text-align:left;">' +
              '<thead><tr style="background:#f8fafc; color:#475569; text-transform:uppercase; font-size:10px;">' +
                '<th style="padding:8px 10px;">Subject</th><th style="padding:8px 10px; text-align:center;">Marks</th><th style="padding:8px 10px; text-align:center;">Accuracy</th><th style="padding:8px 10px; text-align:center;">C / W / U</th><th style="padding:8px 10px; text-align:center;">Time</th>' +
              '</tr></thead>' +
              '<tbody>' + rowsHtml + '</tbody>' +
            '</table>' +
          '</div>';
      }
    } catch (e) {}
  }

  function getActiveLiveQuestionInfo() {
    try {
      const st = typeof state !== 'undefined' ? state : window.state;
      const qs = typeof QUESTIONS !== 'undefined' ? QUESTIONS : window.QUESTIONS;
      const curQ = (Array.isArray(qs) && st && typeof st.currentIdx === 'number') ? qs[st.currentIdx] : null;
      if (!curQ) return null;
      const qNum = String(curQ.num);
      const ansEntry = st.answers ? st.answers[qNum] : null;
      const userResponse = ansEntry && ansEntry.response !== null && ansEntry.response !== undefined ? String(ansEntry.response) : '';
      return { curQ, qNum, userResponse };
    } catch (e) {
      return null;
    }
  }

  function syncLiveSaveBtn() {
    const btn = document.getElementById('cbt-exam-save-q');
    if (!btn) return;
    const info = getActiveLiveQuestionInfo();
    const qNum = info ? info.qNum : null;
    const isSaved = !!(qNum && bookmarkedSet.has(qNum));
    btn.className = 'cbt-live-save-btn' + (isSaved ? ' saved' : '');
    btn.textContent = isSaved ? '★ Saved' : '☆ Save Q';
  }

  // Mistake Notebook Bookmark & Error-Reason Tag Controls on Review Cards
  async function loadMyBookmarkedSet() {
    try {
      const res = await fetch('/api/tests/bookmarks', {
        headers: { 'Authorization': 'Bearer ' + TOKEN }
      });
      if (!res.ok) return;
      const data = await res.json();
      const mine = (data.bookmarks || []).filter(b => String(b.testId) === String(TEST_ID));
      bookmarkedSet = new Set(mine.map(b => String(b.qNum)));
      mine.forEach(b => {
        bookmarkedTagsMap[String(b.qNum)] = b.errorTag || '';
      });
      syncLiveSaveBtn();
      decorateReviewCards();
    } catch (e) {}
  }

  function decorateReviewCards() {
    const list = document.getElementById('review-list');
    if (!list) return;
    const qs = typeof QUESTIONS !== 'undefined' ? QUESTIONS : window.QUESTIONS;
    const st = typeof state !== 'undefined' ? state : window.state;
    const cards = Array.from(list.children);
    cards.forEach(card => {
      const txt = card.textContent || '';
      const m = txt.match(/(?:Q\\.?|Question)\\s*(\\d+)/i);
      if (!m) return;
      const qNum = m[1];
      const isBm = bookmarkedSet.has(String(qNum));
      const curTag = bookmarkedTagsMap[String(qNum)] || '';

      const existingBtn = card.querySelector('.cbt-bm-btn');
      if (existingBtn) {
        existingBtn.className = 'cbt-bm-btn' + (isBm ? ' active' : '');
        existingBtn.textContent = isBm ? '★ Bookmarked' : '☆ Bookmark';
        const existingSel = card.querySelector('.cbt-bm-tag-select');
        if (existingSel && existingSel.value !== curTag) {
          existingSel.value = curTag;
        }
        return;
      }

      const qObj = Array.isArray(qs) ? qs.find(x => String(x.num) === String(qNum)) : null;
      const ansEntry = st && st.answers ? st.answers[qNum] : null;

      const controls = document.createElement('span');
      controls.className = 'cbt-bm-controls';

      const tagSelect = document.createElement('select');
      tagSelect.className = 'cbt-bm-tag-select';
      tagSelect.title = 'Tag Error Reason (saves to Mistake Notebook)';
      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = 'Error Reason...';
      tagSelect.appendChild(emptyOpt);
      ERROR_TAGS.forEach(t => {
        const opt = document.createElement('option');
        opt.value = t;
        opt.textContent = t;
        tagSelect.appendChild(opt);
      });
      tagSelect.value = curTag;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cbt-bm-btn' + (isBm ? ' active' : '');
      btn.textContent = isBm ? '★ Bookmarked' : '☆ Bookmark';

      async function saveBookmarkRequest({ toggle, errorTag }) {
        const res = await fetch('/api/tests/bookmarks', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            testId: TEST_ID,
            testTitle: document.title || 'CBT Paper',
            qNum,
            subject: qObj ? qObj.subject : 'General',
            qType: qObj ? qObj.type : 'MCQ',
            qText: qObj ? qObj.text : '',
            options: qObj && Array.isArray(qObj.options) ? qObj.options : [],
            userResponse: ansEntry && ansEntry.response ? String(ansEntry.response) : '',
            officialAnswer: qObj && qObj.answer ? String(qObj.answer) : '',
            errorTag: errorTag || '',
            toggle: !!toggle
          })
        });
        const data = await res.json();
        return { res, data };
      }

      tagSelect.addEventListener('change', async () => {
        const chosenTag = tagSelect.value || '';
        tagSelect.disabled = true;
        btn.disabled = true;
        try {
          const { res, data } = await saveBookmarkRequest({ toggle: false, errorTag: chosenTag });
          if (res.ok && data.bookmarked) {
            bookmarkedSet.add(String(qNum));
            bookmarkedTagsMap[String(qNum)] = chosenTag;
            btn.className = 'cbt-bm-btn active';
            btn.textContent = '★ Bookmarked';
            showSyncToast(chosenTag ? '★ Q.' + qNum + ' tagged "' + chosenTag + '" in Mistake Notebook' : '★ Updated Q.' + qNum + ' in Mistake Notebook');
          }
        } catch (err) {}
        tagSelect.disabled = false;
        btn.disabled = false;
      });

      btn.addEventListener('click', async () => {
        btn.disabled = true;
        tagSelect.disabled = true;
        try {
          const { res, data } = await saveBookmarkRequest({ toggle: true, errorTag: tagSelect.value || '' });
          if (res.ok) {
            if (data.bookmarked) {
              bookmarkedSet.add(String(qNum));
              bookmarkedTagsMap[String(qNum)] = tagSelect.value || '';
              btn.className = 'cbt-bm-btn active';
              btn.textContent = '★ Bookmarked';
              showSyncToast('★ Saved Q.' + qNum + ' to Mistake Notebook');
            } else {
              bookmarkedSet.delete(String(qNum));
              bookmarkedTagsMap[String(qNum)] = '';
              tagSelect.value = '';
              btn.className = 'cbt-bm-btn';
              btn.textContent = '☆ Bookmark';
              showSyncToast('Removed Q.' + qNum + ' from Mistake Notebook');
            }
          }
        } catch (err) {}
        btn.disabled = false;
        tagSelect.disabled = false;
      });

      controls.appendChild(tagSelect);
      controls.appendChild(btn);

      const headerRow = card.firstElementChild;
      if (headerRow && headerRow.tagName === 'DIV') {
        headerRow.appendChild(controls);
      } else {
        card.insertBefore(controls, card.firstChild);
      }
    });
  }

  const revListEl = document.getElementById('review-list');
  if (revListEl && typeof MutationObserver !== 'undefined') {
    const obs = new MutationObserver(() => decorateReviewCards());
    obs.observe(revListEl, { childList: true });
  }

  function invokeNativeResultsOrSubmit(serverSummary) {
    try {
      if (typeof originalSubmitExam === 'function') {
        originalSubmitExam();
      } else {
        if (typeof window.showScreen === 'function') window.showScreen('results');
        if (typeof window.renderResults === 'function') window.renderResults();
      }
      if (serverSummary) applyServerSummaryToScorecard(serverSummary);
      setTimeout(() => { decorateReviewCards(); loadMyBookmarkedSet(); }, 120);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {}
  }

  // Server-Verified Submission & Answer Key Hydration
  async function handleExamSubmission() {
    if (isSubmissionInProgress || (isExamSubmitted && hydratedSubmitReady && !autoTriggeredByTabLimit)) return;
    isSubmissionInProgress = true;
    isExamSubmitted = true;
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (lowTimeTimer) clearInterval(lowTimeTimer);
    if (localDraftTimer) clearInterval(localDraftTimer);
    if (serverDraftTimer) clearInterval(serverDraftTimer);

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

    let resSummary = null;
    let showCheatProofOnSubmit = SHOW_CHEAT_PROOF_POPUP;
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

      if (resData && typeof resData.showCheatProofPopup === 'boolean') {
        showCheatProofOnSubmit = resData.showCheatProofPopup;
      }
      if (resData && (resData.answerKey || resData.solImgMap || resData.solutionMap)) {
        hydrateQuestionsFromKey(
          resData.answerKey,
          resData.solImgMap || (resData.serverSummary && resData.serverSummary.solImgMap),
          resData.solutionMap || (resData.serverSummary && resData.serverSummary.solutionMap)
        );
      }
      if (resData && resData.serverSummary) {
        resSummary = resData.serverSummary;
      }
      clearDraftCheckpoints();
    } catch (err) {
      console.error('Failed to sync submission to server:', err);
    } finally {
      if (gradingOverlay) gradingOverlay.style.display = 'none';
      hydratedSubmitReady = true;
      enforceStrictModeUi(false);
      invokeNativeResultsOrSubmit(resSummary);
      showSyncToast('✓ Attempt Graded & Saved to Cloud Portal');
      if (showCheatProofOnSubmit && !PAST_ANSWERS) {
        showCheatProofModal(proctoringSnapshots);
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
      clearDraftCheckpoints();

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

      if (!PRACTICE_MODE && !PAST_ANSWERS) {
        enforceStrictModeUi(true);
      }
      syncPerQuestionTimer();
      persistLocalDraftNow();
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

  function restoreInProgressDraft(draft) {
    if (!draft) return false;
    try {
      const runtimeState = typeof state !== 'undefined' ? state : window.state;
      if (!runtimeState) return false;

      hasExamLaunched = true;
      if (keepEnabledInterval) clearInterval(keepEnabledInterval);

      if (draft.answers && runtimeState.answers) {
        Object.keys(draft.answers).forEach(k => {
          if (draft.answers[k]) runtimeState.answers[k] = draft.answers[k];
        });
      }
      if (typeof draft.remainingSec === 'number' && draft.remainingSec > 0) {
        runtimeState.remainingSec = draft.remainingSec;
      }
      if (typeof draft.currentIdx === 'number' && draft.currentIdx >= 0) {
        runtimeState.currentIdx = draft.currentIdx;
      }
      if (draft.violations) {
        violations.tabSwitches = Number(draft.violations.tabSwitches) || 0;
        violations.fullscreenExits = Number(draft.violations.fullscreenExits) || 0;
        violations.copyAttempts = Number(draft.violations.copyAttempts) || 0;
      }

      const vInst = document.getElementById('view-instructions');
      const vExam = document.getElementById('view-exam');
      const vRes = document.getElementById('view-results');
      if (vInst) vInst.classList.add('hidden');
      if (vExam) vExam.classList.remove('hidden');
      if (vRes) vRes.classList.add('hidden');

      updateExamChromeVisibility(true);
      if (typeof window.showScreen === 'function') window.showScreen('exam');
      if (typeof window.visitQuestion === 'function') window.visitQuestion(runtimeState.currentIdx || 0);
      else if (typeof window.renderExam === 'function') {
        window.renderExam();
        if (typeof window.renderPalette === 'function') window.renderPalette();
      }
      if (typeof window.startTimer === 'function') window.startTimer();
      if (!PRACTICE_MODE) enforceStrictModeUi(true);
      syncPerQuestionTimer();
      if (proctoringSnapshots.length === 0) captureSilentSnapshot('exam_entry');
      showSyncToast('↻ Restored saved answers & timer from previous session');
      return true;
    } catch (e) {
      return false;
    }
  }

  function initPostLoadHooks() {
    if (!HAS_NATIVE_Q_TIMER && typeof window.visitQuestion === 'function' && !window.visitQuestion._cbtWrapped) {
      const origVisitQ = window.visitQuestion;
      const wrappedVisitQ = function() {
        const res = origVisitQ.apply(this, arguments);
        if (isExamActive && !isExamSubmitted) {
          setTimeout(() => { syncPerQuestionTimer(); syncLiveSaveBtn(); }, 10);
        }
        return res;
      };
      wrappedVisitQ._cbtWrapped = true;
      window.visitQuestion = wrappedVisitQ;
    }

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
      if (PAST_SUMMARY && (PAST_SUMMARY.answerKey || PAST_SUMMARY.solImgMap || PAST_SUMMARY.solutionMap)) {
        hydrateQuestionsFromKey(PAST_SUMMARY.answerKey, PAST_SUMMARY.solImgMap, PAST_SUMMARY.solutionMap);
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
          if (PAST_SUMMARY) applyServerSummaryToScorecard(PAST_SUMMARY);
          setTimeout(() => { decorateReviewCards(); loadMyBookmarkedSet(); }, 150);
        } catch (e) {
          console.error('Error loading saved attempt:', e);
        }
      }, 250);
    } else {
      if (!PRACTICE_MODE) enforceStrictModeUi(true);
      const recoveryDraft = pickFreshestRecoveryDraft();
      if (recoveryDraft) {
        setTimeout(() => { restoreInProgressDraft(recoveryDraft); }, 200);
      }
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
      persistLocalDraftNow();
      syncServerDraftNow(true);
      e.preventDefault();
      e.returnValue = 'You have an active exam session. Your progress is checkpointed.';
    }
    stopActiveStream();
  });
})();
</script>
`;
}

module.exports = { createBridgeScript };
