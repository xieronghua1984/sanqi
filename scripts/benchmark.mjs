#!/usr/bin/env node
/**
 * Sanqi (三棋) AI Self-Play Benchmark
 *
 * Usage:
 *   node scripts/benchmark.mjs --games 40 --difficulty medium
 *   node scripts/benchmark.mjs --games 20 --black-diff hard --white-diff hard
 */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const E = require('../src/engine.js');
const AI = require('../src/ai.js');

function parseArgs(argv) {
  const opts = {
    games: 30,
    blackDiff: 'medium',
    whiteDiff: 'medium',
    protectMills: false,
    allowFlying: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === '--games' || arg === '-n') && argv[i + 1]) {
      opts.games = Math.max(1, parseInt(argv[++i], 10) || 30);
    } else if ((arg === '--difficulty' || arg === '-d') && argv[i + 1]) {
      const d = argv[++i];
      opts.blackDiff = d;
      opts.whiteDiff = d;
    } else if (arg === '--black-diff' && argv[i + 1]) {
      opts.blackDiff = argv[++i];
    } else if (arg === '--white-diff' && argv[i + 1]) {
      opts.whiteDiff = argv[++i];
    } else if (arg === '--protect-mills') {
      opts.protectMills = true;
    } else if (arg === '--allow-flying') {
      opts.allowFlying = true;
    }
  }
  return opts;
}

function playSingleGame(blackDiff, whiteDiff, rules) {
  let state = E.createInitialState(rules);
  let phase2Snapshot = null;
  let openingKey = [];
  let guard = 0;

  while (state.phase !== E.PHASE_GAMEOVER && guard < 300) {
    const diff = state.turn === E.BLACK ? blackDiff : whiteDiff;
    const action = AI.chooseAction(state, diff);
    if (!action) break;

    if (action.type === 'place') {
      if (openingKey.length < 4) openingKey.push(action.node);
      state = E.placeStone(state, action.node);
      if (action.captures && action.captures.length > 0) {
        for (const cap of action.captures) {
          if (state.pendingCaptures > 0 && state.phase !== E.PHASE_GAMEOVER) {
            state = E.captureStone(state, cap);
          }
        }
      }
    } else if (action.type === 'move') {
      state = E.moveStone(state, action.from, action.to);
      if (action.captures && action.captures.length > 0) {
        for (const cap of action.captures) {
          if (state.pendingCaptures > 0 && state.phase !== E.PHASE_GAMEOVER) {
            state = E.captureStone(state, cap);
          }
        }
      }
    } else if (action.type === 'capture') {
      state = E.captureStone(state, action.node);
    }

    // Drain any remaining pending captures if AI planned fewer than formed
    while (state.pendingCaptures > 0 && state.phase !== E.PHASE_GAMEOVER) {
      const cap = AI.chooseCapture(state, diff);
      if (cap === null) break;
      state = E.captureStone(state, cap);
    }

    if (!phase2Snapshot && state.phaseTransitionInfo) {
      phase2Snapshot = {
        cleared: state.phaseTransitionInfo.clearedNodes.length,
        blackLeft: state.phaseTransitionInfo.blackLeft,
        whiteLeft: state.phaseTransitionInfo.whiteLeft,
      };
    }

    guard++;
  }

  return {
    winner: state.winner || 'draw',
    winReason: state.winReason || 'unknown',
    moveNumber: state.moveNumber,
    phase2Snapshot,
    openingKey: openingKey.join('-'),
    blackEndLive: E.countLiveStones(state.board, E.BLACK),
    whiteEndLive: E.countLiveStones(state.board, E.WHITE),
  };
}

function pct(count, total) {
  if (!total) return '0.0%';
  return `${((count / total) * 100).toFixed(1)}%`;
}

