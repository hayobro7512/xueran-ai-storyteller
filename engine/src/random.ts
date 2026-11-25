// Random-but-legal storyteller and players. Baseline for tests and the self-play harness;
// the AI storyteller/players implement the same Storyteller/Agents interfaces.
import { Game, type Agents, type Storyteller } from './game.ts';
import type { Script } from './roles.ts';

export const randomStoryteller = (): Storyteller => ({
  drunkRole: (g, _seat, options) => g.pick(options),
  redHerring: (g, options) => g.pick(options),
  bluffs: (g, options) => g.shuffle(options).slice(0, 3),
  // a random true answer when that's legal (an AI ST lies to impaired players), else any legal one (Vortox)
  info: (g, req) => { const t = req.legal.filter((x) => req.truthful.includes(x)); return g.pick(t.length ? t : req.legal); },
  registers: (g) => g.random() < 0.5,
  mayorBounce: (g, _mayor, options) => (g.random() < 0.5 ? null : g.pick(options)),
  starpass: (g, minions) => g.pick(minions),
});

export const randomAgents = (): Agents => ({
  choose: (g, req) => {
    const living = req.options.filter((x) => g.s.players[x].alive);
    return g.shuffle(living.length >= req.count ? living : req.options).slice(0, req.count);
  },
});

/** Play one game with random choices. Returns the finished game. */
export async function playRandom(names: string[], seed: number, maxDays = 30, script?: Script): Promise<Game> {
  const g = await Game.create({ names, seed, script }, randomStoryteller(), randomAgents());
  const moon = () => { for (const m of g.s.moonchild) if (m.target === null) { const t = g.alive.filter((p) => p.seat !== m.seat); if (t.length) g.moonchildPick(m.seat, g.pick(t).seat); } };
  await g.night();
  while (!g.s.winner && g.s.day <= maxDays) {
    for (const p of g.shuffle(g.alive)) {
      if (g.s.dayOver || g.s.winner || g.random() < 0.6) continue;
      const free = g.s.players.filter((q) => !g.s.nominees.includes(q.seat));
      if (!free.length || g.s.nominators.includes(p.seat)) continue;
      await g.nominate(p.seat, g.pick(free).seat);
      if (!g.s.open) continue;
      const voters = g.s.players.filter((q) => (q.alive || q.ghostVote) && g.random() < 0.5).map((q) => q.seat);
      const butler = g.s.players.find((q) => q.role === 'butler');
      const ok = voters.filter((v) => v !== butler?.seat || g.s.master === null || voters.includes(g.s.master));
      g.vote(ok);
    }
    if (g.s.winner) break;
    moon();
    for (const m of g.madToday()) if (!g.s.dayOver) await g.madVerdict(m.seat, g.random() < 0.3);
    if (g.s.winner) break;
    await g.endDay();
    moon();
    if (!g.s.winner) await g.night();
  }
  return g;
}
