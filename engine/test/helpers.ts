import { Game, type ChoiceKind, type Info, type InfoRequest, type Storyteller } from '../src/game.ts';
import { randomStoryteller } from '../src/random.ts';

export interface Setup {
  st?: Partial<Storyteller>;
  picks?: Partial<Record<ChoiceKind, number[][]>>; // queued answers per choice kind; default: first legal options
  seed?: number;
}

/** Game with fixed seats. Records every info request in `asked`. */
export async function make(roles: string[], o: Setup = {}) {
  const asked: InfoRequest[] = [];
  const base = randomStoryteller();
  const st: Storyteller = {
    ...base,
    drunkRole: (_g, _s, opts) => opts[0],
    redHerring: (_g, opts) => opts[opts.length - 1],
    info: (g, req) => (asked.push(req), req.truthful[0]),
    ...o.st,
  };
  const userInfo = o.st?.info;
  if (userInfo) st.info = (g, req) => (asked.push(req), userInfo(g, req));
  const picks = o.picks ?? {};
  const g = await Game.create({ names: roles.map((_, i) => `p${i}`), roles, seed: o.seed }, st, {
    choose: (_g, req) => picks[req.kind]?.shift() ?? (req.kind === 'poisoner' ? [req.seat] : req.options.slice(0, req.count)),
  });
  const infoFor = (seat: number): Info[] => g.view(seat).filter((e) => e.type === 'info').map((e) => e.info as Info);
  return { g, asked, infoFor };
}

/** Run a day with no nominations. */
export async function quietDay(g: Game) {
  await g.endDay();
}
