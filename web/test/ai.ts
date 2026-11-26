// AI seats test: 5 bot phones + 2 stub-brain AI seats (no API calls) finish a game; AI nominate, vote and "talk" on the table.
process.env.SLOT_MS = '30'; process.env.VOTE_MS = '800'; process.env.AI_TALK_MS = '40'; process.env.IDLE_MS = '600'; process.env.AI_GAP_MS = '10'; process.env.PORT = '3918';
import assert from 'node:assert';
import { WebSocket } from 'ws';
const { server, setBrain } = await import('../server.ts');
let aiNoms = 0, aiNights = 0; const talks = new Map<string, number>(); // `day:seat` -> 公聊 lines
setBrain((_seats) => ({
  nominationsPerDay: 2, talkRounds: 1, onChat: null,
  choose: async (g: any, req: any) => { aiNights++; return g.shuffle(req.options.filter((o: number) => g.s.players[o].alive)).slice(0, req.count); },
  planEvil: async () => {}, summarize: async () => {}, defend: async () => {}, askVote: async () => true,
  talk: async function (this: any, g: any, s: number) { const k = `${g.s.day}:${s}`; talks.set(k, (talks.get(k) ?? 0) + 1); this.onChat(s, '我是好人', 'say'); },
  nominationCall: async (g: any) => ({ nominate: g.s.players.find((p: any) => !g.s.nominees.includes(p.seat) && p.alive)?.name, say: '可疑' }),
  nomineeOf: (g: any, r: any) => { aiNoms++; return g.s.players.findIndex((p: any) => p.name === r.nominate); },
  speak: function (this: any, g: any, s: number, t: string, k: string) { this.onChat(s, t, k); return true; },
} as any));
await new Promise<void>((r) => server.listen(3918, r));
const open = (p = '') => new Promise<WebSocket>((r) => { const w = new WebSocket('ws://localhost:3918' + p); w.on('open', () => r(w)); });
const table = await open('/ws-table');
let T: any, sawChat = false; table.on('message', (d) => { T = JSON.parse(String(d)); if (T.chat?.length) sawChat = true; }); // seen in the handler: the game can end mid-wait
const bots = await Promise.all(Array.from({ length: 5 }, async (_, i) => {
  const w = await open(); w.send(JSON.stringify({ t: 'join', name: 'bot' + i }));
  let cur: any, tapping = false;
  const tap = (st: string): unknown => setTimeout(() => { const go = cur.adv?.can && !cur.adv.mine; if (go && cur.stage !== st) return tap(cur.stage); tapping = false; if (go) w.send(JSON.stringify({ t: 'stage' })); }, st === 'talk' ? 300 : 30); // 公聊 lasts long enough for AI to chime in
  w.on('message', (d) => {
    const s = cur = JSON.parse(String(d)); if (s.t !== 'state') return;
    if (s.prompt) w.send(JSON.stringify({ t: 'choose', seats: s.prompt.options.filter((x: number) => s.players[x].alive).slice(0, s.prompt.count) }));
    if (s.phase === 'handout' && !s.ready) w.send(JSON.stringify({ t: 'ready' }));
    if (s.phase === 'day' && s.stage === 'talk' && Math.random() < 0.05) w.send(JSON.stringify({ t: 'talking' }));
    if (s.adv?.can && !tapping) { tapping = true; tap(s.stage); }
    if (s.vote?.canVote && s.vote.mine === null) w.send(JSON.stringify({ t: 'hand', up: Math.random() < 0.7 }));
  });
  return w;
}));
table.send(JSON.stringify({ t: 'addAi' })); table.send(JSON.stringify({ t: 'addAi' }));
await new Promise((r) => setTimeout(r, 300));
assert.equal(T.roster.length, 7); assert.equal(T.ai.filter(Boolean).length, 2);
table.send(JSON.stringify({ t: 'start' }));
const t0 = Date.now();
while (T.phase !== 'over' && Date.now() - t0 < 60000) {
  if (T.phase === 'day' && T.stage === 'nominate' && !T.vote) { await new Promise((r) => setTimeout(r, 1500)); if (T.phase === 'day' && !T.vote) table.send(JSON.stringify({ t: 'endDay' })); }
  await new Promise((r) => setTimeout(r, 200));
}
if (T.phase !== 'over') console.log(T.phase, T.day, T.slot, T.vote, T.pubLog.slice(-4), T.alive);
assert.equal(T.phase, 'over', 'game finished');
assert.ok(sawChat, 'AI lines reached the table'); assert.ok(talks.size > 0, 'AI talked in 公聊'); assert.ok(Math.max(...talks.values()) <= 2, 'at most 2 公聊 lines per AI seat per day'); assert.ok(aiNoms > 0, 'AI nominated');
console.log('ok: AI game over;', 'nominations', aiNoms, 'night picks', aiNights);
bots.forEach((w) => w.close()); table.close(); server.close(); process.exit(0);
