// Smoke test: 7 bot "phones" + a table client play one full game over real WebSockets.
process.env.SLOT_MS = '30'; process.env.VOTE_MS = '800'; process.env.IDLE_MS = '600'; process.env.NUDGE_MS = '40,90'; process.env.AI_GAP_MS = '10'; process.env.PORT = '3917';
import assert from 'node:assert';
import { WebSocket } from 'ws';
const { server, heardLog } = await import('../server.ts');
await new Promise<void>((r) => server.listen(3917, r));
const url = 'ws://localhost:3917';
const open = (p = '') => new Promise<WebSocket>((r) => { const w = new WebSocket(url + p); w.on('open', () => r(w)); });
const table = await open('/ws-table');
let T: any, said: number | null = null; const seen = new Set<string>(), claimed = new Set<number>(); // seen in the handler: states pass quickly
table.on('message', (d) => {
  T = JSON.parse(String(d)); if (T.adv) seen.add(T.stage);
  if (T.talker && T.talker.seat !== said) { said = T.talker.seat; claimed.add(said!); table.send(JSON.stringify({ t: 'heard', text: '我是好人' })); } // table mic hears whoever tapped 我在说话
});
let toasts = 0, infos = 0, nights = 0, idles = 0;
const bots = await Promise.all(Array.from({ length: 7 }, async (_, i) => {
  const w = await open(); w.send(JSON.stringify({ t: 'join', name: 'bot' + i }));
  let cur: any, picking = false, tapping = false, was = '';
  w.on('message', (d) => {
    const s = cur = JSON.parse(String(d)); if (s.t !== 'state') return;
    if (s.toast) toasts++;
    if (s.idle && s.awake) idles++; // spent 女裁缝 still woken
    if (s.prompt?.nudge) seen.add('nudge'); // phone re-buzzed with 请尽快选择 (the table stays silent: naming the role would leak it)
    infos = Math.max(infos, s.infos?.length ?? 0);
    // bots pick randomly: always taking the first option made Monk and Imp cancel each other forever (day 26+, never ends)
    // confirm after a short think (sometimes past the first NUDGE_MS reminder); the night waits for it
    if (s.prompt && !picking) { picking = true; setTimeout(() => { picking = false; const s = cur; if (!s.prompt) return; const o = s.prompt.options.filter((x: number) => s.players[x].alive); const r = s.prompt.roles ?? []; w.send(JSON.stringify({ t: 'choose', seats: o.sort(() => Math.random() - 0.5).slice(0, s.prompt.count), roles: r.length ? [r[Math.floor(Math.random() * r.length)].id] : [] })); }, seen.has("nudge") ? Math.random() * 150 : 120); }
    if (s.phase === 'day' && s.stage === 'talk' && was !== 'talk' && Math.random() < 0.5) w.send(JSON.stringify({ t: 'talking' })); // 我在说话, sometimes
    was = s.stage;
    if (s.adv?.can && !tapping) { tapping = true; setTimeout(() => { tapping = false; if (cur.adv?.can && (!cur.adv.mine || Math.random() < 0.2)) w.send(JSON.stringify({ t: 'stage' })); }, 30); } // 进入公聊/提名, sometimes take it back
    if (s.phase === 'handout' && !s.ready) w.send(JSON.stringify({ t: 'ready' }));
    if (s.vote?.canVote && s.vote.mine === null) w.send(JSON.stringify({ t: 'hand', up: Math.random() < 0.6 }));
    if (s.canNominate && Math.random() < 0.3) w.send(JSON.stringify({ t: 'nominate', of: s.players.filter((p: any) => !s.nominees.includes(p.seat))[0]?.seat }));
  });
  return w;
}));
await new Promise((r) => setTimeout(r, 200));
assert.equal(T.roster.length, 7);
table.send(JSON.stringify({ t: 'start' }));
const t0 = Date.now();
while (T.phase !== 'over' && Date.now() - t0 < 60000) {
  if (T.phase === 'day' && T.vote && !seen.has('endInVote')) { // 结束白天 during a vote: night follows once the vote closes
    const d = T.day; seen.add('endInVote'); table.send(JSON.stringify({ t: 'endDay' }));
    const t1 = Date.now(); while (T.phase === 'day' && T.day === d && Date.now() - t1 < 8000) await new Promise((r) => setTimeout(r, 100));
    assert.ok(T.phase !== 'day' || T.day !== d, 'endDay during a vote ended the day'); continue;
  }
  if (T.phase === 'day' && T.stage === 'nominate' && !T.vote) { await new Promise((r) => setTimeout(r, 1500)); if (T.phase === 'day' && !T.vote) { nights++; table.send(JSON.stringify({ t: 'endDay' })); } }
  await new Promise((r) => setTimeout(r, 200));
}
if (T.phase !== 'over') console.log('STUCK', JSON.stringify({ph:T.phase,day:T.day,slot:T.slot,vote:T.vote,alive:T.alive.filter((p:any)=>p.alive).length,last:T.pubLog.slice(-3)}));
assert.equal(T.phase, 'over', 'game finished');
assert.ok(infos > 0, 'phones got private info');
for (const k of ['private', 'talk', 'nudge']) assert.ok(seen.has(k), 'saw ' + k);
assert.ok(heardLog().some((h: any) => claimed.has(h.seat)), 'a heard line was credited to the 我在说话 claimer');
const spoken = T.voice.map((v: any) => v.text).join('|');
assert.ok(!/轮流发言|号发言/.test(spoken) && /游戏结束.*公布所有人的身份/.test(spoken), 'voice announces winner and roles: ' + spoken.slice(-200));
console.log(`ok (${process.env.SCRIPT ?? 'tb'}): game over after`, nights, 'days;', T.pubLog.at(-1)?.slice(0, 40), `toasts=${toasts} idle-wakes=${idles}`);
bots.forEach((w) => w.close()); table.close(); server.close(); process.exit(0);
