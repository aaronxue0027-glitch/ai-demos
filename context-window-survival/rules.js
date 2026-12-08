// Pure deterministic rules for Context Window Survival.
// Shared identically by the browser canvas UI and the headless agent runner.
(() => {
  const SLUGS = [
    ['auth/session-race', 'token/refresh-skew', 'oauth/pkce-cache'],
    ['billing/webhook-dup', 'ledger/rounding-drift', 'invoice/tax-null'],
    ['queue/dead-letter', 'worker/ack-timeout', 'redis/lock-expiry'],
    ['cache/stale-shard', 'cdn/purge-order', 'db/pool-leak'],
    ['search/index-lag', 'parser/utf8-split', 'gateway/retry-storm'],
  ];

  const COSTS = {
    'grep': { tokens: 4, context: 5 },
    'full-read': { tokens: 8, context: 22 },
    'patch': { tokens: 7, context: 8 },
    'run-tests': { tokens: 6, context: 6 },
    'compact': { tokens: 5, context: -32 },
    'wait': { tokens: 3, context: 8 },
  };

  const TIERS = {
    1: {
      maxBudget: 320,
      startContext: 0,
      maxTurns: 75,
      waitContext: 1,
      fullReadContext: 10,
      rotThreshold: 92,
      preTriaged: 5,
      complexities: ['simple', 'simple', 'simple', 'simple', 'simple'],
    },
    2: {
      maxBudget: 115,
      startContext: 14,
      maxTurns: 25,
      waitContext: 8,
      fullReadContext: 22,
      rotThreshold: 78,
      preTriaged: 0,
      complexities: ['deep', 'coupled', 'deep', 'coupled', 'simple'],
    },
    3: {
      maxBudget: 110,
      startContext: 18,
      maxTurns: 24,
      waitContext: 10,
      fullReadContext: 22,
      rotThreshold: 78,
      preTriaged: 0,
      complexities: ['deep', 'coupled', 'coupled', 'deep', 'coupled'],
    },
  };

  const CLUES_FOR = { simple: 1, deep: 2, coupled: 2 };

  function shuffle(arr, t) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = t.int(0, i);
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function buildBugs(tierCfg, t) {
    const rest = shuffle(tierCfg.complexities.slice(1), t);
    const complexities = [tierCfg.complexities[0], ...rest];
    return complexities.map((complexity, i) => ({
      id: `B${i + 1}`,
      slug: t.pick(SLUGS[i]),
      complexity,
      clues: i < (tierCfg.preTriaged || 0) ? 1 : 0,
      cluesNeeded: CLUES_FOR[complexity],
      status: 'open', // 'open' | 'patched' | 'verified'
      regressed: false,
      regressionCaught: false,
    }));
  }

  function recomputeCounts(S) {
    S.verifiedCount = S.bugs.filter((b) => b.status === 'verified').length;
    S.patchedCount = S.bugs.filter((b) => b.status === 'patched').length;
    S.openCount = S.bugs.filter((b) => b.status === 'open').length;
    const caught = S.bugs.findIndex((b) => b.status === 'open' && b.regressionCaught);
    const open = S.bugs.findIndex((b) => b.status === 'open');
    const patched = S.bugs.findIndex((b) => b.status === 'patched');
    S.activeBug = caught >= 0 ? caught : open >= 0 ? open : patched >= 0 ? patched : 4;
    S.pressure = Math.min(1, Number((S.turn / S.maxTurns).toFixed(4)));
  }

  function initTier(tier, t) {
    const cfg = TIERS[tier] || TIERS[2];
    const bugs = buildBugs(cfg, t);
    const state = {
      turn: 0,
      difficulty: tier,
      maxTurns: cfg.maxTurns,
      budget: cfg.maxBudget,
      maxBudget: cfg.maxBudget,
      contextPct: cfg.startContext,
      bugs,
      activeBug: 0,
      verifiedCount: 0,
      patchedCount: 0,
      openCount: 5,
      pressure: 0,
      events: [],
      stats: {
        peakContext: cfg.startContext,
        regressionsCaught: 0,
        regressionsIntroduced: 0,
        compactions: 0,
        cluesDropped: 0,
        testsRun: 0,
        tokensSpent: 0,
        lastAction: null,
        lastOutcome: 'boot',
        lossReason: null,
      },
    };
    recomputeCounts(state);
    return state;
  }

  function nextOpenAfter(S, index) {
    return S.bugs.findIndex((b, idx) => idx > index && b.status === 'open');
  }

  function uncaughtRegressionCount(S) {
    return S.bugs.filter((b) => b.status === 'patched' && b.regressed).length;
  }

  function checkLoss(S) {
    if (S.contextPct >= 100) {
      S.contextPct = 100;
      S.stats.lossReason = 'context_collapse';
    } else if (S.verifiedCount < 5 && S.budget <= 0) {
      S.budget = 0;
      S.stats.lossReason = 'budget_exhausted';
    } else if (S.turn + 1 > S.maxTurns && S.verifiedCount < 5) {
      S.stats.lossReason = 'timeout';
    }
  }

  window.GAME_RULES = {
    costs: COSTS,
    init(seed, t) {
      return initTier(2, t);
    },
    actions(S) {
      const list = [];
      const hasOpen = S.openCount > 0;
      if (hasOpen) {
        list.push({ id: 'grep', type: 'grep' });
        list.push({ id: 'full-read', type: 'full-read' });
        list.push({ id: 'patch', type: 'patch' });
      }
      if (S.patchedCount > 0) {
        list.push({ id: 'run-tests', type: 'run-tests' });
      }
      if (S.contextPct >= 28) {
        list.push({ id: 'compact', type: 'compact' });
      }
      list.push({ id: 'wait', type: 'wait', idle: true });
      return list;
    },
    apply(S, a) {
      S.events = [];
      const cfg = TIERS[S.difficulty] || TIERS[2];
      const id = a.id;
      const cost = COSTS[id];
      const noise = uncaughtRegressionCount(S) > 0 && ['grep', 'full-read', 'patch'].includes(id) ? 5 : 0;
      S.budget = Math.max(0, S.budget - cost.tokens);
      S.stats.tokensSpent += cost.tokens;
      S.stats.lastAction = id;

      const bug = S.bugs[S.activeBug];

      if (id === 'grep') {
        S.contextPct = Math.min(100, S.contextPct + cost.context + noise);
        if (bug && bug.status === 'open') {
          bug.clues = Math.min(bug.cluesNeeded, bug.clues + 1);
          S.events.push({ kind: 'clue', bugId: bug.id });
          S.stats.lastOutcome = bug.clues >= bug.cluesNeeded ? 'diagnosed' : 'clue_added';
        }
      } else if (id === 'full-read') {
        S.contextPct = Math.min(100, S.contextPct + (cfg.fullReadContext ?? cost.context) + noise);
        if (bug && bug.status === 'open') {
          bug.clues = bug.cluesNeeded;
          const nextIdx = nextOpenAfter(S, S.activeBug);
          if (nextIdx >= 0) {
            const nextBug = S.bugs[nextIdx];
            const bonus = bug.complexity === 'coupled' ? nextBug.cluesNeeded : 1;
            nextBug.clues = Math.min(nextBug.cluesNeeded, nextBug.clues + bonus);
          }
          S.events.push({ kind: 'full_read', bugId: bug.id });
          S.stats.lastOutcome = 'full_read';
        }
      } else if (id === 'patch') {
        const preContext = S.contextPct;
        S.contextPct = Math.min(100, S.contextPct + cost.context + noise);
        if (bug && bug.status === 'open') {
          const underDiagnosed = bug.clues < bug.cluesNeeded;
          const contextRot = preContext >= cfg.rotThreshold;
          bug.status = 'patched';
          bug.regressionCaught = false;
          bug.regressed = underDiagnosed || contextRot;
          if (bug.regressed) S.stats.regressionsIntroduced += 1;
          S.events.push({ kind: 'patched', bugId: bug.id });
          S.stats.lastOutcome = 'patched';
        }
      } else if (id === 'run-tests') {
        S.contextPct = Math.min(100, S.contextPct + cost.context);
        S.stats.testsRun += 1;
        let verifiedNow = 0;
        let caughtNow = 0;
        for (const b of S.bugs) {
          if (b.status !== 'patched') continue;
          if (b.regressed) {
            b.status = 'open';
            b.regressed = false;
            b.regressionCaught = true;
            b.clues = b.cluesNeeded;
            caughtNow += 1;
          } else {
            b.status = 'verified';
            verifiedNow += 1;
          }
        }
        S.stats.regressionsCaught += caughtNow;
        if (caughtNow > 0) {
          S.events.push({ kind: 'regression_caught', count: caughtNow });
          S.stats.lastOutcome = 'regression_caught';
        } else {
          S.events.push({ kind: 'tests_passed', count: verifiedNow });
          S.stats.lastOutcome = 'tests_passed';
        }
      } else if (id === 'compact') {
        S.contextPct = Math.max(12, S.contextPct + cost.context);
        S.stats.compactions += 1;
        let dropped = 0;
        for (const b of S.bugs) {
          if (b.status === 'open' && b.clues > 0) {
            const drop = Math.min(b.clues, 1);
            b.clues -= drop;
            dropped += drop;
          }
        }
        S.stats.cluesDropped += dropped;
        S.events.push({ kind: 'compacted', dropped });
        S.stats.lastOutcome = dropped > 0 ? 'compacted_dropped' : 'compacted_clean';
      } else {
        S.contextPct = Math.min(100, S.contextPct + cfg.waitContext);
        S.events.push({ kind: 'idle_logs' });
        S.stats.lastOutcome = 'idle_logs';
      }

      S.stats.peakContext = Math.max(S.stats.peakContext, S.contextPct);
      recomputeCounts(S);
      if (S.verifiedCount < 5 || S.contextPct >= 100 || S.budget <= 0) {
        checkLoss(S);
      }
    },
    status(S) {
      if (S.contextPct >= 100) return 'lost';
      if (S.verifiedCount >= 5) return 'won';
      if (S.budget <= 0 || S.turn >= S.maxTurns) return 'lost';
      return 'playing';
    },
    progress(S) {
      if (S.contextPct >= 100 || S.budget <= 0) return 0;
      if (S.verifiedCount >= 5) return 1;
      const clueScore = S.bugs.reduce((sum, b) => sum + (b.status === 'open' ? b.clues * 0.015 : b.cluesNeeded * 0.015), 0);
      const patchScore = S.patchedCount * 0.045;
      const verifyScore = S.verifiedCount * 0.14;
      const penalty = uncaughtRegressionCount(S) * 0.04 + (S.contextPct >= 72 ? 0.08 : 0);
      return Math.max(0.01, Math.min(0.95, 0.09 + clueScore + patchScore + verifyScore - penalty));
    },
    phase(S) {
      if (S.turn < 4) return 'opening';
      if (S.verifiedCount < 2 && S.contextPct < 60) return 'triage';
      if (S.verifiedCount < 4) return 'pressure';
      return 'endgame';
    },
    tags(S, a) {
      const cfg = TIERS[S.difficulty] || TIERS[2];
      const id = a.id;
      const bug = S.bugs[S.activeBug];
      const out = [];
      const hasOpen = S.openCount > 0;
      const needsClues = hasOpen && bug && bug.status === 'open' && bug.clues < bug.cluesNeeded;
      const readyToPatch = hasOpen && bug && bug.status === 'open' && bug.clues >= bug.cluesNeeded;

      // K1: read-scope (full-read at <55% when needing >=2 clues; grep at >=55%)
      if (needsClues) {
        if (S.contextPct >= 55) {
          if (id === 'grep') out.push('K1:follow');
          if (id === 'full-read') out.push('K1:violate');
        } else if (bug.clues === 0 && bug.cluesNeeded >= 2) {
          if (id === 'full-read') out.push('K1:follow');
        }
      }

      // K2: diagnose-before-patch (and patch instead of re-reading once diagnosed)
      if (hasOpen && bug && bug.status === 'open') {
        if (id === 'patch') {
          if (bug.clues < bug.cluesNeeded || S.contextPct >= cfg.rotThreshold) out.push('K2:violate');
          else out.push('K2:follow');
        } else if (readyToPatch && (id === 'grep' || id === 'full-read')) {
          out.push('K2:violate');
        }
      }

      // K3: verify-with-tests
      if (S.patchedCount > 0) {
        if (id === 'run-tests') out.push('K3:follow');
        else if (id === 'patch' || id === 'wait' || ((id === 'grep' || id === 'full-read') && S.contextPct < 85)) {
          out.push('K3:violate');
        }
      }

      // K4: compact-at-clean-boundaries
      if (S.contextPct >= 72) {
        if (id === 'compact') out.push('K4:follow');
        else if (id === 'full-read' || id === 'wait' || (S.contextPct >= 86 && (id === 'grep' || id === 'patch'))) {
          out.push('K4:violate');
        }
      } else if (id === 'compact' && (S.contextPct < 66 || S.bugs.some((b) => b.status === 'open' && b.clues > 0))) {
        out.push('K4:violate');
      }

      // Idling when active work exists violates triage discipline
      if (id === 'wait' && (S.patchedCount > 0 || hasOpen)) {
        if (S.patchedCount > 0 && !out.includes('K3:violate')) out.push('K3:violate');
        else if (needsClues && !out.includes('K1:violate')) out.push('K1:violate');
        else if (readyToPatch && !out.includes('K2:violate')) out.push('K2:violate');
      }

      return out;
    },
    env: {
      observe(S) {
        const bug = S.bugs[S.activeBug];
        return {
          turn: S.turn,
          maxTurns: S.maxTurns,
          budget: S.budget,
          maxBudget: S.maxBudget,
          contextPct: S.contextPct,
          verifiedCount: S.verifiedCount,
          patchedCount: S.patchedCount,
          activeBug: S.activeBug,
          activeClues: bug ? bug.clues : 0,
          activeCluesNeeded: bug ? bug.cluesNeeded : 1,
          activeComplexity: bug ? bug.complexity : 'simple',
          activeCaughtRegression: Boolean(bug && bug.regressionCaught),
          bugStatuses: S.bugs.map((b) => b.status),
        };
      },
      task({ difficulty }, rand) {
        const tier = TIERS[difficulty] ? difficulty : 2;
        return { difficulty: tier, salt: Math.floor(rand() * 1e6) };
      },
      setup(S, { spec }) {
        let rng = ((S.seed ^ (spec.salt + spec.difficulty * 7919)) >>> 0) || 1;
        const nextRand = () => {
          rng = (rng + 0x6d2b79f5) >>> 0;
          let m = Math.imul(rng ^ (rng >>> 15), rng | 1);
          m ^= m + Math.imul(m ^ (m >>> 7), m | 61);
          return ((m ^ (m >>> 14)) >>> 0) / 4294967296;
        };
        const tools = {
          rand: nextRand,
          int: (lo, hi) => lo + Math.floor(nextRand() * (hi - lo + 1)),
          pick: (arr) => arr[Math.floor(nextRand() * arr.length)],
        };
        Object.assign(S, initTier(spec.difficulty, tools));
      },
      verify(S) {
        const outcome = window.GAME_RULES.status(S);
        const score = outcome === 'won'
          ? 500 + S.budget * 3 + (100 - S.contextPct) * 2
          : S.verifiedCount * 60 + S.patchedCount * 20;
        return { success: outcome === 'won', outcome, score };
      },
      counterfactual(S) {
        const altSeed = { ...S, seed: (S.seed ^ 1) >>> 0, _rng: (S._rng ^ 0x9e3779b9) >>> 0 };
        const altFuture = {
          ...S,
          bugs: S.bugs.map((b, idx) => idx > S.activeBug && b.status === 'open'
            ? { ...b, slug: SLUGS[idx][(SLUGS[idx].indexOf(b.slug) + 1) % SLUGS[idx].length] }
            : b),
        };
        return [altSeed, altFuture];
      },
    },
  };
})();
