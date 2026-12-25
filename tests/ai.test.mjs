import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const E = require('../src/engine.js');
const AI = require('../src/ai.js');

test('AI completes an obvious immediate mill in Phase 1', () => {
  let s = E.createInitialState();
  s = E.placeStone(s, 0); // B
  s = E.placeStone(s, 10); // W
  s = E.placeStone(s, 1); // B
  s = E.placeStone(s, 12); // W
  // Black can immediately place at 2 to complete [0,1,2] and capture!
  const action = AI.chooseAction(s, 'medium');
  assert.equal(action.type, 'place');
  assert.equal(action.node, 2);
  assert.equal(action.captures.length, 1);
});

test('AI takes an immediate winning capture in Phase 2', () => {
  const s = E.createInitialState();
  s.phase = E.PHASE_MOVEMENT;
  s.turn = E.BLACK;
  // Black at 0, 1, 3 -> moving 3 -> 2 forms mill [0,1,2] and drops White from 3 to 2 (instant win!)
  s.board[0] = { color: E.BLACK, marked: false };
  s.board[1] = { color: E.BLACK, marked: false };
  s.board[3] = { color: E.BLACK, marked: false };
  s.board[16] = { color: E.WHITE, marked: false };
  s.board[17] = { color: E.WHITE, marked: false };
  s.board[19] = { color: E.WHITE, marked: false };

  const action = AI.chooseAction(s, 'hard');
  assert.equal(action.type, 'move');
  assert.equal(action.from, 3);
  assert.equal(action.to, 2);
  assert.equal(action.captures.length, 1);
});

test('AI vs AI plays a complete game from start to finish without errors', () => {
  let s = E.createInitialState();
  let steps = 0;
  let reachedMovement = false;

  while (s.phase !== E.PHASE_GAMEOVER && steps < 250) {
    if (s.phase === E.PHASE_MOVEMENT) reachedMovement = true;
    const action = AI.chooseAction(s, 'easy');
    assert.ok(action, 'AI must return a valid action');
    if (action.type === 'place') {
      s = E.placeStone(s, action.node);
    } else if (action.type === 'move') {
      s = E.moveStone(s, action.from, action.to);
    } else if (action.type === 'capture') {
      s = E.captureStone(s, action.node);
    }
    steps++;
  }

  assert.equal(s.phase, E.PHASE_GAMEOVER, `Game should terminate cleanly (ended in ${steps} steps)`);
  assert.ok(['black', 'white', 'draw'].includes(s.winner));
  assert.ok(reachedMovement || s.winReason === 'phase1_no_captures_draw' || s.winReason === 'fewer_than_3');
});
