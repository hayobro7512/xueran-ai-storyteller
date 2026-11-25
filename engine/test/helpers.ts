import { Game, type ChoiceKind, type Info, type InfoRequest, type Storyteller } from '../src/game.ts';
import { randomStoryteller } from '../src/random.ts';
import type { RoleId, Script } from '../src/roles.ts';

export interface Setup {
  st?: Partial<Storyteller>;
  picks?: Partial<Record<ChoiceKind, number[][]>>; // queued answers per choice kind; default: first legal options
  seed?: number;
  script?: Script;
  rolePicks?: { target: number; role: RoleId }[]; // queued Gambler/Cerenovus answers; default: first options
}

/** Game with fixed seats. Records every info request in `asked`. */
export async function make(roles: string[], o: Setup = {}) {
  const asked: InfoRequest[] = [];
  const base = randomStoryteller();
  const st: Storyteller = {
    ...base,
    drunkRole: (_g, _s, opts) => opts[0],
    redHerring: (_g, opts) => opts[opts.length - 1],
    info: (g, req) => (asked.push(req), req.legal.find((x) => req.truthful.includes(x)) ?? req.legal[0]),
    ...o.st,
  };
  const userInfo = o.st?.info;
  if (userInfo) st.info = (g, req) => (asked.push(req), userInfo(g, req));
  const picks = o.picks ?? {};
  const g = await Game.create({ names: roles.map((_, i) => `p${i}`), roles, seed: o.seed, script: o.script }, st, {
    chooseRole: (_g, req) => o.rolePicks?.shift() ?? { target: req.options[0], role: req.roles[0] },
    choose: (_g, req) => picks[req.kind]?.shift() ?? (req.kind === 'poisoner' ? [req.seat] : req.options.slice(0, req.count)),
  });
  const infoFor = (seat: number): Info[] => g.view(seat).filter((e) => e.type === 'info').map((e) => e.info as Info);
  return { g, asked, infoFor };
}

/** Run a day with no nominations. */
export async function quietDay(g: Game) {
  await g.endDay();
}
