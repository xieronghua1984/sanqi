import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const E = require('../src/engine.js');

test('board geometry has 24 nodes, 40 edges, and 20 mill lines', () => {
  assert.equal(E.NODES.length, 24);
  assert.equal(E.EDGES.length, 40);
  assert.equal(E.MILL_LINES.length, 20);

  // Check degrees: outer (0..7) = 3, middle (8..15) = 4, inner (16..23) = 3
  for (let i = 0; i < 24; i++) {
    const expectedDegree = i >= 8 && i < 16 ? 4 : 3;
    assert.equal(E.ADJACENCY[i].length, expectedDegree, `node ${i} degree`);
    for (const nb of E.ADJACENCY[i]) {
      assert.ok(E.ADJACENCY[nb].includes(i), `symmetry ${i}<->${nb}`);
    }
  }

  // Check mill counts per node: corners = 3 mills, midpoints = 2 mills
  for (let i = 0; i < 24; i++) {
    const expectedMills = i % 2 === 0 ? 3 : 2;
    assert.equal(E.NODE_MILLS[i].length, expectedMills, `node ${i} mills`);
  }
});

test('Phase 1: forming mill marks opponent stone, blocks re-placement, and dead stone cannot form mill', () => {
  let s = E.createInitialState();
  s = E.placeStone(s, 0); // B outer-TL
  s = E.placeStone(s, 8); // W mid-TL
  s = E.placeStone(s, 1); // B outer-T
  s = E.placeStone(s, 9); // W mid-T
  s = E.placeStone(s, 2); // B outer-TR -> forms mill [0,1,2]!

  assert.equal(s.turn, E.BLACK);
  assert.equal(s.pendingCaptures, 1);
  assert.equal(s.lastFormedMills.length, 1);

  // Black marks White's stone at 8 (mid-TL)
  s = E.captureStone(s, 8);
  assert.equal(s.pendingCaptures, 0);
  assert.equal(s.turn, E.WHITE);
  assert.deepEqual(s.board[8], { color: E.WHITE, marked: true });

  // Cannot place on marked node 8
  assert.throws(() => E.placeStone(s, 8));

  // White places at 10 (mid-TR): nodes 9 & 10 are live White, 8 is marked dead -> MUST NOT form mill!
  s = E.placeStone(s, 10);
  assert.equal(s.pendingCaptures, 0);
  assert.equal(s.lastFormedMills.length, 0);
  assert.equal(s.turn, E.BLACK);
});

test('Phase 1: double mill allows capturing 2 opponent stones including stones already in a mill', () => {
  let s = E.createInitialState();
  // Set up Black at 1, 2 (for [0,1,2]) and 6, 7 (for [6,7,0]), and White mill at [16,17,18]
  s = E.placeStone(s, 1);  // B
  s = E.placeStone(s, 16); // W
  s = E.placeStone(s, 2);  // B
  s = E.placeStone(s, 17); // W
  s = E.placeStone(s, 6);  // B
  s = E.placeStone(s, 18); // W -> forms mill [16,17,18]!
  assert.equal(s.pendingCaptures, 1);
  s = E.captureStone(s, 6); // W marks B at 6 -> wait, let's mark another B stone so double mill still works!

  // Restart with clean double mill setup
  s = E.createInitialState();
  s = E.placeStone(s, 1);  // B
  s = E.placeStone(s, 16); // W
  s = E.placeStone(s, 2);  // B
  s = E.placeStone(s, 17); // W
  s = E.placeStone(s, 6);  // B
  s = E.placeStone(s, 20); // W
  s = E.placeStone(s, 7);  // B
  s = E.placeStone(s, 18); // W forms [16,17,18]
  assert.equal(s.pendingCaptures, 1);
  // Let White mark B at 1? No, we want to test Black double mill at 0 -> let's place a decoy B stone first
  s = E.createInitialState();
  s = E.placeStone(s, 12); // B decoy
  s = E.placeStone(s, 16); // W
  s = E.placeStone(s, 1);  // B
  s = E.placeStone(s, 17); // W
  s = E.placeStone(s, 2);  // B
  s = E.placeStone(s, 18); // W forms [16,17,18]!
  s = E.captureStone(s, 12); // W marks B decoy at 12
  s = E.placeStone(s, 6);  // B
  s = E.placeStone(s, 20); // W
  s = E.placeStone(s, 7);  // B
  s = E.placeStone(s, 22); // W
  s = E.placeStone(s, 0);  // B completes BOTH [0,1,2] and [6,7,0]!

  assert.equal(s.pendingCaptures, 2);
  assert.equal(s.lastFormedMills.length, 2);

  // Per confirmed rule A2: Black CAN capture White's stones inside [16,17,18] mill
  const capturable = E.getCapturableNodes(s);
  assert.ok(capturable.includes(16));
  assert.ok(capturable.includes(17));
  assert.ok(capturable.includes(18));

  s = E.captureStone(s, 16);
  assert.equal(s.pendingCaptures, 1);
  assert.equal(s.turn, E.BLACK);
  // Cannot capture already marked stone 16 again
  assert.throws(() => E.captureStone(s, 16));

  s = E.captureStone(s, 17);
  assert.equal(s.pendingCaptures, 0);
  assert.equal(s.turn, E.WHITE);
});

