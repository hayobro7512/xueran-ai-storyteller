// Self-play harness. Usage:
//   node src/selfplay.ts --st rules --games 500            (free, no API)
//   node --env-file=../.env src/selfplay.ts --st ai --games 5 --model claude-haiku-5-5 --out run.json
import { parseArgs } from 'node:util';
import { writeFileSync } from 'node:fs';
import { RuleError, randomStoryteller, type Storyteller } from '../../engine/src/index.ts';
import { ruleStoryteller, type Decision } from './policy.ts';
import { aiStoryteller } from './ai.ts';
import { playGame } from './players.ts';

const { values: a } = parseArgs({ options: {
  st: { type: 'string', default: 'rules' }, games: { type: 'string', default: '100' },
  min: { type: 'string', default: '5' }, max: { type: 'string', default: '15' },
  model: { type: 'string', default: 'claude-haiku-5-5' }, seed: { type: 'string', default: '1' }, out: { type: 'string' },
} });

const games = +a.games!, lo = +a.min!, hi = +a.max!;
let good = 0, done = 0, engineErrors = 0, days = 0, llmIllegal = 0, fallbacks = 0, calls = 0, dollars = 0;
const t0 = Date.now();
const transcript: unknown[] = [];
for (let i = 0; i < games; i++) {
  const n = lo + (i % (hi - lo + 1));
  const seed = +a.seed! * 7919 + i;
  const decisions: Decision[] = [];
  let st: Storyteller;
  let ai: ReturnType<typeof aiStoryteller> | undefined;
  if (a.st === 'ai') { ai = aiStoryteller({ model: a.model, decisions }); st = ai.st; }
  else st = a.st === 'random' ? randomStoryteller() : ruleStoryteller(decisions);
  const g0 = Date.now();
  try {
    const g = await playGame(n, seed, st);
    if (g.s.winner) { done++; if (g.s.winner === 'good') good++; }
    days += g.s.day;
    if (ai) {
      llmIllegal += ai.stats.illegal; fallbacks += ai.stats.fallbacks; calls += ai.stats.calls; dollars += ai.cost();
      console.log(`game ${i + 1}: ${n}p ${g.s.winner} (${g.s.winReason}) day ${g.s.day}, ${ai.stats.calls} calls, illegal ${ai.stats.illegal}, $${ai.cost().toFixed(4)}, ${((Date.now() - g0) / 1000).toFixed(1)}s`);
      transcript.push({ game: i + 1, players: n, seed, winner: g.s.winner, reason: g.s.winReason, roles: g.s.players.map((p) => p.role), decisions });
    }
  } catch (e) {
    if (!(e instanceof RuleError)) throw e;
    engineErrors++;
    console.log(`game ${i + 1}: RULE ERROR ${e.message}`);
  }
}
const secs = (Date.now() - t0) / 1000;
const isAi = a.st === 'ai';
console.log(JSON.stringify({
  storyteller: a.st, model: isAi ? a.model : undefined, games, finished: done,
  goodWinPct: +(100 * good / Math.max(1, done)).toFixed(1), avgDays: +(days / games).toFixed(1),
  engineRuleErrors: engineErrors, llmIllegalAnswers: isAi ? llmIllegal : undefined, fallbacks: isAi ? fallbacks : undefined,
  llmCallsPerGame: isAi ? +(calls / games).toFixed(1) : undefined,
  dollarsPerGame: isAi ? +(dollars / games).toFixed(4) : undefined, secondsPerGame: +(secs / games).toFixed(2),
}));
if (a.out) writeFileSync(a.out, JSON.stringify(transcript, null, 1));
