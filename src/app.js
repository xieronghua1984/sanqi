(function () {
  'use strict';

  const E = window.SanqiEngine;
  const AI = window.SanqiAI;
  const Sound = window.SanqiSound;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const STONE_RADIUS = 22;

  // Application state
  let ruleOptions = {
    protectMills: true,
    allowFlying: true,
  };
  let gameState = E.createInitialState(ruleOptions);
  let undoStack = [];
  let selectedNode = null;
  let mode = 'ai'; // 'ai' | 'pvp'
  let humanSide = E.BLACK; // 'black' | 'white' (used when mode === 'ai')
  let difficulty = 'medium'; // 'easy' | 'medium' | 'hard'
  let aiThinking = false;
  let aiTimerId = null;
  let aiPlannedCaptures = [];
  let clearingGhosts = []; // [{ node, color }] for Phase 1 -> 2 clearing animation
  let overlayDismissed = false;

  // DOM references
  const els = {
    statusBar: document.getElementById('status-bar'),
    phaseBadge: document.getElementById('phase-badge'),
    progressPill: document.getElementById('progress-pill'),
    turnStoneDot: document.getElementById('turn-stone-dot'),
    statusText: document.getElementById('status-text'),

    layerLines: document.getElementById('layer-lines'),
    layerMills: document.getElementById('layer-mills'),
    layerTrail: document.getElementById('layer-trail'),
    layerNodes: document.getElementById('layer-nodes'),
    layerClearing: document.getElementById('layer-clearing'),
    layerStones: document.getElementById('layer-stones'),
    layerHitboxes: document.getElementById('layer-hitboxes'),

    transitionBanner: document.getElementById('transition-banner'),
    gameoverOverlay: document.getElementById('gameover-overlay'),
    gameoverEmblem: document.getElementById('gameover-emblem'),
    gameoverTitle: document.getElementById('gameover-title'),
    gameoverReason: document.getElementById('gameover-reason'),
    gameoverSummary: document.getElementById('gameover-summary'),

    cardBlack: document.getElementById('card-black'),
    cardWhite: document.getElementById('card-white'),
    roleBlack: document.getElementById('role-black'),
    roleWhite: document.getElementById('role-white'),
    countBlackLive: document.getElementById('count-black-live'),
    countWhiteLive: document.getElementById('count-white-live'),
    countBlackMarked: document.getElementById('count-black-marked'),
    countWhiteMarked: document.getElementById('count-white-marked'),
    metricBlackMarked: document.getElementById('metric-black-marked'),
    metricWhiteMarked: document.getElementById('metric-white-marked'),
    countBlackCaptured: document.getElementById('count-black-captured'),
    countWhiteCaptured: document.getElementById('count-white-captured'),

    aiSettings: document.getElementById('ai-settings'),
    toggleProtectMills: document.getElementById('toggle-protect-mills'),
    toggleAllowFlying: document.getElementById('toggle-allow-flying'),
    btnUndo: document.getElementById('btn-undo'),
    btnRestart: document.getElementById('btn-restart'),
    btnOverlayRestart: document.getElementById('btn-overlay-restart'),
    btnOverlayInspect: document.getElementById('btn-overlay-inspect'),
    btnSound: document.getElementById('btn-sound'),
    soundIcon: document.getElementById('sound-icon'),
    btnRules: document.getElementById('btn-rules'),
    btnCloseRules: document.getElementById('btn-close-rules'),
    btnRulesOk: document.getElementById('btn-rules-ok'),
    rulesModal: document.getElementById('rules-modal'),

    moveCounter: document.getElementById('move-counter'),
    moveLog: document.getElementById('move-log'),
  };

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  }

  function isAITurn() {
    return (
      mode === 'ai' &&
      gameState.phase !== E.PHASE_GAMEOVER &&
      gameState.turn !== humanSide
    );
  }

  function cancelPendingAI() {
    if (aiTimerId !== null) {
      clearTimeout(aiTimerId);
      aiTimerId = null;
    }
    aiThinking = false;
    aiPlannedCaptures = [];
  }

  function initStaticBoard() {
    els.layerLines.innerHTML = '';
    els.layerNodes.innerHTML = '';

    // Draw all 40 board lines
    for (const [a, b] of E.EDGES) {
      const na = E.NODES[a];
      const nb = E.NODES[b];
      els.layerLines.appendChild(
        svgEl('line', {
          x1: na.x,
          y1: na.y,
          x2: nb.x,
          y2: nb.y,
          class: 'board-line',
        })
      );
    }

    // Draw all 24 intersection points
    for (const node of E.NODES) {
      els.layerNodes.appendChild(
        svgEl('circle', {
          cx: node.x,
          cy: node.y,
          r: 4.6,
          class: 'board-node-dot',
        })
      );
    }
  }

  function showTransitionBanner(text) {
    els.transitionBanner.textContent = text;
    els.transitionBanner.classList.remove('hidden');
    // Restart animation cleanly
    els.transitionBanner.style.animation = 'none';
    void els.transitionBanner.offsetWidth;
    els.transitionBanner.style.animation = '';
    setTimeout(() => {
      els.transitionBanner.classList.add('hidden');
    }, 2650);
  }

  function applyStateTransition(prevState, nextState) {
    // Capture cleared stones for Phase 1 -> Phase 2 fade-out animation
    if (nextState.phaseTransitionInfo && nextState.phaseTransitionInfo.clearedNodes.length > 0) {
      clearingGhosts = nextState.phaseTransitionInfo.clearedNodes.map((idx) => ({
        node: idx,
        color: prevState.board[idx] ? prevState.board[idx].color : E.BLACK,
      }));
      Sound.playPhaseTransition();
      showTransitionBanner(
        `摆棋结束 · 清除 ${clearingGhosts.length} 颗死子 · 后手白方先走`
      );
      setTimeout(() => {
        clearingGhosts = [];
        renderClearingLayer();
      }, 620);
    } else if (nextState.phase === E.PHASE_GAMEOVER) {
      Sound.playWin();
    } else if (nextState.pendingCaptures > 0 && prevState.pendingCaptures === 0) {
      Sound.playPlace();
      setTimeout(() => Sound.playMill(), 95);
    } else if (
      nextState.lastAction &&
      (nextState.lastAction.type === 'mark_capture' ||
        nextState.lastAction.type === 'remove_capture')
    ) {
      Sound.playCapture();
    } else {
      Sound.playPlace();
    }

    gameState = nextState;
    selectedNode = null;
    overlayDismissed = false;
    render();
    maybeScheduleAI();
  }

  function pushUndoSnapshot() {
    undoStack.push(E.cloneState(gameState));
    if (undoStack.length > 120) undoStack.shift();
  }

  function handleNodeClick(nodeId) {
    if (gameState.phase === E.PHASE_GAMEOVER || isAITurn() || aiThinking) return;

    // Case 1: Capture selection mode (both Phase 1 & Phase 2)
    if (gameState.pendingCaptures > 0) {
      const capturable = E.getCapturableNodes(gameState);
      if (!capturable.includes(nodeId)) return;
      pushUndoSnapshot();
      const prev = gameState;
      const next = E.captureStone(gameState, nodeId);
      applyStateTransition(prev, next);
      return;
    }

    // Case 2: Phase 1 placement
    if (gameState.phase === E.PHASE_PLACEMENT) {
      if (gameState.board[nodeId] !== null) return;
      pushUndoSnapshot();
      const prev = gameState;
      const next = E.placeStone(gameState, nodeId);
      applyStateTransition(prev, next);
      return;
    }

    // Case 3: Phase 2 movement
    if (gameState.phase === E.PHASE_MOVEMENT) {
      const cell = gameState.board[nodeId];

      // Clicking own stone selects/toggles it
      if (E.isLiveStone(cell, gameState.turn)) {
        const legalTargets = E.getLegalMovesForNode(gameState, nodeId);
        if (legalTargets.length === 0) {
          // Stone is currently boxed in; ignore or clear selection
          selectedNode = null;
          render();
          return;
        }
        selectedNode = selectedNode === nodeId ? null : nodeId;
        render();
        return;
      }

      // Clicking a legal empty destination moves selected stone
      if (selectedNode !== null && cell === null) {
        const legalTargets = E.getLegalMovesForNode(gameState, selectedNode);
        if (legalTargets.includes(nodeId)) {
          pushUndoSnapshot();
          const prev = gameState;
          const next = E.moveStone(gameState, selectedNode, nodeId);
          applyStateTransition(prev, next);
        }
      }
    }
  }

  function maybeScheduleAI() {
    if (!isAITurn()) return;
    cancelPendingAI();
    aiThinking = true;
    renderStatusBar();

    const isFollowUpCapture = gameState.pendingCaptures > 0;
    const delay = isFollowUpCapture ? 520 : 420;

    aiTimerId = setTimeout(() => {
      aiTimerId = null;
      if (!isAITurn()) {
        aiThinking = false;
        return;
      }

      const prev = gameState;
      let next = null;

      if (gameState.pendingCaptures > 0) {
        let target = null;
        while (aiPlannedCaptures.length > 0 && target === null) {
          const cand = aiPlannedCaptures.shift();
          if (E.getCapturableNodes(gameState).includes(cand)) {
            target = cand;
          }
        }
        if (target === null) {
          target = AI.chooseCapture(gameState, difficulty);
        }
        if (target !== null) {
          next = E.captureStone(gameState, target);
        }
      } else {
        const action = AI.chooseAction(gameState, difficulty);
        if (action) {
          aiPlannedCaptures = Array.isArray(action.captures) ? action.captures.slice() : [];
          if (action.type === 'place') {
            next = E.placeStone(gameState, action.node);
          } else if (action.type === 'move') {
            next = E.moveStone(gameState, action.from, action.to);
          }
        }
      }

      aiThinking = false;
      if (next) {
        applyStateTransition(prev, next);
      } else {
        render();
      }
    }, delay);
  }

  function handleUndo() {
    if (undoStack.length === 0) return;
    cancelPendingAI();
    clearingGhosts = [];

    if (mode === 'pvp') {
      gameState = undoStack.pop();
    } else {
      // In AI mode, rewind to the most recent snapshot where it is human's turn
      while (undoStack.length > 0) {
        const snap = undoStack.pop();
        gameState = snap;
        if (snap.turn === humanSide && snap.phase !== E.PHASE_GAMEOVER) {
          break;
        }
      }
    }

    selectedNode = null;
    overlayDismissed = false;
    render();
    if (isAITurn()) {
      maybeScheduleAI();
    }
  }

  function restartGame() {
    cancelPendingAI();
    gameState = E.createInitialState(ruleOptions);
    undoStack = [];
    selectedNode = null;
    clearingGhosts = [];
    overlayDismissed = false;
    els.transitionBanner.classList.add('hidden');
    render();
    maybeScheduleAI();
  }

  function renderClearingLayer() {
    els.layerClearing.innerHTML = '';
    for (const ghost of clearingGhosts) {
      const n = E.NODES[ghost.node];
      const g = svgEl('g', { class: 'stone-group clearing' });
      g.appendChild(
        svgEl('circle', {
          cx: n.x,
          cy: n.y,
          r: STONE_RADIUS,
          fill: ghost.color === E.BLACK ? 'url(#stone-black)' : 'url(#stone-white)',
        })
      );
      g.appendChild(
        svgEl('circle', {
          cx: n.x,
          cy: n.y,
          r: STONE_RADIUS - 3,
          fill: 'none',
          stroke: '#C43B31',
          'stroke-width': 2.5,
        })
      );
      els.layerClearing.appendChild(g);
    }
  }

  function renderBoard() {
    els.layerMills.innerHTML = '';
    els.layerTrail.innerHTML = '';
    els.layerStones.innerHTML = '';
    els.layerHitboxes.innerHTML = '';

    renderClearingLayer();

    // 1. Highlight recently formed mill line(s)
    if (gameState.lastFormedMills && gameState.lastFormedMills.length > 0) {
      for (const line of gameState.lastFormedMills) {
        const start = E.NODES[line[0]];
        const end = E.NODES[line[2]];
        els.layerMills.appendChild(
          svgEl('line', {
            x1: start.x,
            y1: start.y,
            x2: end.x,
            y2: end.y,
            class: 'mill-highlight',
          })
        );
      }
    }

    // 2. Show movement trail for the most recent Phase 2 move
    if (
      gameState.phase === E.PHASE_MOVEMENT &&
      gameState.lastAction &&
      gameState.lastAction.type === 'move'
    ) {
      const fromN = E.NODES[gameState.lastAction.from];
      const toN = E.NODES[gameState.lastAction.to];
      els.layerTrail.appendChild(
        svgEl('line', {
          x1: fromN.x,
          y1: fromN.y,
          x2: toN.x,
          y2: toN.y,
          class: 'move-trail',
        })
      );
    }

    const humanCanAct = gameState.phase !== E.PHASE_GAMEOVER && !isAITurn() && !aiThinking;
    const capturableSet = new Set(
      humanCanAct && gameState.pendingCaptures > 0 ? E.getCapturableNodes(gameState) : []
    );
    const legalMoveTargets = new Set(
      humanCanAct &&
        gameState.phase === E.PHASE_MOVEMENT &&
        gameState.pendingCaptures === 0 &&
        selectedNode !== null
        ? E.getLegalMovesForNode(gameState, selectedNode)
        : []
    );

    const lastPlacedOrMovedNode =
      gameState.lastAction &&
      (gameState.lastAction.type === 'place'
        ? gameState.lastAction.node
        : gameState.lastAction.type === 'move'
          ? gameState.lastAction.to
          : null);

    // 3. Draw legal destination indicators in Phase 2
    for (const targetId of legalMoveTargets) {
      const n = E.NODES[targetId];
      els.layerTrail.appendChild(
        svgEl('circle', {
          cx: n.x,
          cy: n.y,
          r: 16,
          class: 'valid-target-ring',
        })
      );
    }

    // 4. Draw all stones on the board
    for (let i = 0; i < 24; i++) {
      const cell = gameState.board[i];
      if (!cell) continue;
      const n = E.NODES[i];
      const isSelected = selectedNode === i;
      const isLast = lastPlacedOrMovedNode === i;
      const isCapturable = capturableSet.has(i);

      const g = svgEl('g', {
        class: `stone-group${cell.marked ? ' marked' : ''}${isLast ? ' entering' : ''}`,
      });

      // Selection halo behind stone
      if (isSelected) {
        g.appendChild(
          svgEl('circle', {
            cx: n.x,
            cy: n.y,
            r: STONE_RADIUS + 5.5,
            class: 'selected-ring',
          })
        );
      }

      // Capturable pulsing target ring
      if (isCapturable) {
        g.appendChild(
          svgEl('circle', {
            cx: n.x,
            cy: n.y,
            r: STONE_RADIUS + 6,
            class: 'capture-target-ring',
          })
        );
      }

      // Main Yunzi Go stone
      g.appendChild(
        svgEl('circle', {
          cx: n.x,
          cy: n.y,
          r: STONE_RADIUS,
          fill: cell.color === E.BLACK ? 'url(#stone-black)' : 'url(#stone-white)',
          stroke: cell.color === E.WHITE ? 'rgba(92, 74, 52, 0.32)' : 'rgba(0, 0, 0, 0.35)',
          'stroke-width': 1,
          filter: isSelected ? 'url(#stone-lifted)' : 'url(#stone-shadow)',
        })
      );

      // Marked dead stone seal (Phase 1 captured stone)
      if (cell.marked) {
        g.appendChild(
          svgEl('circle', {
            cx: n.x,
            cy: n.y,
            r: STONE_RADIUS - 3.5,
            fill: 'rgba(196, 59, 49, 0.14)',
            stroke: '#C43B31',
            'stroke-width': 2.6,
          })
        );
        const d = 8.5;
        g.appendChild(
          svgEl('line', {
            x1: n.x - d,
            y1: n.y - d,
            x2: n.x + d,
            y2: n.y + d,
            stroke: '#C43B31',
            'stroke-width': 3.2,
            'stroke-linecap': 'round',
          })
        );
        g.appendChild(
          svgEl('line', {
            x1: n.x + d,
            y1: n.y - d,
            x2: n.x - d,
            y2: n.y + d,
            stroke: '#C43B31',
            'stroke-width': 3.2,
            'stroke-linecap': 'round',
          })
        );
      } else if (isLast) {
        // Subtle last-move indicator dot
        g.appendChild(
          svgEl('circle', {
            cx: n.x,
            cy: n.y,
            r: 4.5,
            fill: cell.color === E.BLACK ? '#E8B86A' : '#C43B31',
          })
        );
      }

      els.layerStones.appendChild(g);
    }

    // 5. Interactive hitboxes with hover preview
    for (let i = 0; i < 24; i++) {
      const n = E.NODES[i];
      const cell = gameState.board[i];
      let playable = false;
      let showGhost = false;
      let isCapturable = false;

      if (humanCanAct) {
        if (gameState.pendingCaptures > 0) {
          if (capturableSet.has(i)) {
            playable = true;
            isCapturable = true;
          }
        } else if (gameState.phase === E.PHASE_PLACEMENT) {
          if (cell === null) {
            playable = true;
            showGhost = true;
          }
        } else if (gameState.phase === E.PHASE_MOVEMENT) {
          if (E.isLiveStone(cell, gameState.turn) && E.getLegalMovesForNode(gameState, i).length > 0) {
            playable = true;
          } else if (legalMoveTargets.has(i)) {
            playable = true;
            showGhost = true;
          }
        }
      }

      const wrap = svgEl('g', {
        class: `hitbox-wrap${isCapturable ? ' capturable' : ''}`,
      });

      if (showGhost) {
        wrap.appendChild(
          svgEl('circle', {
            cx: n.x,
            cy: n.y,
            r: STONE_RADIUS,
            fill: gameState.turn === E.BLACK ? 'url(#stone-black)' : 'url(#stone-white)',
            class: 'hover-ghost',
          })
        );
      }

      if (isCapturable) {
        wrap.appendChild(
          svgEl('circle', {
            cx: n.x,
            cy: n.y,
            r: STONE_RADIUS + 4,
            class: 'capture-hover-ring',
          })
        );
      }

      const hit = svgEl('circle', {
        cx: n.x,
        cy: n.y,
        r: 28,
        class: `hitbox${playable ? ' playable' : ''}`,
        'data-node': i,
      });
      hit.addEventListener('click', () => handleNodeClick(i));
      wrap.appendChild(hit);

      els.layerHitboxes.appendChild(wrap);
    }
  }

  function renderStatusBar() {
    const colorLabel = gameState.turn === E.BLACK ? '黑方' : '白方';
    const oppLabel = gameState.turn === E.BLACK ? '白方' : '黑方';

    els.statusBar.classList.remove('capture-alert', 'phase-movement');

    if (gameState.phase === E.PHASE_GAMEOVER) {
      els.phaseBadge.textContent = '对局结束';
      els.progressPill.textContent = `共 ${gameState.moveNumber} 步`;
      if (gameState.winner === 'draw') {
        els.turnStoneDot.classList.add('hidden');
        els.statusText.textContent = '本局和棋';
      } else {
        els.turnStoneDot.classList.remove('hidden');
        els.turnStoneDot.className = `mini-stone ${gameState.winner}`;
        els.statusText.textContent = `${gameState.winner === E.BLACK ? '黑方' : '白方'}获胜！`;
      }
      return;
    }

    els.turnStoneDot.classList.remove('hidden');
    els.turnStoneDot.className = `mini-stone ${gameState.turn}`;

    if (gameState.phase === E.PHASE_PLACEMENT) {
      const filled = 24 - E.countEmptyNodes(gameState.board);
      els.phaseBadge.textContent = '第一阶段 · 摆棋';
      els.progressPill.textContent = `${filled} / 24 位`;
    } else {
      els.phaseBadge.textContent = '第二阶段 · 走棋';
      els.statusBar.classList.add('phase-movement');
      const blackLive = E.countLiveStones(gameState.board, E.BLACK);
      const whiteLive = E.countLiveStones(gameState.board, E.WHITE);
      els.progressPill.textContent = `黑 ${blackLive} : 白 ${whiteLive}`;
    }

    if (aiThinking || isAITurn()) {
      if (gameState.pendingCaptures > 0) {
        els.statusBar.classList.add('capture-alert');
        els.statusText.textContent = `${colorLabel}（AI）成三，正在挑选吃子…`;
      } else {
        els.statusText.textContent = `${colorLabel}（AI）思考中…`;
      }
      return;
    }

    if (gameState.pendingCaptures > 0) {
      els.statusBar.classList.add('capture-alert');
      const verb = gameState.phase === E.PHASE_PLACEMENT ? '标记吃掉' : '吃掉';
      const oppLiveCount = E.countLiveStones(gameState.board, E.opponent(gameState.turn));
      const capturableCount = E.getCapturableNodes(gameState).length;
      const protectHint =
        gameState.rules && gameState.rules.protectMills && capturableCount < oppLiveCount
          ? '（已成三棋子受保护）'
          : '';
      els.statusText.textContent = `${colorLabel}成三！请点击${verb} ${gameState.pendingCaptures} 颗${oppLabel}棋子${protectHint}`;
    } else if (gameState.phase === E.PHASE_PLACEMENT) {
      els.statusText.textContent = `轮到${colorLabel}摆棋，请点击棋盘空位`;
    } else if (selectedNode !== null) {
      const flying = E.canFly(gameState, gameState.turn);
      els.statusText.textContent = flying
        ? `已选中 ${E.NODES[selectedNode].label}（飞子模式），可点击任意绿色空位落子`
        : `已选中 ${E.NODES[selectedNode].label}，请点击绿色相邻空位落子`;
    } else {
      const flying = E.canFly(gameState, gameState.turn);
      els.statusText.textContent = flying
        ? `轮到${colorLabel}飞子！剩余 3 子，选中后可跳至任意空位`
        : `轮到${colorLabel}走棋，请选中一颗己方棋子`;
    }
  }

  function renderSidePanel() {
    const blackLive = E.countLiveStones(gameState.board, E.BLACK);
    const whiteLive = E.countLiveStones(gameState.board, E.WHITE);
    const blackMarked = E.countMarkedStones(gameState.board, E.BLACK);
    const whiteMarked = E.countMarkedStones(gameState.board, E.WHITE);

    els.countBlackLive.textContent = blackLive;
    els.countWhiteLive.textContent = whiteLive;
    els.countBlackMarked.textContent = blackMarked;
    els.countWhiteMarked.textContent = whiteMarked;
    els.countBlackCaptured.textContent = gameState.stats.blackCaptured;
    els.countWhiteCaptured.textContent = gameState.stats.whiteCaptured;

    const showMarked = gameState.phase === E.PHASE_PLACEMENT;
    els.metricBlackMarked.classList.toggle('hidden-metric', !showMarked);
    els.metricWhiteMarked.classList.toggle('hidden-metric', !showMarked);

    els.cardBlack.classList.toggle(
      'active',
      gameState.phase !== E.PHASE_GAMEOVER && gameState.turn === E.BLACK
    );
    els.cardWhite.classList.toggle(
      'active',
      gameState.phase !== E.PHASE_GAMEOVER && gameState.turn === E.WHITE
    );

    if (mode === 'pvp') {
      els.roleBlack.textContent = '玩家 1 · 先手摆棋';
      els.roleWhite.textContent = '玩家 2 · 走棋先手';
    } else if (humanSide === E.BLACK) {
      els.roleBlack.textContent = '你 · 先手摆棋';
      els.roleWhite.textContent = 'AI · 走棋先手';
    } else {
      els.roleBlack.textContent = 'AI · 先手摆棋';
      els.roleWhite.textContent = '你 · 走棋先手';
    }

    els.btnUndo.disabled = undoStack.length === 0;
    els.moveCounter.textContent = `第 ${gameState.moveNumber} 步`;

    // Render Move Log
    els.moveLog.innerHTML = '';
    if (gameState.history.length === 0) {
      const li = document.createElement('li');
      li.className = 'log-empty';
      li.textContent = '落子后将在此记录对局过程';
      els.moveLog.appendChild(li);
    } else {
      for (const item of gameState.history) {
        const li = document.createElement('li');
        if (item.type === 'capture') li.className = 'log-capture';
        else if (item.type === 'phase') li.className = 'log-phase';
        else if (item.type === 'system') li.className = 'log-system';
        li.textContent = item.text;
        els.moveLog.appendChild(li);
      }
      els.moveLog.scrollTop = els.moveLog.scrollHeight;
    }
  }

  function renderGameOverOverlay() {
    if (gameState.phase !== E.PHASE_GAMEOVER || overlayDismissed) {
      els.gameoverOverlay.classList.add('hidden');
      return;
    }

    els.gameoverOverlay.classList.remove('hidden');

    if (gameState.winner === 'draw') {
      els.gameoverEmblem.className = 'gameover-emblem draw';
      els.gameoverEmblem.textContent = '和';
      els.gameoverTitle.textContent = '握手言和';
    } else if (gameState.winner === E.BLACK) {
      els.gameoverEmblem.className = 'gameover-emblem black';
      els.gameoverEmblem.textContent = '黑';
      els.gameoverTitle.textContent =
        mode === 'ai' ? (humanSide === E.BLACK ? '黑方获胜（你赢了！）' : '黑方获胜（AI 胜）') : '黑方获胜';
    } else {
      els.gameoverEmblem.className = 'gameover-emblem white';
      els.gameoverEmblem.textContent = '白';
      els.gameoverTitle.textContent =
        mode === 'ai' ? (humanSide === E.WHITE ? '白方获胜（你赢了！）' : '白方获胜（AI 胜）') : '白方获胜';
    }

    const reasonMap = {
      fewer_than_3: '对方剩余棋子不足 3 颗',
      no_moves: '对方所有棋子均被封锁，无路可走',
      phase1_no_captures_draw: '摆满 24 位后双方均无吃子，按规则判和',
      no_capture_limit_draw: `走棋阶段连续 ${E.NO_CAPTURE_DRAW_LIMIT / 2} 回合无吃子，判和`,
    };
    els.gameoverReason.textContent = reasonMap[gameState.winReason] || '对局结束';

    const bLive = E.countLiveStones(gameState.board, E.BLACK);
    const wLive = E.countLiveStones(gameState.board, E.WHITE);
    els.gameoverSummary.innerHTML = `<span>黑余 <strong>${bLive}</strong> 子</span><span>白余 <strong>${wLive}</strong> 子</span><span>共 <strong>${gameState.moveNumber}</strong> 步</span>`;
  }

  function render() {
    renderBoard();
    renderStatusBar();
    renderSidePanel();
    renderGameOverOverlay();
  }

  function bindEvents() {
    // Mode switch
    document.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.mode;
        if (nextMode === mode) return;
        mode = nextMode;
        document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
        els.aiSettings.classList.toggle('hidden', mode !== 'ai');
        restartGame();
      });
    });

    // Side switch (AI mode)
    document.querySelectorAll('[data-side]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextSide = btn.dataset.side;
        if (nextSide === humanSide) return;
        humanSide = nextSide;
        document.querySelectorAll('[data-side]').forEach((b) => b.classList.toggle('active', b.dataset.side === humanSide));
        restartGame();
      });
    });

    // AI difficulty
    document.querySelectorAll('[data-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        difficulty = btn.dataset.diff;
        document.querySelectorAll('[data-diff]').forEach((b) => b.classList.toggle('active', b.dataset.diff === difficulty));
      });
    });

    // Rule option toggles (default ON)
    if (els.toggleProtectMills) {
      els.toggleProtectMills.checked = ruleOptions.protectMills;
      els.toggleProtectMills.addEventListener('change', () => {
        ruleOptions.protectMills = els.toggleProtectMills.checked;
        restartGame();
      });
    }
    if (els.toggleAllowFlying) {
      els.toggleAllowFlying.checked = ruleOptions.allowFlying;
      els.toggleAllowFlying.addEventListener('change', () => {
        ruleOptions.allowFlying = els.toggleAllowFlying.checked;
        restartGame();
      });
    }

    els.btnUndo.addEventListener('click', handleUndo);
    els.btnRestart.addEventListener('click', restartGame);
    els.btnOverlayRestart.addEventListener('click', restartGame);
    els.btnOverlayInspect.addEventListener('click', () => {
      overlayDismissed = true;
      renderGameOverOverlay();
    });

    // Sound toggle
    els.btnSound.addEventListener('click', () => {
      const next = !Sound.isEnabled();
      Sound.setEnabled(next);
      els.btnSound.setAttribute('aria-pressed', String(next));
      els.soundIcon.textContent = next ? '🔊' : '🔇';
      const label = els.btnSound.querySelector('.btn-label');
      if (label) label.textContent = next ? '音效开' : '音效关';
    });

    // Rules modal
    const openRules = () => els.rulesModal.classList.remove('hidden');
    const closeRules = () => els.rulesModal.classList.add('hidden');

    els.btnRules.addEventListener('click', openRules);
    els.btnCloseRules.addEventListener('click', closeRules);
    els.btnRulesOk.addEventListener('click', closeRules);
    els.rulesModal.addEventListener('click', (e) => {
      if (e.target === els.rulesModal) closeRules();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !els.rulesModal.classList.contains('hidden')) {
        closeRules();
      }
    });
  }

  // Bootstrap
  initStaticBoard();
  bindEvents();
  render();
})();
