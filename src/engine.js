(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SanqiEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BLACK = 'black';
  const WHITE = 'white';

  const PHASE_PLACEMENT = 'placement';
  const PHASE_MOVEMENT = 'movement';
  const PHASE_GAMEOVER = 'gameover';

  const NO_CAPTURE_DRAW_LIMIT = 60; // 30 full rounds without capture in Phase 2

  const RING_NAMES = ['外', '中', '内'];
  const POS_NAMES = ['左上', '上中', '右上', '右中', '右下', '下中', '左下', '左中'];

  // SVG coordinates on a 600x600 board (center 300,300; half-sizes 240, 160, 80)
  const RING_RADII = [240, 160, 80];
  const POS_DIRS = [
    [-1, -1], // 0: TL
    [0, -1],  // 1: T
    [1, -1],  // 2: TR
    [1, 0],   // 3: R
    [1, 1],   // 4: BR
    [0, 1],   // 5: B
    [-1, 1],  // 6: BL
    [-1, 0],  // 7: L
  ];

  const NODES = [];
  for (let ring = 0; ring < 3; ring++) {
    const r = RING_RADII[ring];
    for (let pos = 0; pos < 8; pos++) {
      const id = ring * 8 + pos;
      const [dx, dy] = POS_DIRS[pos];
      NODES.push({
        id,
        ring,
        pos,
        isCorner: pos % 2 === 0,
        x: 300 + dx * r,
        y: 300 + dy * r,
        label: `${RING_NAMES[ring]}·${POS_NAMES[pos]}`,
      });
    }
  }

  // 20 three-in-a-row mill lines:
  // - 12 square sides (4 per ring)
  // - 4 corner diagonal radial lines
  // - 4 edge-midpoint radial lines
  const MILL_LINES = [];
  for (let ring = 0; ring < 3; ring++) {
    const base = ring * 8;
    MILL_LINES.push([base + 0, base + 1, base + 2]); // Top
    MILL_LINES.push([base + 2, base + 3, base + 4]); // Right
    MILL_LINES.push([base + 4, base + 5, base + 6]); // Bottom
    MILL_LINES.push([base + 6, base + 7, base + 0]); // Left
  }
  for (let pos = 0; pos < 8; pos++) {
    // Both corners (0,2,4,6) and edge midpoints (1,3,5,7) form radial 3-in-a-row lines
    MILL_LINES.push([pos, 8 + pos, 16 + pos]);
  }

  // Map nodeId -> list of mill lines containing that node
  const NODE_MILLS = Array.from({ length: 24 }, () => []);
  for (const line of MILL_LINES) {
    for (const n of line) {
      NODE_MILLS[n].push(line);
    }
  }

  // 40 undirected board edges -> adjacency list for Phase 2 single-step movement
  const ADJACENCY = Array.from({ length: 24 }, () => []);
  const EDGES = [];
  function addEdge(a, b) {
    ADJACENCY[a].push(b);
    ADJACENCY[b].push(a);
    EDGES.push([a, b]);
  }
  // Ring edges (24)
  for (let ring = 0; ring < 3; ring++) {
    const base = ring * 8;
    for (let pos = 0; pos < 8; pos++) {
      addEdge(base + pos, base + ((pos + 1) % 8));
    }
  }
  // Radial edges (16): Outer<->Middle and Middle<->Inner for all 8 positions
  for (let pos = 0; pos < 8; pos++) {
    addEdge(pos, 8 + pos);
    addEdge(8 + pos, 16 + pos);
  }

  function opponent(color) {
    return color === BLACK ? WHITE : BLACK;
  }

  function cloneBoard(board) {
    return board.map((cell) => (cell ? { color: cell.color, marked: cell.marked } : null));
  }

  const DEFAULT_RULES = {
    protectMills: false, // false: can capture any live opponent stone; true: must capture non-mill stones first
    allowFlying: false,  // false: adjacent 1-step only; true: can fly to any empty node when down to 3 stones
  };

  function normalizeRules(rules) {
    return {
      protectMills: Boolean(rules && rules.protectMills),
      allowFlying: Boolean(rules && rules.allowFlying),
    };
  }

  function cloneState(state) {
    return {
      board: cloneBoard(state.board),
      phase: state.phase,
      turn: state.turn,
      pendingCaptures: state.pendingCaptures,
      lastFormedMills: state.lastFormedMills.map((line) => line.slice()),
      lastAction: state.lastAction ? { ...state.lastAction } : null,
      winner: state.winner,
      winReason: state.winReason,
      moveNumber: state.moveNumber,
      movesSinceCapture: state.movesSinceCapture,
      rules: normalizeRules(state.rules),
      stats: { ...state.stats },
      history: state.history.slice(),
      phaseTransitionInfo: state.phaseTransitionInfo
        ? {
            ...state.phaseTransitionInfo,
            clearedNodes: state.phaseTransitionInfo.clearedNodes.slice(),
          }
        : null,
    };
  }

  function createInitialState(rules) {
    return {
      board: Array(24).fill(null),
      phase: PHASE_PLACEMENT,
      turn: BLACK, // Black places first; White (second player) moves first in Phase 2
      pendingCaptures: 0,
      lastFormedMills: [],
      lastAction: null,
      winner: null,
      winReason: null,
      moveNumber: 0,
      movesSinceCapture: 0,
      rules: normalizeRules(rules),
      stats: {
        blackPlaced: 0,
        whitePlaced: 0,
        blackCaptured: 0,
        whiteCaptured: 0,
        phase1Cleared: 0,
      },
      history: [],
      phaseTransitionInfo: null,
    };
  }

  function isLiveStone(cell, color) {
    return Boolean(cell && !cell.marked && (!color || cell.color === color));
  }

  function countLiveStones(board, color) {
    let count = 0;
    for (let i = 0; i < 24; i++) {
      if (isLiveStone(board[i], color)) count++;
    }
    return count;
  }

  function countMarkedStones(board, color) {
    let count = 0;
    for (let i = 0; i < 24; i++) {
      const c = board[i];
      if (c && c.marked && (!color || c.color === color)) count++;
    }
    return count;
  }

  function countEmptyNodes(board) {
    let count = 0;
    for (let i = 0; i < 24; i++) {
      if (board[i] === null) count++;
    }
    return count;
  }

  // Returns all mill lines passing through `node` currently completed by live stones of `color`
  function getFormedMillsAt(board, node, color) {
    const formed = [];
    for (const line of NODE_MILLS[node]) {
      if (
        isLiveStone(board[line[0]], color) &&
        isLiveStone(board[line[1]], color) &&
        isLiveStone(board[line[2]], color)
      ) {
        formed.push(line);
      }
    }
    return formed;
  }

  // Returns all mill lines currently active on board for `color`
  function getAllActiveMills(board, color) {
    const active = [];
    for (const line of MILL_LINES) {
      if (
        isLiveStone(board[line[0]], color) &&
        isLiveStone(board[line[1]], color) &&
        isLiveStone(board[line[2]], color)
      ) {
        active.push(line);
      }
    }
    return active;
  }

  function canFly(state, color) {
    const mover = color || state.turn;
    return Boolean(
      state.rules &&
        state.rules.allowFlying &&
        state.phase === PHASE_MOVEMENT &&
        countLiveStones(state.board, mover) === 3
    );
  }

  // Default rules: ANY live opponent stone can be captured (including those in an existing mill).
  // When rules.protectMills is true: prioritize non-mill live stones; only allow capturing mill stones if all opponent live stones are in mills.
  function getCapturableNodes(state) {
    if (state.phase === PHASE_GAMEOVER || state.pendingCaptures <= 0) return [];
    const opp = opponent(state.turn);
    const allOpp = [];
    for (let i = 0; i < 24; i++) {
      if (isLiveStone(state.board[i], opp)) {
        allOpp.push(i);
      }
    }
    if (state.rules && state.rules.protectMills) {
      const nonMill = allOpp.filter((i) => getFormedMillsAt(state.board, i, opp).length === 0);
      if (nonMill.length > 0) return nonMill;
    }
    return allOpp;
  }

  function getLegalPlacements(state) {
    if (state.phase !== PHASE_PLACEMENT || state.pendingCaptures > 0) return [];
    const nodes = [];
    for (let i = 0; i < 24; i++) {
      if (state.board[i] === null) nodes.push(i);
    }
    return nodes;
  }

  function getLegalMovesForNode(state, fromNode) {
    if (state.phase !== PHASE_MOVEMENT || state.pendingCaptures > 0) return [];
    if (!isLiveStone(state.board[fromNode], state.turn)) return [];
    const targets = [];
    if (canFly(state, state.turn)) {
      for (let i = 0; i < 24; i++) {
        if (state.board[i] === null) targets.push(i);
      }
      return targets;
    }
    for (const adj of ADJACENCY[fromNode]) {
      if (state.board[adj] === null) targets.push(adj);
    }
    return targets;
  }

  function getAllLegalMoves(state, color) {
    const mover = color || state.turn;
    if (state.phase !== PHASE_MOVEMENT) return [];
    const moves = [];
    const flying = canFly(state, mover);
    for (let from = 0; from < 24; from++) {
      if (!isLiveStone(state.board[from], mover)) continue;
      if (flying) {
        for (let to = 0; to < 24; to++) {
          if (state.board[to] === null) moves.push({ from, to });
        }
      } else {
        for (const to of ADJACENCY[from]) {
          if (state.board[to] === null) {
            moves.push({ from, to });
          }
        }
      }
    }
    return moves;
  }

  function hasAnyLegalMove(state, color) {
    const mover = color || state.turn;
    if (canFly(state, mover)) {
      return countEmptyNodes(state.board) > 0;
    }
    for (let from = 0; from < 24; from++) {
      if (!isLiveStone(state.board[from], mover)) continue;
      for (const to of ADJACENCY[from]) {
        if (state.board[to] === null) return true;
      }
    }
    return false;
  }

  function isBoardFull(board) {
    for (let i = 0; i < 24; i++) {
      if (board[i] === null) return false;
    }
    return true;
  }

  function finishPlacementPhase(next) {
    const clearedNodes = [];
    for (let i = 0; i < 24; i++) {
      if (next.board[i] && next.board[i].marked) {
        clearedNodes.push(i);
      }
    }

    // Rule A4: if all 24 spots are filled and zero stones were marked, game is a draw
    if (clearedNodes.length === 0) {
      next.phase = PHASE_GAMEOVER;
      next.winner = 'draw';
      next.winReason = 'phase1_no_captures_draw';
      next.pendingCaptures = 0;
      next.history.push({
        type: 'system',
        text: '摆满棋盘且双方均无吃子，本局判和',
      });
      return next;
    }

    // Remove all marked stones
    for (const idx of clearedNodes) {
      next.board[idx] = null;
    }

    const blackLeft = countLiveStones(next.board, BLACK);
    const whiteLeft = countLiveStones(next.board, WHITE);

    next.stats.phase1Cleared = clearedNodes.length;
    next.phaseTransitionInfo = {
      clearedNodes,
      blackLeft,
      whiteLeft,
    };

    next.history.push({
      type: 'phase',
      text: `摆棋结束，清除 ${clearedNodes.length} 颗标记棋子（黑余 ${blackLeft}，白余 ${whiteLeft}）`,
    });

    // Immediate victory check if either side ended Phase 1 with fewer than 3 live stones
    if (blackLeft < 3 && whiteLeft < 3) {
      next.phase = PHASE_GAMEOVER;
      next.winner = 'draw';
      next.winReason = 'fewer_than_3';
      return next;
    }
    if (blackLeft < 3) {
      next.phase = PHASE_GAMEOVER;
      next.winner = WHITE;
      next.winReason = 'fewer_than_3';
      return next;
    }
    if (whiteLeft < 3) {
      next.phase = PHASE_GAMEOVER;
      next.winner = BLACK;
      next.winReason = 'fewer_than_3';
      return next;
    }

    // Enter Phase 2: second player (WHITE) moves first!
    next.phase = PHASE_MOVEMENT;
    next.turn = WHITE;
    next.pendingCaptures = 0;
    next.movesSinceCapture = 0;
    next.lastFormedMills = [];

    if (!hasAnyLegalMove(next, WHITE)) {
      next.phase = PHASE_GAMEOVER;
      next.winner = BLACK;
      next.winReason = 'no_moves';
      next.history.push({
        type: 'system',
        text: '白方无路可走，黑方获胜',
      });
    } else {
      next.history.push({
        type: 'phase',
        text: '进入走棋阶段 · 后手白方先走',
      });
    }

    return next;
  }

  function placeStone(state, node) {
    if (state.phase !== PHASE_PLACEMENT || state.pendingCaptures > 0) {
      throw new Error('Cannot place stone in current state');
    }
    if (node < 0 || node >= 24 || state.board[node] !== null) {
      throw new Error(`Invalid placement node: ${node}`);
    }

    const next = cloneState(state);
    next.phaseTransitionInfo = null;
    const color = next.turn;
    const opp = opponent(color);

    next.board[node] = { color, marked: false };
    next.moveNumber += 1;
    if (color === BLACK) next.stats.blackPlaced += 1;
    else next.stats.whitePlaced += 1;

    const formedMills = getFormedMillsAt(next.board, node, color);
    next.lastFormedMills = formedMills;
    next.lastAction = {
      type: 'place',
      color,
      node,
      millsCount: formedMills.length,
    };

    const colorName = color === BLACK ? '黑' : '白';
    const millSuffix =
      formedMills.length >= 2
        ? `（成${formedMills.length === 2 ? '双' : '三'}三！）`
        : formedMills.length === 1
          ? '（成三！）'
          : '';
    next.history.push({
      type: 'place',
      moveNumber: next.moveNumber,
      color,
      node,
      text: `${next.moveNumber}. ${colorName} 摆 ${NODES[node].label}${millSuffix}`,
    });

    const oppLive = countLiveStones(next.board, opp);
    const captures = Math.min(formedMills.length, oppLive);

    if (captures > 0) {
      next.pendingCaptures = captures;
      // Turn remains with current player until captures are selected
      return next;
    }

    if (isBoardFull(next.board)) {
      return finishPlacementPhase(next);
    }

    next.turn = opp;
    return next;
  }

  function moveStone(state, from, to) {
    if (state.phase !== PHASE_MOVEMENT || state.pendingCaptures > 0) {
      throw new Error('Cannot move stone in current state');
    }
    if (from < 0 || from >= 24 || to < 0 || to >= 24) {
      throw new Error('Invalid node index');
    }
    if (!isLiveStone(state.board[from], state.turn)) {
      throw new Error('Source node does not contain current player stone');
    }
    if (state.board[to] !== null) {
      throw new Error('Destination node is not empty');
    }
    if (!canFly(state, state.turn) && !ADJACENCY[from].includes(to)) {
      throw new Error('Destination is not adjacent along a board line');
    }

    const next = cloneState(state);
    next.phaseTransitionInfo = null;
    const color = next.turn;
    const opp = opponent(color);

    next.board[to] = next.board[from];
    next.board[from] = null;
    next.moveNumber += 1;

    const formedMills = getFormedMillsAt(next.board, to, color);
    next.lastFormedMills = formedMills;
    next.lastAction = {
      type: 'move',
      color,
      from,
      to,
      millsCount: formedMills.length,
    };

    const colorName = color === BLACK ? '黑' : '白';
    const millSuffix =
      formedMills.length >= 2
        ? '（成双三！）'
        : formedMills.length === 1
          ? '（成三！）'
          : '';
    next.history.push({
      type: 'move',
      moveNumber: next.moveNumber,
      color,
      from,
      to,
      text: `${next.moveNumber}. ${colorName} 走 ${NODES[from].label} → ${NODES[to].label}${millSuffix}`,
    });

    if (formedMills.length > 0) {
      const oppLive = countLiveStones(next.board, opp);
      next.pendingCaptures = Math.min(formedMills.length, oppLive);
      next.movesSinceCapture = 0;
      return next;
    }

    next.movesSinceCapture += 1;
    if (next.movesSinceCapture >= NO_CAPTURE_DRAW_LIMIT) {
      next.phase = PHASE_GAMEOVER;
      next.winner = 'draw';
      next.winReason = 'no_capture_limit_draw';
      next.history.push({
        type: 'system',
        text: `连续 ${NO_CAPTURE_DRAW_LIMIT / 2} 回合无吃子，本局判和`,
      });
      return next;
    }

    next.turn = opp;
    if (!hasAnyLegalMove(next, opp)) {
      next.phase = PHASE_GAMEOVER;
      next.winner = color;
      next.winReason = 'no_moves';
      next.history.push({
        type: 'system',
        text: `${opp === BLACK ? '黑' : '白'}方无路可走，${colorName}方获胜`,
      });
    }

    return next;
  }

  function captureStone(state, node) {
    if (state.phase === PHASE_GAMEOVER || state.pendingCaptures <= 0) {
      throw new Error('No capture pending');
    }
    const color = state.turn;
    const opp = opponent(color);
    if (node < 0 || node >= 24 || !getCapturableNodes(state).includes(node)) {
      throw new Error(`Invalid capture target: ${node}`);
    }

    const next = cloneState(state);
    next.phaseTransitionInfo = null;

    if (color === BLACK) next.stats.blackCaptured += 1;
    else next.stats.whiteCaptured += 1;

    const colorName = color === BLACK ? '黑' : '白';
    const oppName = opp === BLACK ? '黑' : '白';

    if (next.phase === PHASE_PLACEMENT) {
      // Phase 1: Mark stone as dead, keeping the intersection occupied until Phase 1 ends
      next.board[node] = { color: opp, marked: true };
      next.lastAction = {
        type: 'mark_capture',
        color,
        capturedNode: node,
      };
      next.history.push({
        type: 'capture',
        color,
        node,
        text: `   └ ${colorName} 标吃 ${oppName} ${NODES[node].label}`,
      });

      const remainingOppLive = countLiveStones(next.board, opp);
      next.pendingCaptures = Math.min(next.pendingCaptures - 1, remainingOppLive);

      if (next.pendingCaptures === 0) {
        if (isBoardFull(next.board)) {
          return finishPlacementPhase(next);
        }
        next.turn = opp;
      }
      return next;
    }

    // Phase 2: Immediately remove captured stone from board
    next.board[node] = null;
    next.movesSinceCapture = 0;
    next.lastAction = {
      type: 'remove_capture',
      color,
      capturedNode: node,
    };
    next.history.push({
      type: 'capture',
      color,
      node,
      text: `   └ ${colorName} 吃掉 ${oppName} ${NODES[node].label}`,
    });

    const oppLiveAfter = countLiveStones(next.board, opp);
    if (oppLiveAfter < 3) {
      next.phase = PHASE_GAMEOVER;
      next.winner = color;
      next.winReason = 'fewer_than_3';
      next.pendingCaptures = 0;
      next.history.push({
        type: 'system',
        text: `${oppName}方棋子不足 3 颗，${colorName}方获胜！`,
      });
      return next;
    }

    next.pendingCaptures -= 1;
    if (next.pendingCaptures === 0) {
      next.turn = opp;
      if (!hasAnyLegalMove(next, opp)) {
        next.phase = PHASE_GAMEOVER;
        next.winner = color;
        next.winReason = 'no_moves';
        next.history.push({
          type: 'system',
          text: `${oppName}方无路可走，${colorName}方获胜！`,
        });
      }
    }

    return next;
  }

  return {
    BLACK,
    WHITE,
    PHASE_PLACEMENT,
    PHASE_MOVEMENT,
    PHASE_GAMEOVER,
    NO_CAPTURE_DRAW_LIMIT,
    DEFAULT_RULES,
    NODES,
    EDGES,
    MILL_LINES,
    NODE_MILLS,
    ADJACENCY,
    opponent,
    cloneState,
    createInitialState,
    isLiveStone,
    canFly,
    countLiveStones,
    countMarkedStones,
    countEmptyNodes,
    getFormedMillsAt,
    getAllActiveMills,
    getCapturableNodes,
    getLegalPlacements,
    getLegalMovesForNode,
    getAllLegalMoves,
    hasAnyLegalMove,
    placeStone,
    moveStone,
    captureStone,
  };
});
