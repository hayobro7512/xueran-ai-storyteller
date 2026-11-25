// 江城·决 roles: one test per rule the engine enforces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RuleError, validateRoles, type Game, type Info } from '../src/game.ts';
import { loadScript } from '../src/roles.ts';
import { playRandom } from '../src/random.ts';
import { make, type Setup } from './helpers.ts';

const JCJ = loadScript(JSON.parse(readFileSync(new URL('../../scripts/jiangcheng-jue.json', import.meta.url), 'utf8')));
const jcj = (roles: string[], o: Setup = {}) => make(roles, { ...o, script: JCJ });
const TF = ['chef', 'empath', 'oracle', 'dreamer', 'seamstress'];

/** Execute `seat` today with enough votes, then end the day. */
async function execute(g: Game, seat: number, by = g.alive.find((p) => p.seat !== seat)!.seat) {
  await g.nominate(by, seat);
  g.vote(g.alive.map((p) => p.seat));
  await g.endDay();
}

test('江城·决 loads with the official night order', () => {
  assert.equal(JCJ.roles.length, 25);
  assert.deepEqual(JCJ.firstNight, ['minioninfo', 'demoninfo', 'widow', 'godfather', 'cerenovus', 'pixie', 'investigator', 'chef', 'empath', 'fortuneteller', 'grandmother', 'dreamer', 'seamstress']);
  assert.ok(JCJ.otherNight.includes('moonchild') && JCJ.otherNight.includes('vortox'));
});

test('setup: Godfather -1/+1 outsider, Vigormortis -1', () => {
  validateRoles([...TF, 'godfather', 'imp'], JCJ); // 7p: 0 outsiders, -1 clamps to 0
  validateRoles([...TF.slice(0, 4), 'mutant', 'godfather', 'imp'], JCJ); // +1
  validateRoles([...TF, 'gambler', 'cerenovus', 'vigormortis'], JCJ); // 8p: 1 outsider -1 = 0
  assert.throws(() => validateRoles([...TF, 'mutant', 'cerenovus', 'vigormortis'], JCJ), RuleError);
  assert.throws(() => validateRoles([...TF, 'cerenovus', 'imp']), RuleError); // not on Trouble Brewing
});

test('Vortox: Townsfolk get false info; no execution means evil wins', async () => {
  const { g, asked } = await jcj([...TF, 'cerenovus', 'vortox']);
  await g.night();
  const chef = asked.find((r) => r.role === 'chef')!;
  assert.ok(chef.legal.every((x) => !chef.truthful.some((t) => JSON.stringify(t) === JSON.stringify(x))));
  await g.endDay();
  assert.equal(g.s.winner, 'evil');
});

test('No Dashii poisons the nearest living Townsfolk on each side', async () => {
  const { g } = await jcj(['chef', 'empath', 'nodashii', 'cerenovus', 'oracle', 'dreamer', 'seamstress']);
  const pois = g.s.players.filter((p) => g.poisoned(p)).map((p) => p.seat);
  assert.deepEqual(pois, [1, 4]);
});

test('Widow sees the grimoire, poisons a player, and one good player learns a Widow is in play', async () => {
  const { g, asked } = await jcj([...TF, 'widow', 'imp'], { picks: { widow: [[0]] } });
  await g.night();
  assert.ok(g.view(5).some((e) => e.type === 'grimoire'));
  assert.ok(g.poisoned(g.s.players[0]));
  assert.equal(asked.find((r) => r.role === 'chef')!.impaired, true);
  const told = g.s.log.filter((e) => e.type === 'info' && e.role === 'widow');
  assert.equal(told.length, 1);
  assert.equal(g.s.players[(told[0].vis as number[])[0]].alignment, 'good');
});

test('Cerenovus: target is mad tomorrow and may be executed for breaking it', async () => {
  const { g } = await jcj([...TF, 'cerenovus', 'imp'], { rolePicks: [{ target: 1, role: 'chef' }] });
  await g.night();
  assert.ok(g.view(1).some((e) => e.type === 'mad' && e.as === 'chef'));
  assert.deepEqual(g.madToday().map((m) => m.seat), [1]);
  assert.equal(await g.madVerdict(1, true), true);
  assert.equal(g.s.players[1].alive, false);
  assert.equal(g.s.dayOver, true);
});

test('Mutant: breaking madness executes them, but not over a vote that already wins', async () => {
  const roles = [...TF, 'mutant', 'cerenovus', 'imp'];
  const a = await jcj(roles);
  await a.g.night();
  await a.g.nominate(0, 2);
  a.g.vote([0, 1, 3, 4]);
  assert.equal(await a.g.madVerdict(5, true), false);
  const b = await jcj(roles);
  await b.g.night();
  assert.equal(await b.g.madVerdict(5, false), false);
  assert.equal(await b.g.madVerdict(5, true), true);
  assert.equal(b.g.s.players[5].alive, false);
});