// 95% Wilson score confidence interval for binomial proportion k / n
function wilsonCI95(k, n) {
  if (!n) return '[0.0%, 0.0%]';
  const z = 1.959963984540054;
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  const lo = Math.max(0, center - half) * 100;
  const hi = Math.min(1, center + half) * 100;
  return `[${lo.toFixed(1)}%, ${hi.toFixed(1)}%]`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const startMs = Date.now();

  const summary = {
    blackWins: 0,
    whiteWins: 0,
    draws: 0,
    reasons: {},
    totalMoves: 0,
    minMoves: Infinity,
    maxMoves: 0,
    p2Games: 0,
    sumCleared: 0,
    sumBlackP2: 0,
    sumWhiteP2: 0,
    openings: new Set(),
    byP2Lead: {
      blackAhead: { total: 0, blackWins: 0, whiteWins: 0, draws: 0 },
      tied: { total: 0, blackWins: 0, whiteWins: 0, draws: 0 },
      whiteAhead: { total: 0, blackWins: 0, whiteWins: 0, draws: 0 },
    },
  };

  const rules = {
    protectMills: opts.protectMills,
    allowFlying: opts.allowFlying,
  };
  const ruleLabel = `${rules.protectMills ? '保护成三' : '任意吃子'} + ${rules.allowFlying ? '剩3子飞子' : '无飞子'}`;

  for (let i = 0; i < opts.games; i++) {
    const res = playSingleGame(opts.blackDiff, opts.whiteDiff, rules);
    if (res.winner === E.BLACK) summary.blackWins++;
    else if (res.winner === E.WHITE) summary.whiteWins++;
    else summary.draws++;

    summary.reasons[res.winReason] = (summary.reasons[res.winReason] || 0) + 1;
    summary.totalMoves += res.moveNumber;
    if (res.moveNumber < summary.minMoves) summary.minMoves = res.moveNumber;
    if (res.moveNumber > summary.maxMoves) summary.maxMoves = res.moveNumber;
    summary.openings.add(res.openingKey);

    if (res.phase2Snapshot) {
      summary.p2Games++;
      summary.sumCleared += res.phase2Snapshot.cleared;
      summary.sumBlackP2 += res.phase2Snapshot.blackLeft;
      summary.sumWhiteP2 += res.phase2Snapshot.whiteLeft;

      const diff = res.phase2Snapshot.blackLeft - res.phase2Snapshot.whiteLeft;
      const bucket =
        diff > 0
          ? summary.byP2Lead.blackAhead
          : diff < 0
            ? summary.byP2Lead.whiteAhead
            : summary.byP2Lead.tied;
      bucket.total++;
      if (res.winner === E.BLACK) bucket.blackWins++;
      else if (res.winner === E.WHITE) bucket.whiteWins++;
      else bucket.draws++;
    }
  }

  const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(2);
  const n = opts.games;

  console.log(`\n=== 三棋对照实验 (${n} 局 | 规则: ${ruleLabel} | 黑: ${opts.blackDiff} vs 白: ${opts.whiteDiff} | 用时 ${elapsedSec}s) ===`);
  console.log(`黑方胜 (先手摆棋):       ${String(summary.blackWins).padStart(4)} 局 (${pct(summary.blackWins, n).padStart(5)})  95% CI: ${wilsonCI95(summary.blackWins, n)}`);
  console.log(`白方胜 (后手/走棋先手):  ${String(summary.whiteWins).padStart(4)} 局 (${pct(summary.whiteWins, n).padStart(5)})  95% CI: ${wilsonCI95(summary.whiteWins, n)}`);
  console.log(`和棋:                    ${String(summary.draws).padStart(4)} 局 (${pct(summary.draws, n).padStart(5)})  95% CI: ${wilsonCI95(summary.draws, n)}`);
  console.log(`平均步数: ${(summary.totalMoves / n).toFixed(1)} 步 (最短 ${summary.minMoves} / 最长 ${summary.maxMoves}) | 不同开局数: ${summary.openings.size}`);

  console.log('\n--- 终局原因 ---');
  const reasonLabels = {
    fewer_than_3: '一方剩余棋子不足 3 颗',
    no_moves: '一方无路可走（憋死）',
    phase1_no_captures_draw: '第一阶段摆满无吃子判和',
    no_capture_limit_draw: '连续 30 回合无吃子判和',
  };
  for (const [k, v] of Object.entries(summary.reasons)) {
    console.log(`  ${reasonLabels[k] || k}: ${v} 局 (${pct(v, n)})`);
  }

  if (summary.p2Games > 0) {
    console.log('\n--- 摆棋清盘后（进入第二阶段）子力统计 ---');
    console.log(`  进入第二阶段局数: ${summary.p2Games} / ${n}`);
    console.log(`  平均清盘死子数:   ${(summary.sumCleared / summary.p2Games).toFixed(2)} 颗`);
    console.log(`  清盘后平均活子:   黑 ${(summary.sumBlackP2 / summary.p2Games).toFixed(2)} 颗 vs 白 ${(summary.sumWhiteP2 / summary.p2Games).toFixed(2)} 颗`);

    console.log('\n--- 清盘时子力优劣 vs 最终胜率 ---');
    const rows = [
      ['黑方活子领先进入第二阶段', summary.byP2Lead.blackAhead],
      ['双方活子持平进入第二阶段', summary.byP2Lead.tied],
      ['白方活子领先进入第二阶段', summary.byP2Lead.whiteAhead],
    ];
    for (const [label, b] of rows) {
      if (b.total === 0) continue;
      console.log(
        `  ${label} (${b.total} 局): 黑胜 ${pct(b.blackWins, b.total)} ${wilsonCI95(b.blackWins, b.total)} | 白胜 ${pct(b.whiteWins, b.total)} ${wilsonCI95(b.whiteWins, b.total)} | 和 ${pct(b.draws, b.total)}`
      );
    }
  }
  console.log('');
}

main();
