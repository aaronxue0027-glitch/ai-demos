// Neon-Instrument console view + run controls + Canvas telemetry renderer.
(async function () {
  const t = await window.GAI18n;
  const K = window.GAKernel(window.GAME_RULES);
  const rules = window.GAME_RULES;
  const params = new URLSearchParams(location.search);
  const FAST = params.has('fast');
  const initialSeed = (Number(params.get('seed')) >>> 0) || 1;
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');

  const root = document.documentElement;
  const canvas = document.getElementById('stage');
  const g = canvas.getContext('2d', { alpha: false });
  const actionDeck = document.getElementById('action-deck');
  const onboardingSlot = document.getElementById('onboarding-slot');
  const readyOverlay = document.getElementById('ready-overlay');
  const pauseOverlay = document.getElementById('pause-overlay');
  const endOverlay = document.getElementById('end-overlay');

  const css = getComputedStyle(root);
  const roleNames = ['sky', 'surface', 'ink', 'accent', 'on-accent', 'danger', 'success', 'mid', 'night', 'ground'];
  const palette = Object.fromEntries(roleNames.map((r) => [r, css.getPropertyValue(`--ga-${r}`).trim()]));

  // Optional audio feedback using pack's pinned contact cue
  let soundOn = false;
  const contactUrl = new URL('assets/style-neon-instrument/contact.ogg', location.href).href;
  let audioCtx = null;
  let contactBuf = null;
  async function playCue() {
    if (!soundOn || FAST) return;
    try {
      audioCtx ??= new AudioContext();
      if (!contactBuf) {
        const res = await fetch(contactUrl);
        contactBuf = await audioCtx.decodeAudioData(await res.arrayBuffer());
      }
      const src = audioCtx.createBufferSource();
      src.buffer = contactBuf;
      src.connect(audioCtx.destination);
      src.start();
    } catch { /* ignore audio policy errors */ }
  }

  // Deterministic flow state machine (ready -> playing <-> paused -> ended)
  let uiState = 'ready';
  let frozenAt = performance.now();
  let frozenTotal = 0;
  let pulseAt = -1000;
  let pulseAction = '';
  let lifeRev = 0;
  let lifeActor = { cx: 300, cy: 360, radius: 90 };
  let onboardStep = 0; // 0 = before first full-read, 1 = full-read confirmed & patch prompted, 2 = done

  function playTime(now = performance.now()) {
    if (uiState === 'ready' || uiState === 'paused') return Math.max(0, (frozenAt ?? now) - frozenTotal);
    return Math.max(0, now - frozenTotal);
  }

  function setUiState(next) {
    if (uiState !== next) {
      const now = performance.now();
      if (next === 'ready' || next === 'paused') {
        frozenAt ??= now;
      } else if (frozenAt !== null) {
        frozenTotal += now - frozenAt;
        frozenAt = null;
      }
      uiState = next;
      root.dataset.gaState = next;
    }
    readyOverlay.hidden = uiState !== 'ready';
    pauseOverlay.hidden = uiState !== 'paused';
    endOverlay.hidden = uiState !== 'ended';
    render();
  }

  // Bold SVG icons (inherit currentColor so notext gate sees crisp icons even with text hidden)
  const ICONS = {
    'grep': '<svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><line x1="15.5" y1="15.5" x2="21" y2="21"/></svg>',
    'full-read': '<svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="7" y1="9" x2="17" y2="9"/><line x1="7" y1="13" x2="17" y2="13"/><line x1="7" y1="17" x2="13" y2="17"/></svg>',
    'patch': '<svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polygon points="13 2 4 14 11 14 10 22 20 10 13 10 13 2"/></svg>',
    'run-tests': '<svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
    'compact': '<svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    'wait': '<svg class="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 16 14"/></svg>',
  };

  function actionMeta(id, S) {
    const cost = rules.costs[id];
    const hasNoise = S.bugs.some((b) => b.status === 'patched' && b.regressed) && ['grep', 'full-read', 'patch'].includes(id);
    const rawCtx = id === 'full-read' && S.difficulty === 1 ? 10 : id === 'wait' && S.difficulty === 1 ? 1 : id === 'wait' && S.difficulty === 3 ? 10 : cost.context;
    const tokDelta = -Math.min(S.budget, cost.tokens);
    const ctxDelta = id === 'compact'
      ? -Math.min(32, Math.max(0, S.contextPct - 12))
      : Math.min(100 - S.contextPct, rawCtx + (hasNoise ? 5 : 0));
    const impact = id === 'full-read' || id === 'compact' ? 'high' : id === 'patch' ? 'medium' : 'low';
    const heavy = (id === 'full-read' && S.contextPct >= 55) || (id === 'patch' && (S.bugs[S.activeBug]?.clues < S.bugs[S.activeBug]?.cluesNeeded || S.contextPct >= 78));
    return { tokDelta, ctxDelta, impact, heavy };
  }

  function formatOutcome(S) {
    const st = S.stats;
    const bug = S.bugs[S.activeBug]?.id || 'B1';
    switch (st.lastOutcome) {
      case 'clue':
      case 'clue_added':
      case 'diagnosed':
        return { text: t('feed.clue', { bug }), tone: 'neutral' };
      case 'full_read':
        return { text: t('feed.fullRead', { bug }), tone: 'neutral' };
      case 'patched':
        return { text: t('feed.patched', { bug }), tone: 'neutral' };
      case 'tests_passed': {
        const ev = S.events.find((e) => e.kind === 'tests_passed');
        return { text: t('feed.testsPassed', { count: ev?.count ?? 1 }), tone: 'success' };
      }
      case 'regression_caught': {
        const ev = S.events.find((e) => e.kind === 'regression_caught');
        return { text: t('feed.regressionCaught', { count: ev?.count ?? 1 }), tone: 'danger' };
      }
      case 'compacted_clean':
        return { text: t('feed.compactedClean'), tone: 'success' };
      case 'compacted_dropped': {
        const ev = S.events.find((e) => e.kind === 'compacted');
        return { text: t('feed.compactedDropped', { dropped: ev?.dropped ?? 1 }), tone: 'danger' };
      }
      case 'idle_logs':
        return { text: t('feed.idleLogs'), tone: 'danger' };
      default:
        return { text: t('feed.boot'), tone: 'neutral' };
    }
  }

  function render() {
    const S = K.S;
    if (!S) return;
    const status = K.api.status();

    // Sync localized labels
    document.title = t('title');
    document.getElementById('hud-title').textContent = t('title');
    document.getElementById('hud-subtitle').textContent = t('subtitle');
    document.getElementById('hud-goal').textContent = t('goal');
    document.getElementById('btn-lang').textContent = t.getLang() === 'en' ? '中文' : 'EN';
    document.getElementById('btn-sound').textContent = t(soundOn ? 'soundOn' : 'soundOff');
    document.getElementById('btn-sound').setAttribute('aria-pressed', String(soundOn));
    document.getElementById('btn-pause').textContent = t('pause');
    document.getElementById('btn-pause').disabled = uiState !== 'playing';

    document.getElementById('ready-heading').textContent = t('readyTitle');
    document.getElementById('ready-goal').textContent = t('goal');
    document.getElementById('ready-r1').textContent = t('readyRule1');
    document.getElementById('ready-r2').textContent = t('readyRule2');
    document.getElementById('ready-r3').textContent = t('readyRule3');
    document.getElementById('btn-start').textContent = t('start');
    document.getElementById('pause-heading').textContent = t('pausedTitle');
    document.getElementById('btn-resume').textContent = t('resume');
    document.getElementById('btn-pause-reset').textContent = t('reset');

    // Meters + UX thresholds (U9: danger whenever within one action of crossing threshold)
    const mBudget = document.getElementById('meter-budget');
    mBudget.dataset.gaMax = String(S.maxBudget);
    mBudget.querySelector('.meter-label').textContent = t('meter.budget');
    document.getElementById('val-budget').textContent = String(S.budget);
    const budgetDanger = S.budget <= 12;
    mBudget.dataset.gaLevel = budgetDanger ? 'danger' : S.budget <= 24 ? 'caution' : 'ok';
    const warnBudgetEl = document.getElementById('warn-budget');
    warnBudgetEl.textContent = t('warn.budget');
    warnBudgetEl.hidden = !budgetDanger;

    const mContext = document.getElementById('meter-context');
    mContext.querySelector('.meter-label').textContent = t('meter.context');
    document.getElementById('val-context').textContent = `${S.contextPct}%`;
    const ctxDanger = S.contextPct >= 72;
    mContext.dataset.gaLevel = ctxDanger ? 'danger' : S.contextPct >= 60 ? 'caution' : 'ok';
    const warnCtxEl = document.getElementById('warn-context');
    warnCtxEl.textContent = t('warn.context');
    warnCtxEl.hidden = !ctxDanger;

    const mVerified = document.getElementById('meter-verified');
    mVerified.dataset.gaDue = String(S.maxTurns);
    mVerified.querySelector('.meter-label').textContent = t('meter.verified');
    document.getElementById('val-verified').textContent = `${S.verifiedCount}/5`;
    const turnDanger = S.turn >= S.maxTurns - 2 && S.verifiedCount < 5;
    mVerified.dataset.gaLevel = turnDanger ? 'danger' : 'ok';
    const warnVerEl = document.getElementById('warn-verified');
    warnVerEl.textContent = t('warn.deadline');
    warnVerEl.hidden = !turnDanger;

    document.getElementById('lbl-turn').textContent = t('meter.turn');
    document.getElementById('val-turn').textContent = `${S.turn}/${S.maxTurns}`;

    // Active target + feedback
    const bug = S.bugs[S.activeBug];
    if (bug) {
      const targetText = t.getLang() === 'zh-CN'
        ? t('activeTarget', { id: bug.id, kind: t(`bug.${bug.complexity}`) })
        : t('activeTarget', { id: bug.id, slug: bug.slug, kind: t(`bug.${bug.complexity}`) });
      document.getElementById('active-target-text').textContent = targetText;
    }
    const feed = formatOutcome(S);
    const feedEl = document.getElementById('feedback-line');
    feedEl.textContent = feed.text;
    feedEl.dataset.tone = feed.tone;

    // Onboarding pills (near the action deck)
    onboardingSlot.replaceChildren();
    if (uiState === 'playing' && status === 'playing') {
      if (onboardStep === 0) {
        const prompt = document.createElement('span');
        prompt.className = 'ga-tooltip onboard-pill';
        prompt.dataset.gaPrompt = 'full-read';
        prompt.textContent = t('prompt.first');
        onboardingSlot.append(prompt);
      } else if (onboardStep === 1) {
        const conf = document.createElement('span');
        conf.className = 'ga-tooltip onboard-pill confirmed';
        conf.dataset.gaConfirmed = 'full-read';
        conf.textContent = t('confirmed.first');
        const nextP = document.createElement('span');
        nextP.className = 'ga-tooltip onboard-pill';
        nextP.dataset.gaPrompt = 'patch';
        nextP.textContent = t('prompt.next');
        onboardingSlot.append(conf, nextP);
      }
    }

    // Legal actions deck (over world canvas)
    actionDeck.replaceChildren();
    const labelKeys = {
      'grep': 'action.grep',
      'full-read': 'action.fullRead',
      'patch': 'action.patch',
      'run-tests': 'action.runTests',
      'compact': 'action.compact',
      'wait': 'action.wait',
    };
    const legal = K.api.legalActions();
    for (const action of legal) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ga-button action-btn';
      btn.dataset.gaAction = action.id;
      btn.dataset.gaWorldObject = action.id;

      const meta = actionMeta(action.id, S);
      if (meta.heavy) btn.dataset.gaRisk = 'heavy';
      if ((onboardStep === 0 && action.id === 'full-read') || (onboardStep === 1 && action.id === 'patch')) {
        btn.dataset.primary = '';
      }

      const head = document.createElement('span');
      head.className = 'action-head';
      head.innerHTML = ICONS[action.id] || '';
      const lbl = document.createElement('span');
      lbl.textContent = t(labelKeys[action.id]);
      head.append(lbl);

      const prev = document.createElement('span');
      prev.className = 'action-preview';
      prev.dataset.gaPreview = '';
      prev.dataset.gaImpact = meta.impact;

      const dTok = document.createElement('span');
      dTok.dataset.gaDelta = 'budget';
      dTok.dataset.gaValue = String(meta.tokDelta);
      dTok.textContent = t('delta.tokens', { val: meta.tokDelta });

      const dCtx = document.createElement('span');
      dCtx.dataset.gaDelta = 'contextPct';
      dCtx.dataset.gaValue = String(meta.ctxDelta);
      const signedCtx = meta.ctxDelta >= 0 ? `+${meta.ctxDelta}` : String(meta.ctxDelta);
      dCtx.textContent = t('delta.ctx', { val: signedCtx });

      prev.append(dTok, dCtx);
      if (action.id === 'run-tests' && S.patchedCount > 0) {
        const dVer = document.createElement('span');
        dVer.dataset.gaDelta = 'verifiedCount';
        dVer.dataset.gaValue = `0..${S.patchedCount}`;
        dVer.textContent = `0–${S.patchedCount}✓`;
        prev.append(dVer);
      }
      btn.append(head, prev);
      btn.addEventListener('click', () => handleAction(action.id));
      actionDeck.append(btn);
    }

    // End-of-run breakdown screen
    if (status !== 'playing') {
      const endCard = document.getElementById('end-card');
      endCard.dataset.outcome = status;
      const emblem = document.getElementById('end-emblem');
      emblem.innerHTML = status === 'won'
        ? '<circle cx="26" cy="26" r="22" stroke="currentColor" stroke-width="4"/><polyline points="15 27 23 35 37 18" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>'
        : '<polygon points="26 3 49 26 26 49 3 26" stroke="currentColor" stroke-width="4"/><line x1="17" y1="17" x2="35" y2="35" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/><line x1="35" y1="17" x2="17" y2="35" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>';
      document.getElementById('end-heading').textContent = t(`end.${status}`);
      const causeEl = document.getElementById('end-cause');
      if (status === 'won') {
        causeEl.dataset.gaCause = 'verifiedCount';
        causeEl.textContent = t('cause.won');
      } else {
        const reason = S.stats.lossReason || (S.contextPct >= 100 ? 'context_collapse' : S.budget <= 0 ? 'budget_exhausted' : 'timeout');
        causeEl.dataset.gaCause = reason === 'context_collapse' ? 'contextPct' : reason === 'budget_exhausted' ? 'budget' : 'verifiedCount';
        causeEl.textContent = t(`cause.${reason}`);
      }

      const { score } = rules.env.verify(S);
      const grade = status !== 'won' ? 'C' : (S.budget >= 25 && S.stats.peakContext <= 82) ? 'S' : (S.budget >= 12 ? 'A' : 'B');
      const rows = [
        [t('stat.verified'), `${S.verifiedCount}/5`],
        [t('stat.budgetLeft'), `${S.budget}/${S.maxBudget}`],
        [t('stat.peakContext'), `${S.stats.peakContext}%`],
        [t('stat.regressions'), String(S.stats.regressionsCaught)],
        [t('stat.compactions'), `${S.stats.compactions} (${S.stats.cluesDropped})`],
        [t('stat.turns'), `${S.turn}/${S.maxTurns}`],
        [t('stat.grade'), grade],
        [t('stat.score'), String(score)],
      ];
      const grid = document.getElementById('end-stats');
      grid.replaceChildren();
      for (const [k, v] of rows) {
        const cell = document.createElement('div');
        cell.className = 'stat-cell';
        const sl = document.createElement('span');
        sl.className = 'stat-label';
        sl.textContent = k;
        const sv = document.createElement('strong');
        sv.className = 'stat-value';
        sv.textContent = v;
        cell.append(sl, sv);
        grid.append(cell);
      }
      document.getElementById('btn-restart').textContent = t('restart');
      document.getElementById('btn-end-reset').textContent = t('reset');
    }
  }

  function handleAction(id) {
    if (uiState !== 'playing' || K.api.status() !== 'playing') return;
    if (!K.api.step(id)) return;
    playCue();
  }

  // Kernel event hook (also handles headless/agent window.__GA__.step/reset/restore calls)
  K.on((ev, act) => {
    if (ev === 'reset') {
      onboardStep = 0;
      pulseAction = '';
      pulseAt = -1000;
      if (uiState === 'ended') setUiState('playing');
      else render();
    } else if (ev === 'restore') {
      if (K.api.status() !== 'playing') setUiState('ended');
      else setUiState('playing');
    } else if (ev === 'step') {
      pulseAction = act?.id || '';
      pulseAt = playTime();
      lifeRev += 1;
      if (onboardStep === 0 && pulseAction === 'full-read') onboardStep = 1;
      else if (onboardStep >= 1) onboardStep = 2;
      if (uiState === 'ready') setUiState('playing');
      if (K.api.status() !== 'playing') setUiState('ended');
      else render();
    }
  });

  // UI control bindings
  document.getElementById('btn-start').addEventListener('click', () => setUiState('playing'));
  document.getElementById('btn-pause').addEventListener('click', () => { if (uiState === 'playing') setUiState('paused'); });
  document.getElementById('btn-resume').addEventListener('click', () => { if (uiState === 'paused') setUiState('playing'); });
  document.getElementById('btn-pause-reset').addEventListener('click', () => {
    K.api.reset(K.S?.seed || initialSeed);
    setUiState('ready');
  });
  document.getElementById('btn-end-reset').addEventListener('click', () => {
    K.api.reset(K.S?.seed || initialSeed);
    setUiState('ready');
  });
  document.getElementById('btn-restart').addEventListener('click', () => {
    K.api.reset((K.S?.seed || initialSeed) + 1);
    setUiState('playing');
  });
  document.getElementById('btn-lang').addEventListener('click', () => {
    t.setLang(t.getLang() === 'en' ? 'zh-CN' : 'en');
    render();
  });
  document.getElementById('btn-sound').addEventListener('click', () => {
    soundOn = !soundOn;
    render();
  });

  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.key === 'Enter' || e.key === ' ') && uiState === 'ready') {
      e.preventDefault();
      if (!e.repeat) setUiState('playing');
    } else if (e.key === 'Escape' && (uiState === 'playing' || uiState === 'paused')) {
      e.preventDefault();
      if (!e.repeat) setUiState(uiState === 'playing' ? 'paused' : 'playing');
    } else if (e.key.toLowerCase() === 'r' && (uiState === 'paused' || uiState === 'ended')) {
      e.preventDefault();
      if (!e.repeat) {
        K.api.reset(K.S?.seed || initialSeed);
        setUiState('ready');
      }
    }
  });

  // Canvas world rendering (Neon Instrument console)
  let W = 1280, H = 800, dpr = 1;
  let shownCtx = 14, shownBud = 115;

  function resize() {
    dpr = Math.max(1, devicePixelRatio || 1);
    W = innerWidth;
    H = innerHeight;
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  addEventListener('resize', resize);

  function drawWorld(now) {
    const S = K.S;
    if (!S) return;
    const reduced = motionQuery.matches;
    const tPlay = reduced ? 0 : playTime(now);
    const pulseAge = reduced || FAST ? Infinity : tPlay - pulseAt;

    const instant = FAST || reduced;
    shownCtx = instant ? S.contextPct : shownCtx + (S.contextPct - shownCtx) * 0.22;
    shownBud = instant ? S.budget : shownBud + (S.budget - shownBud) * 0.22;

    const st = K.api.status();

    // 1. Matte dark sky & recessed chassis
    g.fillStyle = palette.sky;
    g.fillRect(0, 0, W, H);

    const compact = W < 700;
    const padX = compact ? 12 : 44;
    const hudRect = document.getElementById('top-hud')?.getBoundingClientRect();
    const uiRect = document.getElementById('world-stage-ui')?.getBoundingClientRect();
    const topY = Math.max(compact ? 90 : 100, (hudRect ? hudRect.bottom : 110) + 8);
    const botY = Math.min(H - (compact ? 110 : 130), (uiRect ? uiRect.top : H - 150) - 8);
    const panelH = Math.max(120, botY - topY);
    const panelW = Math.max(220, W - padX * 2);

    // Subtle chassis plate + etched circuit grid
    g.fillStyle = st === 'won' ? palette.surface : palette.night;
    g.fillRect(padX, topY, panelW, panelH);
    g.strokeStyle = st === 'won' ? palette.success : st === 'lost' ? palette.danger : palette.ground;
    g.lineWidth = st === 'playing' ? 1 : 3;
    g.strokeRect(padX + 0.5, topY + 0.5, panelW - 1, panelH - 1);

    const gridStep = compact ? 28 : 40;
    g.beginPath();
    for (let x = padX + gridStep; x < padX + panelW; x += gridStep) {
      g.moveTo(x, topY); g.lineTo(x, topY + panelH);
    }
    for (let y = topY + gridStep; y < topY + panelH; y += gridStep) {
      g.moveTo(padX, y); g.lineTo(padX + panelW, y);
    }
    g.globalAlpha = 0.25;
    g.strokeStyle = palette.ground;
    g.lineWidth = 1;
    g.stroke();
    g.globalAlpha = 1;

    // Outer rail scan beam (gives clean idle life motion)
    if (!reduced) {
      const scanX = padX + ((tPlay * 0.14) % panelW);
      g.globalAlpha = 0.28;
      g.fillStyle = S.contextPct >= 72 ? palette.danger : palette.accent;
      g.fillRect(scanX, topY, 3, panelH);
      g.globalAlpha = 1;
    }

    // 2. Central Context Window Ring Dial
    const cx = compact ? W * 0.5 : padX + panelW * 0.24;
    const cy = compact ? topY + panelH * 0.34 : topY + panelH * 0.50;
    const radius = Math.max(32, Math.min(compact ? 56 : 108, panelH * 0.28, panelW * 0.22));
    lifeActor = { cx, cy, radius };

    // Soft local radial halo around active dial
    const haloColor = st === 'won' ? palette.success : S.contextPct >= 72 || st === 'lost' ? palette.danger : palette.accent;
    const grad = g.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius * 1.45);
    grad.addColorStop(0, haloColor);
    grad.addColorStop(1, palette.night);
    g.globalAlpha = st === 'won' ? 0.22 : 0.12 + (reduced ? 0 : 0.03 * Math.sin(tPlay / 500));
    g.fillStyle = grad;
    g.beginPath();
    g.arc(cx, cy, radius * 1.45, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;

    // Track ring
    g.strokeStyle = palette.surface;
    g.lineWidth = compact ? 12 : 16;
    g.beginPath();
    g.arc(cx, cy, radius, -Math.PI * 0.75, Math.PI * 0.75);
    g.stroke();

    // Active context arc
    const frac = Math.max(0.01, Math.min(1, shownCtx / 100));
    const endAngle = -Math.PI * 0.75 + frac * Math.PI * 1.5;
    g.strokeStyle = st === 'won' ? palette.success : S.contextPct >= 72 || st === 'lost' ? palette.danger : palette.accent;
    g.lineCap = 'round';
    g.beginPath();
    g.arc(cx, cy, radius, -Math.PI * 0.75, endAngle);
    g.stroke();
    g.lineCap = 'butt';

    // 78% rot-zone tick mark on dial
    const rotA = -Math.PI * 0.75 + 0.78 * Math.PI * 1.5;
    g.strokeStyle = palette.danger;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(cx + Math.cos(rotA) * (radius - 13), cy + Math.sin(rotA) * (radius - 13));
    g.lineTo(cx + Math.cos(rotA) * (radius + 13), cy + Math.sin(rotA) * (radius + 13));
    g.stroke();

    // Inner token budget bar inside dial
    const budFrac = Math.max(0, Math.min(1, shownBud / S.maxBudget));
    const barW = radius * 1.1;
    const barH = 10;
    g.fillStyle = palette.surface;
    g.fillRect(cx - barW / 2, cy + 8, barW, barH);
    g.fillStyle = S.budget <= 12 ? palette.danger : palette.success;
    g.fillRect(cx - barW / 2, cy + 8, barW * budFrac, barH);

    // Non-text dial center dot
    g.fillStyle = st === 'won' ? palette.success : st === 'lost' ? palette.danger : palette.ink;
    g.beginPath();
    g.arc(cx, cy - 12, 8, 0, Math.PI * 2);
    g.fill();

    // 3. 5 Production Bug Circuit Nodes along Bus
    const busX0 = compact ? padX + 28 : padX + panelW * 0.44;
    const busX1 = padX + panelW - (compact ? 28 : 44);
    const busY = compact ? topY + panelH * 0.75 : cy;
    const span = Math.max(100, busX1 - busX0);

    // Main conductor trace
    g.strokeStyle = palette.ground;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(cx + radius + 8, cy);
    g.lineTo(busX0, busY);
    g.lineTo(busX1, busY);
    g.stroke();

    // Signal pulse traveling along trace on every action (<460ms)
    if (pulseAge >= 0 && pulseAge < 460) {
      const p = 1 - (1 - pulseAge / 460) ** 3;
      const targetNodeX = busX0 + (S.activeBug / 4) * span;
      const px = cx + (targetNodeX - cx) * p;
      const py = cy + (busY - cy) * p;
      g.fillStyle = pulseAction === 'compact' ? palette.accent : pulseAction === 'run-tests' ? palette.success : palette.ink;
      g.save();
      g.translate(px, py);
      g.rotate(Math.PI / 4);
      g.fillRect(-8, -8, 16, 16);
      g.restore();
    }

    const nodeR = compact ? 18 : 26;
    S.bugs.forEach((b, i) => {
      const nx = busX0 + (i / 4) * span;
      const ny = busY;
      const isActive = i === S.activeBug && st === 'playing';

      // Active target bracket
      if (isActive) {
        const pulse = reduced ? 0 : Math.sin(tPlay / 260) * 3;
        g.strokeStyle = palette.ink;
        g.lineWidth = 2;
        g.strokeRect(nx - nodeR - 8 - pulse, ny - nodeR - 8 - pulse, (nodeR + 8 + pulse) * 2, (nodeR + 8 + pulse) * 2);
      }

      // Node body
      g.fillStyle = palette.surface;
      g.strokeStyle = b.status === 'verified' ? palette.success
        : b.regressionCaught ? palette.danger
        : b.status === 'patched' ? palette.accent
        : isActive ? palette.ink : palette.mid;
      g.lineWidth = b.status === 'verified' || isActive ? 3 : 2;
      g.beginPath();
      g.arc(nx, ny, nodeR, 0, Math.PI * 2);
      g.fill();
      g.stroke();

      // Non-text status mark inside node
      if (b.status === 'verified') {
        g.strokeStyle = palette.success;
        g.lineWidth = 3.5;
        g.beginPath();
        g.moveTo(nx - nodeR * 0.42, ny);
        g.lineTo(nx - nodeR * 0.1, ny + nodeR * 0.35);
        g.lineTo(nx + nodeR * 0.45, ny - nodeR * 0.35);
        g.stroke();
      } else if (b.regressionCaught) {
        g.strokeStyle = palette.danger;
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(nx, ny - nodeR * 0.45);
        g.lineTo(nx + nodeR * 0.45, ny + nodeR * 0.38);
        g.lineTo(nx - nodeR * 0.45, ny + nodeR * 0.38);
        g.closePath();
        g.stroke();
      } else if (b.status === 'patched') {
        g.fillStyle = palette.accent;
        g.fillRect(nx - nodeR * 0.35, ny - nodeR * 0.35, nodeR * 0.7, nodeR * 0.7);
      } else {
        g.fillStyle = isActive ? palette.ink : palette.mid;
        g.beginPath();
        g.arc(nx, ny, 5, 0, Math.PI * 2);
        g.fill();
      }

      // Clue pips below node
      const pipGap = 14;
      const pipX0 = nx - ((b.cluesNeeded - 1) * pipGap) / 2;
      for (let c = 0; c < b.cluesNeeded; c++) {
        g.fillStyle = c < b.clues ? palette.accent : palette.ground;
        g.fillRect(pipX0 + c * pipGap - 4, ny + nodeR + 10, 8, 8);
      }
    });

    // 4. Unmistakable non-text Victory vs Defeat visual state on canvas
    if (st === 'won') {
      g.fillStyle = palette.success;
      g.globalAlpha = 0.14;
      g.fillRect(padX, topY, panelW, panelH);
      g.globalAlpha = 1;
      g.strokeStyle = palette.success;
      g.lineWidth = 6;
      for (let r = 1; r <= 3; r++) {
        g.globalAlpha = 0.75 - r * 0.16;
        g.beginPath();
        g.arc(cx, cy, radius + 16 + r * 18, -Math.PI * 0.55, Math.PI * 0.55);
        g.stroke();
      }
      g.globalAlpha = 1;
    } else if (st === 'lost') {
      g.fillStyle = palette.danger;
      g.globalAlpha = 0.14;
      g.fillRect(padX, topY, panelW, panelH);
      g.globalAlpha = 0.85;
      g.strokeStyle = palette.danger;
      g.lineWidth = 10;
      g.beginPath();
      g.moveTo(padX + 40, topY + 30);
      g.lineTo(padX + panelW - 40, topY + panelH - 30);
      g.moveTo(padX + panelW - 40, topY + 30);
      g.lineTo(padX + 40, topY + panelH - 30);
      g.stroke();
      g.globalAlpha = 1;
    }
  }

  function frame(now) {
    drawWorld(now);
    requestAnimationFrame(frame);
  }

  resize();
  K.api.reset(initialSeed);
  window.__GA__ = K.api;
  window.__GA_LIFE__ = () => {
    const st = K.api.status();
    const age = playTime() - pulseAt;
    const activeState = age >= 0 && age < 600 ? 'work' : st === 'won' ? 'celebrate' : st === 'lost' ? 'fail' : 'idle';
    return {
      actors: [{
        id: 'agent-core',
        role: 'player',
        x: lifeActor.cx,
        y: lifeActor.cy - lifeActor.radius * 0.6,
        height: Math.max(48, lifeActor.radius * 1.2),
        state: activeState,
        revision: lifeRev,
        action: pulseAction,
      }],
    };
  };
  render();
  requestAnimationFrame(frame);
})();