test('Pixie gains the ability of their Townsfolk when it dies, if they were mad', async () => {
  const { g } = await jcj(['pixie', 'chef', 'empath', 'oracle', 'dreamer', 'cerenovus', 'imp'], { rolePicks: [{ target: 3, role: 'dreamer' }] });
  await g.night();
  const as = g.s.mad.find((m) => m.kind === 'pixie')!.as;
  assert.equal(as, 'chef');
  await g.madVerdict(0, false);
  await execute(g, 1);
  assert.equal(g.s.players[0].gained, 'chef');
  assert.equal(g.ability(g.s.players[0]), 'chef');
});

test('Moonchild: the good player they choose dies that night', async () => {
  const { g } = await jcj([...TF, 'moonchild', 'cerenovus', 'imp'], { picks: { imp: [[2]] } });
  await g.night();
  await execute(g, 5);
  g.moonchildPick(5, 1);
  await g.night();
  assert.equal(g.s.players[1].alive, false);
  assert.ok(g.s.log.some((e) => e.type === 'death' && e.cause === 'moonchild'));
});

test('Godfather learns outsiders and kills at night after an outsider died today', async () => {
  const { g, infoFor } = await jcj(['chef', 'empath', 'oracle', 'dreamer', 'mutant', 'godfather', 'imp'], { picks: { godfather: [[1]], imp: [[2]] } });
  await g.night();
  assert.deepEqual(infoFor(5), [{ roles: ['mutant'] }]);
  await execute(g, 4);
  await g.night();
  assert.equal(g.s.players[1].alive, false);
  assert.equal(g.s.players[2].alive, false);
});

test('Gambler dies on a wrong guess', async () => {
  const { g } = await jcj(['gambler', 'chef', 'empath', 'oracle', 'dreamer', 'cerenovus', 'imp'],
    { picks: { imp: [[3]] }, rolePicks: [{ target: 2, role: 'chef' }, { target: 1, role: 'empath' }] });
  await g.night();
  await g.endDay();
  await g.night();
  assert.ok(g.s.log.some((e) => e.type === 'death' && e.seat === 0 && e.cause === 'gambler'));
});

test('Grandmother dies when the Demon kills her grandchild', async () => {
  const { g, infoFor } = await jcj(['grandmother', 'chef', 'empath', 'oracle', 'dreamer', 'cerenovus', 'imp'], { picks: { imp: [[1]] } });
  await g.night();
  assert.deepEqual(infoFor(0), [{ players: [1], role: 'chef' }]);
  await execute(g, 3);
  await g.night();
  assert.equal(g.s.players[0].alive, false);
});

test('Vigormortis: a killed minion keeps its ability and poisons a Townsfolk neighbor', async () => {
  const { g } = await jcj(['chef', 'empath', 'cerenovus', 'oracle', 'dreamer', 'seamstress', 'gambler', 'vigormortis'], { picks: { imp: [[2]] } });
  await g.night();
  await g.endDay();
  await g.night();
  assert.deepEqual(g.s.keeps, [2]);
  assert.equal(g.s.vigorPoison.length, 1);
  assert.ok([1, 3].includes(g.s.vigorPoison[0]) && g.poisoned(g.s.players[g.s.vigorPoison[0]]));
  assert.equal(g.active('cerenovus')?.seat, 2);
});

test('Scarlet Woman becomes the dead Demon, whatever its role', async () => {
  const { g } = await jcj([...TF, 'scarletwoman', 'vortox']);
  await g.night();
  await execute(g, 6);
  assert.equal(g.s.players[5].role, 'vortox');
  assert.equal(g.s.winner, null);
});

test('Dreamer, Oracle, Seamstress info', async () => {
  const { g, asked } = await jcj([...TF, 'cerenovus', 'imp'], { picks: { dreamer: [[6], [6]] } });
  await g.night();
  const d = asked.find((r) => r.role === 'dreamer')!;
  for (const o of d.truthful as { roles: string[] }[]) assert.ok(o.roles.includes('imp') && o.roles.length === 2);
  assert.equal(asked.filter((r) => r.role === 'seamstress').length, 1);
  await execute(g, 5);
  await g.night();
  const o = asked.filter((r) => r.role === 'oracle').at(-1)!;
  assert.deepEqual(o.truthful, [{ count: 1 }] as Info[]);
  assert.equal(asked.filter((r) => r.role === 'seamstress').length, 1); // once per game
});

test('Artist asks once per game', async () => {
  const { g } = await jcj(['artist', 'chef', 'empath', 'oracle', 'dreamer', 'cerenovus', 'imp'], { st: { artist: () => true } });
  await g.night();
  assert.equal(await g.artistAsk(0, '6号是恶魔吗?'), true);
  assert.equal(await g.artistAsk(0, 'again?'), null);
  assert.equal(await g.artistAsk(1, 'not the artist'), null);
});

test('江城·决 random self-play: 7-15 players x 30 seeds finish with no rule errors', async () => {
  for (let n = 7; n <= 15; n++) for (let seed = 1; seed <= 30; seed++) {
    const g = await playRandom(Array.from({ length: n }, (_, i) => `p${i}`), seed, 30, JCJ);
    assert.ok(g.s.winner, `n=${n} seed=${seed} unfinished`);
  }
});
