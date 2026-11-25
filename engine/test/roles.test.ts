import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RuleError, validateRoles } from '../src/game.ts';
import { make, quietDay } from './helpers.ts';

const T5 = ['washerwoman', 'librarian', 'investigator', 'chef', 'empath'];

test('setup: distribution enforced, Baron adds 2 outsiders', () => {
  validateRoles([...T5, 'poisoner', 'imp']);
  assert.throws(() => validateRoles([...T5.slice(0, 4), 'saint', 'poisoner', 'imp']), RuleError);
  validateRoles(['washerwoman', 'librarian', 'investigator', 'saint', 'recluse', 'baron', 'imp']);
  assert.throws(() => validateRoles([...T5, 'baron', 'imp']), RuleError);
  assert.throws(() => validateRoles(['imp', 'imp', 'chef', 'empath', 'monk']), RuleError);
});

test('setup: Drunk sees a not-in-play townsfolk; bluffs are 3 not-in-play good roles', async () => {
  const { g } = await make(['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'drunk', 'poisoner', 'imp']);
  const drunk = g.s.players[5];
  assert.equal(drunk.role, 'drunk');
  assert.ok(!['washerwoman', 'librarian', 'investigator', 'chef', 'empath'].includes(drunk.shownRole));
  assert.equal(g.s.bluffs.length, 3);
  for (const b of g.s.bluffs) assert.ok(!g.s.players.some((p) => p.role === b) && b !== drunk.shownRole);
});

test('first night: minions and demon learn each other (7+)', async () => {
  const { g } = await make([...T5, 'poisoner', 'imp']);
  await g.night();
  const m = g.view(5).find((e) => e.type === 'evilInfo')!;
  assert.equal(m.demon, 6);
  const d = g.view(6).find((e) => e.type === 'evilInfo')!;
  assert.deepEqual(d.minions, [5]);
  assert.equal((d.bluffs as string[]).length, 3);
  const small = await make(['chef', 'empath', 'monk', 'poisoner', 'imp']);
  await small.g.night();
  assert.ok(!small.g.s.log.some((e) => e.type === 'evilInfo'));
});

test('night order follows the official sheet', async () => {
  const { g } = await make([...T5, 'poisoner', 'imp']);
  await g.night();
  const order = g.s.log.filter((e) => e.type === 'info' || e.type === 'choice').map((e) => (e.role ?? e.kind) as string);
  assert.deepEqual(order, ['poisoner', 'washerwoman', 'librarian', 'investigator', 'chef', 'empath']);
});

test('Washerwoman: truthful options name a real townsfolk; lying to a healthy player is a rule error', async () => {
  const { g, asked } = await make([...T5, 'poisoner', 'imp']);
  await g.night();
  const ww = asked.find((r) => r.role === 'washerwoman')!;
  assert.equal(ww.impaired, false);
  for (const o of ww.truthful as { players: number[]; role: string }[]) {
    assert.ok(o.players.some((s) => g.s.players[s].role === o.role));
    assert.ok(!o.players.includes(0));
  }
  const bad = await make([...T5, 'poisoner', 'imp'], { st: { info: (_g, r) => (r.role === 'washerwoman' ? { players: [5, 6], role: 'chef' } : r.truthful[0]) } });
  await assert.rejects(bad.g.night(), RuleError);
});

test('Librarian: zero when no outsiders; Drunk shows as Drunk', async () => {
  const { asked, g } = await make([...T5, 'poisoner', 'imp']);
  await g.night();
  assert.deepEqual(asked.find((r) => r.role === 'librarian')!.truthful, [{ players: [], role: null }]);
  const d = await make(['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'drunk', 'poisoner', 'imp']);
  await d.g.night();
  const lib = d.asked.find((r) => r.role === 'librarian' && r.seat === 1)!;
  assert.ok(lib.truthful.every((o) => 'players' in o && o.role === 'drunk'));
});

test('Investigator: Recluse can register as a Minion', async () => {
  const { g, asked } = await make(['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'recluse', 'poisoner', 'imp']);
  await g.night();
  const inv = asked.find((r) => r.role === 'investigator')!;
  assert.ok(inv.truthful.some((o) => 'players' in o && o.players.includes(5) && o.role === 'baron'));
  assert.ok(inv.truthful.some((o) => 'players' in o && o.role === 'poisoner'));
});

test('Chef: counts adjacent evil pairs (with Recluse branching)', async () => {
  const { g, asked } = await make(['chef', 'empath', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp']);
  await g.night();
  assert.deepEqual(asked.find((r) => r.role === 'chef')!.truthful, [{ count: 1 }]);
  const r = await make(['chef', 'empath', 'washerwoman', 'librarian', 'investigator', 'recluse', 'poisoner', 'imp']);
  await r.g.night();
  assert.deepEqual(r.asked.find((x) => x.role === 'chef')!.truthful, [{ count: 1 }, { count: 2 }]);
});

test('Empath: counts alive neighbours, skipping the dead', async () => {
  // seat 0 empath, neighbours 6 (imp) and 1
  const { g, asked } = await make(['empath', 'chef', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], { picks: { poisoner: [[3], [3]], imp: [[1]] } });
  await g.night();
  assert.deepEqual(asked.find((r) => r.role === 'empath')!.truthful, [{ count: 1 }]);
  await quietDay(g);
  await g.night(); // imp kills seat 1; empath now neighbours 6 and 2
  assert.deepEqual(asked.filter((r) => r.role === 'empath')[1].truthful, [{ count: 1 }]);
});

test('Fortune Teller: red herring and demon read yes', async () => {
  const roles = ['fortuneteller', 'chef', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  const { g, asked } = await make(roles, { st: { redHerring: () => 1 }, picks: { fortuneteller: [[1, 2]] } });
  await g.night();
  assert.deepEqual(asked.find((r) => r.role === 'fortuneteller')!.truthful, [{ yes: true }]);
  const b = await make(roles, { st: { redHerring: () => 1 }, picks: { fortuneteller: [[2, 3]] } });
  await b.g.night();
  assert.deepEqual(b.asked.find((r) => r.role === 'fortuneteller')!.truthful, [{ yes: false }]);
  const c = await make(roles, { st: { redHerring: () => 1 }, picks: { fortuneteller: [[2, 6]] } });
  await c.g.night();
  assert.deepEqual(c.asked.find((r) => r.role === 'fortuneteller')!.truthful, [{ yes: true }]);
});

test('Undertaker: learns executed character; nothing if no execution', async () => {
  const { g, asked } = await make(['undertaker', 'chef', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], { picks: { imp: [[0]] , poisoner: [[2], [2], [2]] } });
  await g.night();
  await g.nominate(1, 3);
  g.vote([0, 1, 2, 3]);
  await g.endDay();
  assert.equal(g.s.players[3].alive, false);
  g.agents.choose = (_g, req) => (req.kind === 'imp' ? [2] : req.options.slice(0, req.count));
  await g.night();
  assert.deepEqual(asked.find((r) => r.role === 'undertaker')!.truthful, [{ role: 'librarian' }]);
  await quietDay(g);
  await g.night();
  assert.equal(asked.filter((r) => r.role === 'undertaker').length, 1);
});

test('Monk protects; Soldier is safe; poisoned Soldier dies', async () => {
  const roles = ['monk', 'soldier', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  const a = await make(roles, { picks: { poisoner: [[2], [3]], monk: [[2]], imp: [[2]] } });
  await a.g.night(); await quietDay(a.g); await a.g.night();
  assert.equal(a.g.s.players[2].alive, true);
  const b = await make(roles, { picks: { poisoner: [[2], [0]], imp: [[1]] } });
  await b.g.night(); await quietDay(b.g); await b.g.night();
  assert.equal(b.g.s.players[1].alive, true);
  const c = await make(roles, { picks: { poisoner: [[2], [1]], monk: [[2]], imp: [[1]] } });
  await c.g.night(); await quietDay(c.g); await c.g.night();
  assert.equal(c.g.s.players[1].alive, false);
});

test('Ravenkeeper: wakes when killed at night and learns a character', async () => {
  const { g, asked } = await make(['ravenkeeper', 'chef', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], { picks: { poisoner: [[2], [2]], imp: [[0]], ravenkeeper: [[6]] } });
  await g.night(); await quietDay(g); await g.night();
  assert.deepEqual(asked.find((r) => r.role === 'ravenkeeper')!.truthful, [{ role: 'imp' }]);
  assert.deepEqual(g.s.log.find((e) => e.type === 'dawn' && e.day === 2)!.deaths, [0]);
});

test('Virgin: townsfolk nominator executed at once; outsider is not; Spy asks the storyteller', async () => {
  const a = await make(['virgin', 'chef', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], { picks: { poisoner: [[3]] } });
  await a.g.night();
  await a.g.nominate(1, 0);
  assert.equal(a.g.s.players[1].alive, false);
  assert.equal(a.g.s.dayOver, true);
  await assert.rejects(a.g.nominate(2, 3), RuleError);
  const b = await make(['virgin', 'chef', 'washerwoman', 'saint', 'empath', 'investigator', 'poisoner', 'imp'], { picks: { poisoner: [[2]] } });
  await b.g.night();
  await b.g.nominate(3, 0);
  assert.equal(b.g.s.players[3].alive, true);
  assert.ok(b.g.s.open);
  let asked = 0;
  const c = await make(['virgin', 'chef', 'washerwoman', 'librarian', 'investigator', 'spy', 'imp'], { st: { registers: () => (asked++, true) } });
  await c.g.night();
  await c.g.nominate(5, 0);
  assert.equal(asked, 1);
  assert.equal(c.g.s.players[5].alive, false);
});

test('Slayer: kills the Imp once; Recluse asks storyteller; Drunk slayer does nothing', async () => {
  const a = await make(['slayer', 'chef', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], { picks: { poisoner: [[2]] } });
  await a.g.night();
  await a.g.slay(0, 6);
  assert.equal(a.g.s.winner, 'good');
  const b = await make(['slayer', 'chef', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], { picks: { poisoner: [[2]] } });
  await b.g.night();
  await b.g.slay(0, 5);
  await b.g.slay(0, 6);
  assert.equal(b.g.s.players[6].alive, true);
  const c = await make(['slayer', 'chef', 'washerwoman', 'librarian', 'investigator', 'recluse', 'poisoner', 'imp'], { st: { registers: () => true }, picks: { poisoner: [[2]] } });
  await c.g.night();
  await c.g.slay(0, 5);
  assert.equal(c.g.s.players[5].alive, false);
  const d = await make(['chef', 'washerwoman', 'librarian', 'investigator', 'empath', 'drunk', 'poisoner', 'imp'], { st: { drunkRole: () => 'slayer' }, picks: { poisoner: [[2]] } });
  await d.g.night();
  await d.g.slay(5, 7);
  assert.equal(d.g.s.players[7].alive, true);
});

test('Mayor: 3 alive and no execution wins; demon kill can bounce', async () => {
  const { g } = await make(['mayor', 'chef', 'washerwoman', 'poisoner', 'imp'], { picks: { poisoner: [[2], [2]], imp: [[1]] } });
  await g.night(); await quietDay(g); await g.night();
  assert.equal(g.alive.length, 4);
  await quietDay(g);
  g.agents.choose = (_g, req) => (req.kind === 'imp' ? [2] : [1]);
  await g.night();
  assert.equal(g.alive.length, 3);
  await g.endDay();
  assert.equal(g.s.winner, 'good');
  const b = await make(['mayor', 'chef', 'washerwoman', 'poisoner', 'imp'], { st: { mayorBounce: () => 1 }, picks: { poisoner: [[2], [2]], imp: [[0]] } });
  await b.g.night(); await quietDay(b.g); await b.g.night();
  assert.equal(b.g.s.players[0].alive, true);
  assert.equal(b.g.s.players[1].alive, false);
});

test('Butler: may only vote with master; poisoned Butler votes freely', async () => {
  const roles = ['butler', 'chef', 'washerwoman', 'librarian', 'investigator', 'empath', 'poisoner', 'imp'];
  const a = await make(roles, { picks: { poisoner: [[2]], butler: [[3]] } });
  await a.g.night();
  await a.g.nominate(1, 2);
  assert.throws(() => a.g.vote([0, 1]), RuleError);
  a.g.vote([0, 3]);
  const b = await make(roles, { picks: { poisoner: [[0]], butler: [[3]] } });
  await b.g.night();
  await b.g.nominate(1, 2);
  b.g.vote([0, 1]);
});

test('Saint: executed healthy Saint loses for good', async () => {
  const { g } = await make(['saint', 'chef', 'washerwoman', 'librarian', 'investigator', 'empath', 'poisoner', 'imp'], { picks: { poisoner: [[2]] } });
  await g.night();
  await g.nominate(1, 0);
  g.vote([1, 2, 3, 4]);
  await g.endDay();
  assert.equal(g.s.winner, 'evil');
});

test('Poisoner: poisoned info player may be lied to; poison ends at next dusk', async () => {
  const lie = { count: 2 };
  const { g, infoFor } = await make(['empath', 'chef', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], {
    st: { info: (_g, r) => (r.impaired ? lie : r.truthful[0]) },
    picks: { poisoner: [[0], [3]], imp: [[3]] },
  });
  await g.night();
  assert.deepEqual(infoFor(0)[0], lie);
  assert.ok(g.s.log.some((e) => e.type === 'impairedInfo'));
  await quietDay(g); await g.night();
  assert.deepEqual(infoFor(0)[1], { count: 1 });
});

test('Spy: sees the grimoire each night', async () => {
  const { g } = await make([...T5, 'spy', 'imp']);
  await g.night();
  const grim = g.view(5).find((e) => e.type === 'grimoire')!;
  assert.equal((grim.players as { role: string }[])[6].role, 'imp');
  assert.ok(!g.view(0).some((e) => e.type === 'grimoire'));
});

test('Scarlet Woman: becomes Imp if 5+ alive when demon dies; not with 4', async () => {
  const roles = ['chef', 'washerwoman', 'librarian', 'investigator', 'empath', 'scarletwoman', 'imp'];
  const a = await make(roles);
  await a.g.night();
  await a.g.nominate(0, 6);
  a.g.vote([0, 1, 2, 3]);
  await a.g.endDay();
  assert.equal(a.g.s.winner, null);
  assert.equal(a.g.s.players[5].role, 'imp');
  const b = await make(['chef', 'washerwoman', 'scarletwoman', 'imp', 'librarian'], { picks: { imp: [[0]] } });
  await b.g.night(); await quietDay(b.g); await b.g.night(); // chef dies, 4 alive
  await b.g.nominate(1, 3);
  b.g.vote([1, 2, 4]);
  await b.g.endDay();
  assert.equal(b.g.s.winner, 'good');
});

test('Imp: self-kill passes Imp to a minion; no minion left means good wins', async () => {
  const { g } = await make(['chef', 'washerwoman', 'librarian', 'investigator', 'empath', 'poisoner', 'imp'], { picks: { poisoner: [[1], [1]], imp: [[6]] } });
  await g.night(); await quietDay(g); await g.night();
  assert.equal(g.s.players[5].role, 'imp');
  assert.equal(g.s.winner, null);
  assert.ok(g.view(5).some((e) => e.type === 'becomes'));
  const b = await make(['chef', 'washerwoman', 'empath', 'poisoner', 'imp'], { picks: { imp: [[4]] } });
  await b.g.night();
  await b.g.nominate(0, 3);
  b.g.vote([0, 1, 2]);
  await b.g.endDay();
  await b.g.night();
  assert.equal(b.g.s.winner, 'good');
});

test('Win: evil wins at 2 alive; votes need majority and no tie', async () => {
  const { g } = await make(['chef', 'washerwoman', 'empath', 'poisoner', 'imp'], { picks: { poisoner: [[1], [1], [1]], imp: [[0], [1]] } });
  await g.night();
  await g.nominate(0, 1);
  g.vote([0, 1]); // 2 of 5: below majority
  await g.nominate(2, 3);
  g.vote([0, 2, 4]);
  await g.nominate(1, 2);
  g.vote([0, 1, 3]); // tie at 3
  await g.endDay();
  assert.equal(g.alive.length, 5);
  await g.night(); // chef dies -> 4
  await g.nominate(1, 2);
  g.vote([1, 3, 4]);
  await g.endDay(); // empath executed -> 3
  await g.night(); // washerwoman dies -> 2
  assert.equal(g.s.winner, 'evil');
});

test('Ghost vote: dead players vote once', async () => {
  const { g } = await make(['chef', 'washerwoman', 'empath', 'librarian', 'investigator', 'poisoner', 'imp'], { picks: { poisoner: [[1], [1]], imp: [[0]] } });
  await g.night(); await quietDay(g); await g.night();
  await g.nominate(1, 2);
  g.vote([0, 1]);
  await g.nominate(2, 3);
  assert.throws(() => g.vote([0]), RuleError);
});

test('Day rules: one nomination each way per day, dead cannot nominate', async () => {
  const { g } = await make([...T5, 'poisoner', 'imp']);
  await g.night();
  await g.nominate(0, 1);
  g.vote([]);
  await assert.rejects(g.nominate(0, 2), RuleError);
  await assert.rejects(g.nominate(2, 1), RuleError);
  await assert.rejects(g.night(), RuleError);
});
