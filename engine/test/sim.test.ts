import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playRandom } from '../src/random.ts';

test('random self-play: 5-15 players x 40 seeds all finish with a winner and no rule errors', async () => {
  const wins = { good: 0, evil: 0 };
  for (let n = 5; n <= 15; n++) {
    for (let seed = 1; seed <= 40; seed++) {
      const g = await playRandom(Array.from({ length: n }, (_, i) => `p${i}`), seed * 100 + n);
      assert.ok(g.s.winner, `n=${n} seed=${seed} did not finish`);
      wins[g.s.winner!]++;
    }
  }
  assert.ok(wins.good > 0 && wins.evil > 0);
});