test('Phase 1 -> Phase 2 transition removes all marked stones and lets White (second player) move first', () => {
  const s = E.createInitialState();
  // Construct state with 23 nodes filled, 3 marked stones, 1 empty node (node 23)
  // Fill safely without accidental mills except controlled ones
  for (let i = 0; i < 23; i++) {
    s.board[i] = { color: i % 2 === 0 ? E.BLACK : E.WHITE, marked: false };
  }
  s.board[1] = { color: E.WHITE, marked: true };
  s.board[3] = { color: E.WHITE, marked: true };
  s.board[4] = { color: E.BLACK, marked: true };
  s.turn = E.WHITE; // 24th placement is White

  // Place at node 23 (inner-L); ensure [22,23,16] and [7,15,23] are not mills for White:
  // 22 is BLACK, 16 is BLACK, 7 is WHITE, 15 is WHITE -> change 7 to BLACK so no mill on 23
  s.board[7] = { color: E.BLACK, marked: false };

  const after = E.placeStone(s, 23);
  assert.equal(after.phase, E.PHASE_MOVEMENT);
  assert.equal(after.turn, E.WHITE, 'Second player (White) must move first in Phase 2');
  assert.equal(after.board[1], null, 'Marked stone 1 cleared');
  assert.equal(after.board[3], null, 'Marked stone 3 cleared');
  assert.equal(after.board[4], null, 'Marked stone 4 cleared');
  assert.deepEqual(after.phaseTransitionInfo.clearedNodes, [1, 3, 4]);
});

test('Phase 1 ends in draw when all 24 positions are filled with zero marked stones', () => {
  const s = E.createInitialState();
  // Checkerboard-like pattern with zero mills
  const pattern = [
    0, 1, 0, 1, 0, 1, 0, 1,
    1, 0, 1, 0, 1, 0, 1, 0,
    0, 1, 0, 1, 0, 1, 0, null,
  ];
  for (let i = 0; i < 23; i++) {
    s.board[i] = { color: pattern[i] === 0 ? E.BLACK : E.WHITE, marked: false };
  }
  s.turn = E.WHITE;
  // Placing WHITE at 23: lines [22,23,16] has B,W,B (no mill), [7,15,23] has W,B,W (no mill)
  const after = E.placeStone(s, 23);
  assert.equal(after.phase, E.PHASE_GAMEOVER);
  assert.equal(after.winner, 'draw');
  assert.equal(after.winReason, 'phase1_no_captures_draw');
});

test('Phase 1: 24th placement forming a mill still allows marking before Phase 2 starts', () => {
  const s = E.createInitialState();
  for (let i = 0; i < 23; i++) {
    s.board[i] = { color: i % 2 === 0 ? E.BLACK : E.WHITE, marked: false };
  }
  // Make [7, 15, 23] a White mill when White places at 23
  s.board[7] = { color: E.WHITE, marked: false };
  s.board[15] = { color: E.WHITE, marked: false };
  s.turn = E.WHITE;

  let next = E.placeStone(s, 23);
  assert.equal(next.phase, E.PHASE_PLACEMENT, 'Stays in placement until capture is selected');
  assert.equal(next.pendingCaptures, 1);

  next = E.captureStone(next, 0); // Mark Black at 0
  assert.equal(next.phase, E.PHASE_MOVEMENT);
  assert.equal(next.board[0], null, 'Just-marked stone is removed at Phase 2 start');
  assert.equal(next.turn, E.WHITE);
});

