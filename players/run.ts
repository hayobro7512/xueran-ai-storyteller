// Headless self-play: all seats AI, random-legal storyteller.
// node --env-file=../.env run.ts MODEL SEED [PLAYERS=7] [MAXDAYS=5] [en|zh]
import { mkdirSync, writeFileSync } from 'node:fs';
import { Game } from '../engine/src/game.ts';
import { randomStoryteller } from '../engine/src/random.ts';
import { AIPlayers } from './ai.ts';
import { Llm } from './llm.ts';

const [model = 'claude-haiku-4-5', seedS = '1', nS = '7', maxS = '5', lang = 'en'] = process.argv.slice(2);
const n = +nS, seed = +seedS, maxDays = +maxS;
const names = (lang === 'zh' ? ['阿一', '小二', '三毛', '老四', '五哥', '六子', '七七', '八戒', '九妹', '十叔', '阿十一', '十二', '十三', '十四', '十五'] : ['Alex', 'Blair', 'Casey', 'Drew', 'Ellis', 'Frankie', 'Gray', 'Harper', 'Indigo', 'Jules', 'Kit', 'Logan', 'Max', 'Nell', 'Owen']).slice(0, n);
const llm = new Llm(model);
const ai = new AIPlayers(names.map((_, i) => i), llm, lang as 'en' | 'zh');
const g = await Game.create({ names, seed }, randomStoryteller(), ai);
ai.transcript.push(`Setup: ${g.s.players.map((p) => `${p.name}=${p.role}${p.role !== p.shownRole ? `(thinks ${p.shownRole})` : ''}`).join(', ')}`);
const t0 = Date.now();
await g.night();
await ai.planEvil(g);
while (!g.s.winner && g.s.day <= maxDays) {
  await ai.day(g);
  if (!g.s.winner) await g.night();
}
const out = `runs/${model}-s${seed}-n${n}`;
mkdirSync('runs', { recursive: true });
writeFileSync(`${out}.md`, ai.transcript.join('\n'));
const res = { model, seed, n, winner: g.s.winner, reason: g.s.winReason, days: g.s.day, calls: llm.calls, cost: +llm.cost.toFixed(3), tokens: llm.tokens, minutes: +((Date.now() - t0) / 60000).toFixed(1) };
writeFileSync(`${out}.json`, JSON.stringify(res));
console.log(JSON.stringify(res));
