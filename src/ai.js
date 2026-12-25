(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./engine.js'));
  } else {
    root.SanqiAI = factory(root.SanqiEngine);
  }
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  // Static positional weights: middle corners (4 neighbors, 3 mills) are strongest
  const NODE_WEIGHTS = E.NODES.map((n) => {
    let w = 0;
    if (n.ring === 1) w += 6;
    else w += 3;
    if (n.isCorner) w += 4;
    return w;
  });

  function scoreCaptureTarget(state, targetNode, capturerColor) {
    const opp = E.opponent(capturerColor);
    const board = state.board;
    let score = NODE_WEIGHTS[targetNode] * 3;

    // Inspect all mill lines passing through targetNode
    for (const line of E.NODE_MILLS[targetNode]) {
      let oppCount = 0;
      let myCount = 0;
      let emptyCount = 0;
      let markedCount = 0;
      for (const idx of line) {
        const c = board[idx];
        if (!c) emptyCount++;
        else if (c.marked) markedCount++;
        else if (c.color === opp) oppCount++;
        else myCount++;
      }

      if (oppCount === 2 && emptyCount === 1) {
        // Breaking an opponent's immediate 2-in-a-row threat is top priority!
        score += 120;
      } else if (oppCount === 3) {
        // Breaking an existing mill (especially useful in Phase 2 to prevent open-close cycles)
        score += state.phase === E.PHASE_MOVEMENT ? 85 : 35;
      } else if (myCount === 2 && oppCount === 1) {
        // Removing an opponent stone blocking our 2-in-a-row (huge in Phase 2; also helps Phase 2 transition in Phase 1)
        score += state.phase === E.PHASE_MOVEMENT ? 70 : 28;
      } else if (oppCount === 2 && markedCount === 1) {
        // Phase 1: opponent will have a ready 2-in-a-row once marked stone clears
        score += 32;
      }
    }

    // In Phase 2, also value removing mobile stones / stones adjacent to open opponent 2-in-a-row
    if (state.phase === E.PHASE_MOVEMENT) {
      let freeNeighbors = 0;
      for (const nb of E.ADJACENCY[targetNode]) {
        if (board[nb] === null) freeNeighbors++;
      }
      score += freeNeighbors * 12;
    }

    return score;
  }

  function rankCaptureTargets(state, limit) {
    const targets = E.getCapturableNodes(state);
    if (targets.length <= 1) return targets;
    const capturer = state.turn;
    const scored = targets.map((node) => ({
      node,
      score: scoreCaptureTarget(state, node, capturer),
    }));
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((x) => x.node);
  }

  function evaluateState(state, perspective) {
    const opp = E.opponent(perspective);

    if (state.phase === E.PHASE_GAMEOVER) {
      if (state.winner === perspective) return 100000;
      if (state.winner === opp) return -100000;
      return 0;
    }

    const board = state.board;
    let myLive = 0;
    let oppLive = 0;
    let posScore = 0;

    for (let i = 0; i < 24; i++) {
      const c = board[i];
      if (!c || c.marked) continue;
      if (c.color === perspective) {
        myLive++;
        posScore += NODE_WEIGHTS[i];
      } else {
        oppLive++;
        posScore -= NODE_WEIGHTS[i];
      }
    }

    if (state.phase === E.PHASE_PLACEMENT) {
      let score = (myLive - oppLive) * 165 + posScore * 2.5;
      let myThreats = 0;
      let oppThreats = 0;
      const myThreatEmpty = new Int8Array(24);
      const oppThreatEmpty = new Int8Array(24);

      for (const line of E.MILL_LINES) {
        let myC = 0;
        let oppC = 0;
        let emptyC = 0;
        let markedC = 0;
        let emptyIdx = -1;

        for (const idx of line) {
          const c = board[idx];
          if (!c) {
            emptyC++;
            emptyIdx = idx;
          } else if (c.marked) {
            markedC++;
          } else if (c.color === perspective) {
            myC++;
          } else {
            oppC++;
          }
        }

        if (myC === 3) score += 26;
        else if (oppC === 3) score -= 26;
        else if (myC === 2 && emptyC === 1) {
          myThreats++;
          myThreatEmpty[emptyIdx]++;
        } else if (oppC === 2 && emptyC === 1) {
          oppThreats++;
          oppThreatEmpty[emptyIdx]++;
        } else if (myC === 2 && markedC === 1) {
          // Will open into a Phase 2 threat after marked stones clear
          score += 10;
        } else if (oppC === 2 && markedC === 1) {
          score -= 10;
        }
      }

      // Bonus for immediate turn initiative on threats
      const myTurn = state.turn === perspective;
      score += myThreats * (myTurn ? 46 : 30);
      score -= oppThreats * (myTurn ? 32 : 50);

      // Double-mill fork squares
      for (let i = 0; i < 24; i++) {
        if (myThreatEmpty[i] >= 2) score += 55;
        if (oppThreatEmpty[i] >= 2) score -= 58;
      }

      return score;
    }

    // Phase 2: Movement evaluation
    const rules = state.rules || {};
    const myCanFly = Boolean(rules.allowFlying && myLive === 3);
    const oppCanFly = Boolean(rules.allowFlying && oppLive === 3);
    const emptyCount = E.countEmptyNodes(board);

    let score = (myLive - oppLive) * 280 + posScore * 3;
    if (oppLive === 3 && !oppCanFly) score += 130;
    if (myLive === 3 && !myCanFly) score -= 130;

    let myMobility = 0;
    let oppMobility = 0;
    for (let i = 0; i < 24; i++) {
      const c = board[i];
      if (!c || c.marked) continue;
      let moves = 0;
      for (const nb of E.ADJACENCY[i]) {
        if (board[nb] === null) moves++;
      }
      if (c.color === perspective) myMobility += moves;
      else oppMobility += moves;
    }

    const effMyMob = myCanFly ? Math.max(myMobility, emptyCount) : myMobility;
    const effOppMob = oppCanFly ? Math.max(oppMobility, emptyCount) : oppMobility;

    score += (effMyMob - effOppMob) * 14;
    if (effMyMob === 0 && state.turn === perspective) return -99000;
    if (effOppMob === 0 && state.turn === opp) return 99000;
    if (effMyMob <= 1) score -= 60;
    if (effOppMob <= 1) score += 60;

    const millBonus = rules.protectMills ? 62 : 38;

    // Evaluate mills and movable mill threats (2 stones + empty node reachable by a 3rd stone)
    for (const line of E.MILL_LINES) {
      let myC = 0;
      let oppC = 0;
      let emptyIdx = -1;
      for (const idx of line) {
        const c = board[idx];
        if (!c) emptyIdx = idx;
        else if (c.color === perspective) myC++;
        else oppC++;
      }

      if (myC === 3) {
        score += millBonus;
        // Check if this mill can "open and close" (has at least one stone with an empty neighbor)
        for (const idx of line) {
          for (const nb of E.ADJACENCY[idx]) {
            if (board[nb] === null) {
              score += 18;
              break;
            }
          }
        }
      } else if (oppC === 3) {
        score -= millBonus;
        for (const idx of line) {
          for (const nb of E.ADJACENCY[idx]) {
            if (board[nb] === null) {
              score -= 18;
              break;
            }
          }
        }
      } else if (myC === 2 && emptyIdx !== -1) {
        // Can a 3rd stone of mine step or fly into emptyIdx?
        if (myCanFly) {
          score += state.turn === perspective ? 90 : 48;
        } else {
          for (const nb of E.ADJACENCY[emptyIdx]) {
            if (
              board[nb] &&
              board[nb].color === perspective &&
              !line.includes(nb)
            ) {
              score += state.turn === perspective ? 85 : 42;
              break;
            }
          }
        }
      } else if (oppC === 2 && emptyIdx !== -1) {
        if (oppCanFly) {
          score -= state.turn === opp ? 92 : 48;
        } else {
          for (const nb of E.ADJACENCY[emptyIdx]) {
            if (board[nb] && board[nb].color === opp && !line.includes(nb)) {
              score -= state.turn === opp ? 88 : 42;
              break;
            }
          }
        }
      }
    }

    return score;
  }

  // Expand a base state where pendingCaptures > 0 into resulting full-turn outcomes
  function expandCaptures(baseState, captureLimit, baseAction) {
    if (baseState.pendingCaptures <= 0 || baseState.phase === E.PHASE_GAMEOVER) {
      return [{ action: { ...baseAction, captures: [] }, state: baseState }];
    }

    const results = [];
    const firstTargets = rankCaptureTargets(baseState, captureLimit);

    for (const c1 of firstTargets) {
      const s1 = E.captureStone(baseState, c1);
      if (s1.pendingCaptures <= 0 || s1.phase === E.PHASE_GAMEOVER) {
        results.push({
          action: { ...baseAction, captures: [c1] },
          state: s1,
        });
      } else {
        // Double (or triple) mill: pick top follow-up capture(s)
        const nextTargets = rankCaptureTargets(s1, Math.min(2, captureLimit));
        for (const c2 of nextTargets) {
          let s2 = E.captureStone(s1, c2);
          const caps = [c1, c2];
          while (s2.pendingCaptures > 0 && s2.phase !== E.PHASE_GAMEOVER) {
            const top = rankCaptureTargets(s2, 1);
            if (top.length === 0) break;
            s2 = E.captureStone(s2, top[0]);
            caps.push(top[0]);
          }
          results.push({
            action: { ...baseAction, captures: caps },
            state: s2,
          });
        }
      }
    }

    return results;
  }

  function generateTurnCandidates(state, captureLimit) {
    const candidates = [];

    if (state.phase === E.PHASE_PLACEMENT) {
      const placements = E.getLegalPlacements(state);
      for (const node of placements) {
        const next = E.placeStone(state, node);
        const expanded = expandCaptures(next, captureLimit, { type: 'place', node });
        for (const item of expanded) {
          item.orderScore =
            (item.action.captures.length > 0 ? 500 * item.action.captures.length : 0) +
            NODE_WEIGHTS[node];
          candidates.push(item);
        }
      }
    } else if (state.phase === E.PHASE_MOVEMENT) {
      const moves = E.getAllLegalMoves(state, state.turn);
      for (const { from, to } of moves) {
        const next = E.moveStone(state, from, to);
        const expanded = expandCaptures(next, captureLimit, { type: 'move', from, to });
        for (const item of expanded) {
          item.orderScore =
            (item.action.captures.length > 0 ? 600 * item.action.captures.length : 0) +
            NODE_WEIGHTS[to];
          candidates.push(item);
        }
      }
    }

    // Order capturing & central moves first for strong alpha-beta pruning
    candidates.sort((a, b) => b.orderScore - a.orderScore);
    return candidates;
  }

  function alphaBeta(state, depth, alpha, beta, perspective, captureLimit, deadline) {
    if (state.phase === E.PHASE_GAMEOVER) {
      if (state.winner === perspective) return 100000 + depth * 10;
      if (state.winner === E.opponent(perspective)) return -100000 - depth * 10;
      return 0;
    }
    if (depth <= 0 || (deadline && Date.now() >= deadline)) {
      return evaluateState(state, perspective);
    }

    const candidates = generateTurnCandidates(state, captureLimit);
    if (candidates.length === 0) {
      return evaluateState(state, perspective);
    }

    const isMaximizing = state.turn === perspective;

    if (isMaximizing) {
      let best = -Infinity;
      for (const cand of candidates) {
        const val = alphaBeta(
          cand.state,
          depth - 1,
          alpha,
          beta,
          perspective,
          captureLimit,
          deadline
        );
        if (val > best) best = val;
        if (best > alpha) alpha = best;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      let best = Infinity;
      for (const cand of candidates) {
        const val = alphaBeta(
          cand.state,
          depth - 1,
          alpha,
          beta,
          perspective,
          captureLimit,
          deadline
        );
        if (val < best) best = val;
        if (best < beta) beta = best;
        if (beta <= alpha) break;
      }
      return best;
    }
  }

  function chooseCapture(state, difficulty) {
    const targets = rankCaptureTargets(state, 5);
    if (targets.length === 0) return null;
    if (difficulty === 'easy' && targets.length > 1 && Math.random() < 0.35) {
      return targets[Math.floor(Math.random() * Math.min(3, targets.length))];
    }
    return targets[0];
  }

  function chooseAction(state, difficulty = 'medium') {
    if (state.phase === E.PHASE_GAMEOVER) return null;

    if (state.pendingCaptures > 0) {
      const node = chooseCapture(state, difficulty);
      return node !== null ? { type: 'capture', node } : null;
    }

    const perspective = state.turn;
    const captureLimit = difficulty === 'hard' ? 4 : difficulty === 'medium' ? 3 : 2;
    const candidates = generateTurnCandidates(state, captureLimit);
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0].action;

    if (difficulty === 'easy') {
      // Depth 1 evaluation with light randomness for a welcoming casual opponent
      const scored = candidates.map((c) => ({
        action: c.action,
        score: evaluateState(c.state, perspective) + (Math.random() * 55 - 27.5),
      }));
      scored.sort((a, b) => b.score - a.score);
      const pool = scored.slice(0, Math.min(3, scored.length));
      const pick = Math.random() < 0.65 ? pool[0] : pool[Math.floor(Math.random() * pool.length)];
      return pick.action;
    }

    const maxDepth = difficulty === 'hard' ? 3 : 2;
    const timeBudgetMs = difficulty === 'hard' ? 320 : 120;
    const deadline = Date.now() + timeBudgetMs;

    let bestAction = candidates[0].action;
    let bestScore = -Infinity;

    // Iterative deepening up to maxDepth within time budget
    for (let depth = 1; depth <= maxDepth; depth++) {
      let iterBest = candidates[0].action;
      let iterScore = -Infinity;
      let alpha = -Infinity;
      const beta = Infinity;
      const scoredOrder = [];

      for (const cand of candidates) {
        const val = alphaBeta(
          cand.state,
          depth - 1,
          alpha,
          beta,
          perspective,
          captureLimit,
          depth === 1 ? 0 : deadline
        );
        // Tiny tie-breaker jitter so games feel varied and alive
        const jittered = val + (Math.random() * 1.5 - 0.75);
        scoredOrder.push({ cand, val });
        if (jittered > iterScore) {
          iterScore = jittered;
          iterBest = cand.action;
        }
        if (val > alpha) alpha = val;
        if (depth > 1 && Date.now() >= deadline) break;
      }

      if (depth === 1 || Date.now() < deadline || iterScore > bestScore) {
        bestAction = iterBest;
        bestScore = iterScore;
      }

      // Reorder root candidates based on completed search
      if (scoredOrder.length === candidates.length) {
        scoredOrder.sort((a, b) => b.val - a.val);
        for (let i = 0; i < scoredOrder.length; i++) {
          candidates[i] = scoredOrder[i].cand;
        }
      }

      if (bestScore >= 90000 || Date.now() >= deadline) break;
    }

    return bestAction;
  }

  return {
    chooseAction,
    chooseCapture,
    evaluateState,
  };
});