test('Phase 2: single-step movement only (no flying at 3 stones), capture removes immediately, <3 loses', () => {
  const s = E.createInitialState();
  s.phase = E.PHASE_MOVEMENT;
  s.turn = E.WHITE;
  // White has 3 stones: 0, 1, 3 (can move 3 -> 2 to form mill [0,1,2])
  s.board[0] = { color: E.WHITE, marked: false };
  s.board[1] = { color: E.WHITE, marked: false };
  s.board[3] = { color: E.WHITE, marked: false };
  // Black has 3 stones: 16, 17, 18
  s.board[16] = { color: E.BLACK, marked: false };
  s.board[17] = { color: E.BLACK, marked: false };
  s.board[18] = { color: E.BLACK, marked: false };

  // Flying is NOT allowed even with 3 stones
  assert.throws(() => E.moveStone(s, 3, 20));

  // Valid adjacent move 3 -> 2 completes [0,1,2]
  let next = E.moveStone(s, 3, 2);
  assert.equal(next.pendingCaptures, 1);
  assert.equal(next.board[3], null);
  assert.deepEqual(next.board[2], { color: E.WHITE, marked: false });

  // Capturing Black stone drops Black to 2 stones -> White wins immediately!
  next = E.captureStone(next, 16);
  assert.equal(next.board[16], null);
  assert.equal(next.phase, E.PHASE_GAMEOVER);
  assert.equal(next.winner, E.WHITE);
  assert.equal(next.winReason, 'fewer_than_3');
});

test('Phase 2: player with no legal moves loses immediately', () => {
  const s = E.createInitialState();
  s.phase = E.PHASE_MOVEMENT;
  s.turn = E.WHITE;
  // Black has 3 stones tightly cornered at 0, 1, 7; neighbors of 0={1,7,8}, 1={0,2,9}, 7={6,0,15}
  s.board[0] = { color: E.BLACK, marked: false };
  s.board[1] = { color: E.BLACK, marked: false };
  s.board[7] = { color: E.BLACK, marked: false };
  // White surrounds 2, 8, 9, 15, and moves 5 -> 6 to seal Black's last exit!
  s.board[2] = { color: E.WHITE, marked: false };
  s.board[8] = { color: E.WHITE, marked: false };
  s.board[9] = { color: E.WHITE, marked: false };
  s.board[15] = { color: E.WHITE, marked: false };
  s.board[5] = { color: E.WHITE, marked: false };

  const after = E.moveStone(s, 5, 6);
  assert.equal(after.phase, E.PHASE_GAMEOVER);
  assert.equal(after.winner, E.WHITE);
  assert.equal(after.winReason, 'no_moves');
});

test('Variant rule protectMills: blocks capturing mill stones unless all opponent stones are in mills', () => {
  const s = E.createInitialState({ protectMills: true });
  s.phase = E.PHASE_MOVEMENT;
  s.turn = E.BLACK;
  s.pendingCaptures = 1;
  // White has a mill at [16,17,18] PLUS one non-mill stone at 20
  s.board[16] = { color: E.WHITE, marked: false };
  s.board[17] = { color: E.WHITE, marked: false };
  s.board[18] = { color: E.WHITE, marked: false };
  s.board[20] = { color: E.WHITE, marked: false };

  assert.deepEqual(E.getCapturableNodes(s), [20]);
  assert.throws(() => E.captureStone(s, 16));

  // If only mill stones remain, all of them become capturable
  s.board[20] = null;
  assert.deepEqual(E.getCapturableNodes(s), [16, 17, 18]);
});

test('Variant rule allowFlying: player with exactly 3 stones can fly to any empty node', () => {
  const s = E.createInitialState({ allowFlying: true });
  s.phase = E.PHASE_MOVEMENT;
  s.turn = E.WHITE;
  s.board[0] = { color: E.WHITE, marked: false };
  s.board[1] = { color: E.WHITE, marked: false };
  s.board[7] = { color: E.WHITE, marked: false };
  // Surrounded on all adjacent nodes by Black, yet White can still fly to 20!
  s.board[2] = { color: E.BLACK, marked: false };
  s.board[6] = { color: E.BLACK, marked: false };
  s.board[8] = { color: E.BLACK, marked: false };
  s.board[9] = { color: E.BLACK, marked: false };
  s.board[15] = { color: E.BLACK, marked: false };

  assert.equal(E.canFly(s, E.WHITE), true);
  assert.equal(E.hasAnyLegalMove(s, E.WHITE), true);
  const next = E.moveStone(s, 0, 20);
  assert.equal(next.board[0], null);
  assert.deepEqual(next.board[20], { color: E.WHITE, marked: false });
});

