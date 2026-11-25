import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game, randomAgents, type InfoRequest } from '../../engine/src/index.ts';
import { balance, harmfulLie, ruleStoryteller } from '../src/policy.ts';
import { aiStoryteller, checkFreeInfo } from '../src/ai.ts';
import { playGame } from '../src/players.ts';

const ROLES7 = ['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'poisoner', 'imp'];
const game = () => Game.create({ names: ROLES7.map((_, i) => `p${i}`), roles: ROLES7, seed: 3 }, ruleStoryteller(), randomAgents());

test('rule storyteller: 330 heuristic games, no rule errors, all finish', async () => {
  for (let i = 0; i < 330; i++) {
    const g = await playGame(5 + (i % 11), 500 + i, ruleStoryteller());
    assert.ok(g.s.winner || g.s.day > 20);
  }
});

test('balance: asks to help good when good is dying, evil when evil is dying', async () => {
  const g = await game();
  assert.equal(balance(g).help, 'none');
  for (const s of [0, 1, 2]) g.s.players[s].alive = false;
  assert.equal(balance(g).help, 'good');
  const h = await game();
  h.s.players[5].alive = false;
  assert.equal(balance(h).help, 'evil');
});

test('harmful lies are well-formed for every info role', async () => {
  const g = await game();
  for (const role of ['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'undertaker', 'ravenkeeper']) {
    const req: InfoRequest = { seat: 0, role, impaired: true, truthful: [], targets: [6, 1] };
    assert.equal(checkFreeInfo(g, req, harmfulLie(g, req)), null, role);
  }
});

test('checkFreeInfo rejects malformed info', async () => {
  const g = await game();
  const req = (role: string): InfoRequest => ({ seat: 0, role, impaired: true, truthful: [] });
  assert.ok(checkFreeInfo(g, req('investigator'), { players: [1, 2], role: 'chef' }));
  assert.ok(checkFreeInfo(g, req('washerwoman'), { players: [0, 2], role: 'chef' }));
  assert.ok(checkFreeInfo(g, req('empath'), { count: 3 }));
  assert.equal(checkFreeInfo(g, req('librarian'), { players: [], role: null }), null);
});

/** Fake Anthropic client that replays canned JSON strings. */
const fake = (answers: string[]) => ({
  messages: {
    create: async () => ({
      stop_reason: 'end_turn',
      usage: { input_tokens: 1000, output_tokens: 100 },
      content: [{ type: 'text', text: answers.shift() ?? '{}' }],
    }),
  },
}) as never;

test('ai storyteller: illegal answer gets one retry, then falls back to the rule answer', async () => {
  const ai = aiStoryteller({ client: fake(['{"seat": 99, "reason": "x"}', '{"seat": 2, "reason": "ok"}']) });
  const g = await game();
  assert.equal(await ai.st.redHerring(g, [1, 2, 3]), 2);
  assert.equal(ai.stats.illegal, 1);
  const ai2 = aiStoryteller({ client: fake(['nope', '{"seat": 7, "reason": "x"}']) });
  const r = await ai2.st.redHerring(g, [1, 2, 3]);
  assert.ok([1, 2, 3].includes(r));
  assert.equal(ai2.stats.fallbacks, 1);
  assert.ok(ai2.cost() > 0);
});

test('ai storyteller: healthy info picks from the numbered truthful list; impaired info is shape-checked', async () => {
  const g = await game();
  const ai = aiStoryteller({ client: fake(['{"option": 1, "reason": "r"}', '{"count": 2, "reason": "lie"}']) });
  const truthful = [{ players: [1, 2], role: 'librarian' }, { players: [1, 3], role: 'librarian' }];
  assert.deepEqual(await ai.st.info(g, { seat: 0, role: 'washerwoman', impaired: false, truthful }), truthful[1]);
  assert.deepEqual(await ai.st.info(g, { seat: 4, role: 'empath', impaired: true, truthful: [{ count: 1 }] }), { count: 2 });
  assert.equal(ai.stats.calls, 2);
  // single legal answer for a healthy player: no API call
  await ai.st.info(g, { seat: 3, role: 'chef', impaired: false, truthful: [{ count: 1 }] });
  assert.equal(ai.stats.calls, 2);
});
