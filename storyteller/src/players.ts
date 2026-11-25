// Cheap heuristic players so storyteller choices actually matter in self-play.
// Good players pool everyone's info (as if all claimed honestly) and execute the top suspect.
// Evil players know their team, kill info roles, and vote to save each other.
// ponytail: no bluffing or claims; swap in LLM players (task 1835 findings) for real balance numbers.
import { Game, ROLES, type Agents, type Info, type Storyteller } from '../../engine/src/index.ts';

const isEvil = (g: Game, s: number) => g.s.players[s].alignment === 'evil';

/** Suspicion per seat from all good players' info so far (higher = more likely evil). */
export function suspicion(g: Game): number[] {
  const P = g.s.players;
  const sus = P.map(() => 0);
  for (const e of g.s.log) {
    if (e.type !== 'info') continue;
    const info = e.info as Info;
    const t = (e.targets as number[] | undefined) ?? [];
    const evilRole = (r: string | null) => !!r && ['minion', 'demon'].includes(ROLES[r].team);
    if ('yes' in info) t.forEach((s) => (sus[s] += info.yes ? 1.5 : -1));
    else if ('count' in info && e.role === 'empath') g.neighbors(e.seat as number).forEach((s) => (sus[s] += info.count - 0.7));
    else if ('players' in info && info.role) info.players.forEach((s) => (sus[s] += evilRole(info.role) ? 1 : -0.4));
    else if ('role' in info && info.role) t.forEach((s) => (sus[s] += evilRole(info.role) ? 4 : -2));
  }
  return sus;
}

export const heuristicAgents = (): Agents => ({
  choose: (g, req) => {
    const P = g.s.players;
    const living = req.options.filter((s) => P[s].alive);
    const pool = living.length >= req.count ? living : req.options;
    if (req.kind === 'imp' || req.kind === 'poisoner') {
      const targets = pool.filter((s) => !isEvil(g, s));
      const info = targets.filter((s) => ['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'undertaker', 'slayer'].includes(P[s].shownRole));
      return [g.pick(info.length ? info : targets.length ? targets : pool)];
    }
    if (req.kind === 'fortuneteller') {
      const sus = suspicion(g);
      return [...pool].filter((s) => s !== req.seat).sort((a, b) => sus[b] - sus[a] + (g.random() - 0.5)).slice(0, 2);
    }
    return g.shuffle(pool).slice(0, req.count);
  },
});

/** Play one game: each day good nominates its top suspect, evil nominates a good player. */
export async function playGame(n: number, seed: number, st: Storyteller, maxDays = 20): Promise<Game> {
  const g = await Game.create({ names: Array.from({ length: n }, (_, i) => `p${i}`), seed }, st, heuristicAgents());
  await g.night();
  while (!g.s.winner && g.s.day <= maxDays) {
    const sus = suspicion(g);
    const alive = g.alive;
    const good = alive.filter((p) => p.alignment === 'good');
    const evil = alive.filter((p) => p.alignment === 'evil');
    const slayer = alive.find((p) => g.ability(p) === 'slayer' && !g.s.shotUsed.includes(p.seat));
    const top = [...alive].sort((a, b) => sus[b.seat] - sus[a.seat] + (g.random() - 0.5) * 0.5);
    if (slayer && sus[top[0].seat] > 1.5 && top[0].seat !== slayer.seat) await g.slay(slayer.seat, top[0].seat);
    if (g.s.winner) break;
    const plans: [number, number][] = [];
    const t1 = top.find((p) => p.seat !== good[0]?.seat);
    if (good.length && t1) plans.push([good[0].seat, t1.seat]);
    const prey = good.filter((p) => p.seat !== t1?.seat);
    if (evil.length && prey.length) plans.push([evil[0].seat, g.pick(prey).seat]); // incl. the last good player at 3 alive
    for (const [by, of] of plans) {
      if (g.s.dayOver || g.s.winner || g.s.nominees.includes(of) || !g.s.players[by].alive) continue;
      await g.nominate(by, of);
      if (!g.s.open) continue;
      const nomineeEvil = isEvil(g, of);
      const voters = g.s.players.filter((p) => {
        if (!p.alive && !p.ghostVote) return false;
        if (p.alignment === 'evil') return !nomineeEvil;
        const rank = top.findIndex((q) => q.seat === of);
        return rank >= 0 && rank < 2 && (p.alive || alive.length <= 5) && g.random() < 0.85;
      }).map((p) => p.seat);
      const butler = g.s.players.find((p) => p.role === 'butler');
      g.vote(voters.filter((v) => v !== butler?.seat || g.s.master === null || voters.includes(g.s.master)));
    }
    if (g.s.winner) break;
    await g.endDay();
    if (!g.s.winner) await g.night();
  }
  return g;
}
