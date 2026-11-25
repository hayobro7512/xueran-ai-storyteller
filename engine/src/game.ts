// Headless Blood on the Clocktower rules engine (Trouble Brewing + 江城·决 roles). Plain code enforces the rules; every storyteller
// judgment call goes through the Storyteller hooks, every player choice through Agents.
import { ROLES, DISTRIBUTION, TROUBLE_BREWING, roleIds, type RoleId, type Script, type Team } from './roles.ts';

export type Alignment = 'good' | 'evil';
type M<T> = T | Promise<T>;

export interface Player {
  seat: number;
  name: string;
  role: RoleId; // true character
  shownRole: RoleId; // what the player was told (differs only for the Drunk)
  alignment: Alignment;
  alive: boolean;
  ghostVote: boolean;
  gained?: RoleId; // Pixie: ability gained when their Townsfolk died
}

// pair: washerwoman/librarian/investigator ({players: [], role: null} = "zero in play")
// count: chef/empath/oracle; yes: fortune teller/seamstress/artist; role: undertaker/ravenkeeper/pixie
// grandmother: {players: [x], role}; roles: dreamer [good, evil], godfather (outsiders in play)
export type Info =
  | { players: number[]; role: RoleId | null }
  | { count: number }
  | { yes: boolean }
  | { role: RoleId }
  | { roles: RoleId[] };

export interface InfoRequest {
  seat: number;
  role: RoleId; // ability being used (the Drunk's shown role)
  impaired: boolean; // drunk or poisoned: any well-formed Info is legal
  truthful: Info[]; // every true answer (includes Recluse/Spy registrations)
  legal: Info[]; // what the storyteller may say: truthful; any well-formed answer if impaired; only false ones under the Vortox
  targets?: number[]; // fortune teller / ravenkeeper / dreamer / seamstress picks
}

// 'imp' is any Demon's night kill.
export type ChoiceKind = 'poisoner' | 'monk' | 'imp' | 'fortuneteller' | 'butler' | 'ravenkeeper'
  | 'widow' | 'godfather' | 'gambler' | 'cerenovus' | 'seamstress' | 'dreamer' | 'moonchild';
// optional: an empty pick means "not tonight" (Seamstress). roles: a character to pick too (Gambler, Cerenovus).
export interface ChoiceRequest { seat: number; kind: ChoiceKind; count: number; options: number[]; optional?: boolean; roles?: RoleId[] }

/** Madness: cerenovus (that day only), pixie and mutant (every day). day 0 = every day. */
export interface Mad { seat: number; as: RoleId; kind: 'cerenovus' | 'pixie' | 'mutant'; day: number }

export interface Storyteller {
  setup?(g: Game, n: number): M<RoleId[] | undefined>; // seat-ordered roles; omit for random
  drunkRole(g: Game, seat: number, options: RoleId[]): M<RoleId>;
  redHerring(g: Game, options: number[]): M<number>;
  bluffs(g: Game, options: RoleId[]): M<RoleId[]>; // exactly 3
  info(g: Game, req: InfoRequest): M<Info>;
  // asked only when a healthy Recluse/Spy could register either way
  registers(g: Game, q: { seat: number; as: Team; by: RoleId }): M<boolean>;
  mayorBounce(g: Game, mayor: number, options: number[]): M<number | null>; // null = Mayor dies
  starpass(g: Game, minions: number[]): M<number>;
  // optional; random when missing. widowKnows: the good player who learns a Widow is in play.
  stPick?(g: Game, what: 'widowKnows' | 'vigorPoison', options: number[]): M<number>;
  artist?(g: Game, req: { seat: number; question: string; impaired: boolean; vortox: boolean }): M<boolean>;
}

export interface Agents {
  choose(g: Game, req: ChoiceRequest): M<number[]>;
  chooseRole?(g: Game, req: ChoiceRequest & { roles: RoleId[] }): M<{ target: number; role: RoleId }>; // random when missing
}

export type Vis = 'public' | 'st' | number[];
export interface GameEvent { seq: number; day: number; phase: Phase; type: string; vis: Vis; [k: string]: unknown }
export type Phase = 'setup' | 'night' | 'day' | 'over';

export interface State {
  script: Script;
  rng: number;
  day: number; // 0 = first night; night N precedes day N
  phase: Phase;
  players: Player[];
  bluffs: RoleId[];
  redHerring: number | null;
  poisoned: number | null;
  protected: number | null;
  master: number | null;
  virginSpent: boolean;
  shotUsed: number[];
  diedTonight: number[];
  widowPoison: number | null;
  vigorPoison: number[]; // Townsfolk poisoned by minions the Vigormortis killed
  keeps: number[]; // dead minions who keep their ability (Vigormortis)
  mad: Mad[];
  pixieOk: number[]; // Pixies who were mad enough at least one day
  grandchild: Record<number, number>;
  moonchild: { seat: number; fireAt: number; target: number | null }[]; // fires on the night with s.day >= fireAt
  outsiderDied: boolean; // today (Godfather)
  spent: string[]; // once-per-game abilities used: 'seamstress:3'
  // day state
  nominators: number[];
  nominees: number[];
  open: { by: number; of: number } | null;
  votes: { of: number; count: number; voters: number[] }[];
  executionDone: boolean;
  executed: number | null; // died by execution today (for the Undertaker)
  dayOver: boolean;
  winner: Alignment | null;
  winReason: string | null;
  log: GameEvent[];
}

export class RuleError extends Error {}

const teamOf = (role: RoleId): Team => ROLES[role].team;
const key = (i: Info) => JSON.stringify(i);

export function mulberry32(state: number): [number, number] {
  let t = (state + 0x6d2b79f5) | 0;
  const next = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, next];
}

/** Allowed outsider counts after setup modifiers (Baron +2, Vigormortis -1, Godfather -1 or +1). */
export function outsiderCounts(base: number, roles: RoleId[]): number[] {
  let xs = [base];
  if (roles.includes('baron')) xs = xs.map((x) => x + 2);
  if (roles.includes('vigormortis')) xs = xs.map((x) => x - 1);
  if (roles.includes('godfather')) xs = xs.flatMap((x) => [x - 1, x + 1]);
  return [...new Set(xs.map((x) => Math.max(0, x)))];
}

export function validateRoles(roles: RoleId[], script: Script = TROUBLE_BREWING): void {
  const n = roles.length;
  const dist = DISTRIBUTION[n];
  if (!dist) throw new RuleError(`player count ${n} not in 5-15`);
  if (new Set(roles).size !== n) throw new RuleError('duplicate role');
  for (const x of roles) if (!ROLES[x] || !script.roles.includes(x)) throw new RuleError(`role ${x} not on script ${script.name}`);
  const [, o, m, d] = dist;
  const got = (team: Team) => roles.filter((x) => teamOf(x) === team).length;
  if (got('minion') !== m || got('demon') !== d) throw new RuleError(`${n} players need ${m} minion and ${d} demon`);
  const outs = outsiderCounts(o, roles);
  if (!outs.includes(got('outsider'))) throw new RuleError(`${n} players need ${outs.join(' or ')} outsider, got ${got('outsider')}`);
}

export class Game {
  s: State;
  st: Storyteller;
  agents: Agents;

  constructor(s: State, st: Storyteller, agents: Agents) {
    this.s = s;
    this.st = st;
    this.agents = agents;
  }

  static async create(opts: { names: string[]; roles?: RoleId[]; seed?: number; script?: Script }, st: Storyteller, agents: Agents): Promise<Game> {
    const n = opts.names.length;
    const g = new Game({
      script: opts.script ?? TROUBLE_BREWING, rng: opts.seed ?? 1, day: 0, phase: 'setup', players: [], bluffs: [], redHerring: null, poisoned: null,
      protected: null, master: null, virginSpent: false, shotUsed: [], diedTonight: [], nominators: [], nominees: [],
      widowPoison: null, vigorPoison: [], keeps: [], mad: [], pixieOk: [], grandchild: {}, moonchild: [], outsiderDied: false, spent: [],
      open: null, votes: [], executionDone: false, executed: null, dayOver: false, winner: null, winReason: null, log: [],
    }, st, agents);
    const roles = opts.roles ?? (await st.setup?.(g, n)) ?? g.randomRoles(n);
    validateRoles(roles, g.s.script);
    g.s.players = roles.map((role, seat) => ({
      seat, name: opts.names[seat], role, shownRole: role, alive: true, ghostVote: true,
      alignment: ['minion', 'demon'].includes(teamOf(role)) ? 'evil' : 'good',
    }));
    for (const p of g.s.players) if (p.role === 'mutant') g.s.mad.push({ seat: p.seat, as: 'mutant', kind: 'mutant', day: 0 });
    const notInPlay = (team: Team) => roleIds(team, g.s.script).filter((x) => !roles.includes(x));
    const drunk = g.s.players.find((p) => p.role === 'drunk');
    if (drunk) drunk.shownRole = g.check(await st.drunkRole(g, drunk.seat, notInPlay('townsfolk')), notInPlay('townsfolk'), 'drunkRole');
    if (g.s.players.some((p) => g.ability(p) === 'fortuneteller')) {
      const good = g.s.players.filter((p) => p.alignment === 'good').map((p) => p.seat);
      g.s.redHerring = g.check(await st.redHerring(g, good), good, 'redHerring');
    }
    if (n >= 7) {
      const opts2 = [...notInPlay('townsfolk'), ...notInPlay('outsider')].filter((x) => x !== drunk?.shownRole);
      const b = await st.bluffs(g, opts2);
      if (b.length !== 3 || new Set(b).size !== 3) throw new RuleError('bluffs must be 3 distinct roles');
      b.forEach((x) => g.check(x, opts2, 'bluffs'));
      g.s.bluffs = b;
    }
    g.emit('setup', 'st', { roles, shown: g.s.players.map((p) => p.shownRole), redHerring: g.s.redHerring, bluffs: g.s.bluffs });
    for (const p of g.s.players) g.emit('role', [p.seat], { seat: p.seat, role: p.shownRole });
    return g;
  }

  // ---------- helpers ----------
  random(): number {
    const [x, next] = mulberry32(this.s.rng);
    this.s.rng = next;
    return x;
  }
  pick<T>(xs: T[]): T { return xs[Math.floor(this.random() * xs.length)]; }
  shuffle<T>(xs: T[]): T[] {
    const a = [...xs];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  randomRoles(n: number): RoleId[] {
    const [t, o, m, d] = DISTRIBUTION[n];
    const evil = [...this.shuffle(roleIds('demon', this.s.script)).slice(0, d), ...this.shuffle(roleIds('minion', this.s.script)).slice(0, m)];
    const outs = outsiderCounts(o, evil);
    const k = Math.min(roleIds('outsider', this.s.script).length, outs.length === 1 ? outs[0] : this.pick(outs));
    return this.shuffle([
      ...evil,
      ...this.shuffle(roleIds('outsider', this.s.script)).slice(0, k),
      ...this.shuffle(roleIds('townsfolk', this.s.script)).slice(0, t + o - k),
    ]);
  }

  emit(type: string, vis: Vis, data: Record<string, unknown> = {}): void {
    this.s.log.push({ seq: this.s.log.length, day: this.s.day, phase: this.s.phase, type, vis, ...data });
  }

  /** Events one player may see (seat), or everything (storyteller). */
  view(seat?: number): GameEvent[] {
    if (seat === undefined) return this.s.log;
    return this.s.log.filter((e) => e.vis === 'public' || (Array.isArray(e.vis) && e.vis.includes(seat)));
  }

  check<T>(x: T, options: T[], what: string): T {
    if (!options.includes(x)) throw new RuleError(`${what}: illegal choice ${JSON.stringify(x)}`);
    return x;
  }

  get alive(): Player[] { return this.s.players.filter((p) => p.alive); }
  /** The ability a player is using: the Drunk uses (powerlessly) their shown role. */
  // ponytail: a Pixie's gained ability only covers night steps and info; passive ones (Virgin, Soldier...) check p.role.
  ability(p: Player): RoleId { return p.gained ?? (p.role === 'drunk' ? p.shownRole : p.role); }
  /** Alive, or a dead minion that keeps its ability (Vigormortis). */
  working(p: Player): boolean { return p.alive || this.s.keeps.includes(p.seat); }
  poisoned(p: Player): boolean {
    const on = (role: RoleId) => this.s.players.some((q) => q.role === role && this.working(q));
    if (this.s.poisoned === p.seat && on('poisoner')) return true;
    // uncertain rule: Widow's poison ends when the Widow dies
    if (this.s.widowPoison === p.seat && on('widow')) return true;
    if (this.s.vigorPoison.includes(p.seat) && on('vigormortis')) return true;
    const nd = this.s.players.find((q) => q.role === 'nodashii' && q.alive);
    return !!nd && this.tfNeighbors(nd.seat).includes(p.seat);
  }
  healthy(p: Player): boolean { return p.role !== 'drunk' && !this.poisoned(p); }
  /** Live, working copy of a role's ability. */
  active(role: RoleId): Player | undefined {
    return this.s.players.find((p) => p.role === role && this.working(p) && this.healthy(p));
  }
  get vortox(): boolean { return this.s.players.some((p) => p.role === 'vortox' && p.alive); }
  /** Nearest living Townsfolk on each side (No Dashii, Vigormortis). Uncertain rule: dead players are skipped. */
  tfNeighbors(seat: number): number[] {
    const P = this.s.players;
    const n = P.length;
    const find = (dir: number) => {
      for (let i = 1; i < n; i++) { const q = P[(seat + dir * i + n) % n]; if (q.alive && teamOf(q.role) === 'townsfolk') return q.seat; }
      return -1;
    };
    return [...new Set([find(-1), find(1)])].filter((x) => x !== -1 && x !== seat);
  }
  /** Mad players the storyteller should judge today. */
  madToday(): Mad[] { return this.s.mad.filter((m) => (m.day === 0 || m.day === this.s.day) && this.s.players[m.seat].alive); }

  /** Every (role, alignment) a player can register as. Only a healthy Recluse/Spy has more than one. */
  regs(p: Player): { role: RoleId; alignment: Alignment }[] {
    const own = [{ role: p.role, alignment: p.alignment }];
    if (this.poisoned(p)) return own;
    const span = (roles: RoleId[], aligns: Alignment[]) => roles.flatMap((role) => aligns.map((alignment) => ({ role, alignment })));
    if (p.role === 'recluse') return span(['recluse', ...roleIds('minion', this.s.script), ...roleIds('demon', this.s.script)], ['good', 'evil']);
    if (p.role === 'spy') return span(['spy', ...roleIds('townsfolk', this.s.script), ...roleIds('outsider', this.s.script)], ['evil', 'good']);
    return own;
  }

  async registersAs(seat: number, team: Team, by: RoleId): Promise<boolean> {
    const teams = new Set(this.regs(this.s.players[seat]).map((r) => teamOf(r.role)));
    if (!teams.has(team)) return false;
    if (teams.size === 1) return true;
    return !!(await this.st.registers(this, { seat, as: team, by }));
  }

  async ask(seat: number, kind: ChoiceKind, count: number, options: number[], optional = false): Promise<number[]> {
    const got = await this.agents.choose(this, { seat, kind, count, options, ...(optional && { optional }) });
    if (!(optional && got.length === 0) && (got.length !== count || new Set(got).size !== count)) throw new RuleError(`${kind}: need ${count} distinct picks`);
    got.forEach((x) => this.check(x, options, kind));
    this.emit('choice', 'st', { seat, kind, targets: got });
    return got;
  }

  /** Pick a player and a character (Gambler, Cerenovus). */
  async askRole(seat: number, kind: ChoiceKind, options: number[], roles: RoleId[]): Promise<[number, RoleId]> {
    const f = this.agents.chooseRole;
    const got = f ? await f(this, { seat, kind, count: 1, options, roles }) : { target: this.pick(options), role: this.pick(roles) };
    this.check(got.target, options, kind);
    this.check(got.role, roles, kind);
    this.emit('choice', 'st', { seat, kind, targets: [got.target], role: got.role });
    return [got.target, got.role];
  }

  /** universe: every well-formed answer this role could get (used when impaired or under the Vortox). */
  async inform(p: Player, truthful: Info[], universe: Info[], targets?: number[]): Promise<Info> {
    const impaired = !this.healthy(p);
    const role = this.ability(p);
    const vortox = !impaired && teamOf(role) === 'townsfolk' && this.vortox;
    const isTrue = new Set(truthful.map(key));
    const all = [...new Map([...truthful, ...universe].map((x) => [key(x), x])).values()];
    const lies = all.filter((x) => !isTrue.has(key(x)));
    const legal = impaired ? all : vortox ? (lies.length ? lies : all) : truthful;
    const info = await this.st.info(this, { seat: p.seat, role, impaired, truthful, legal, targets });
    if (!legal.some((t) => key(t) === key(info))) throw new RuleError(`${role}: info ${key(info)} is not legal (${impaired ? 'impaired' : vortox ? 'Vortox: must be false' : 'false for a healthy player'})`);
    this.emit('info', [p.seat], { seat: p.seat, role, info, targets });
    if (impaired || vortox) this.emit('impairedInfo', 'st', { seat: p.seat, role, info, truthful, vortox });
    return info;
  }

  // ---------- answer universes (for impaired / Vortox info) ----------
  private rolesOf(...teams: Team[]): RoleId[] { return this.s.script.roles.filter((x) => teams.includes(teamOf(x))); }
  private counts(max: number): Info[] { return [...Array(max + 1).keys()].map((count) => ({ count })); }
  private yesNo(): Info[] { return [{ yes: true }, { yes: false }]; }
  private anyRole(): Info[] { return this.s.script.roles.map((role) => ({ role })); }
  private anyPair(self: number, roles: RoleId[]): Info[] {
    const others = this.s.players.map((p) => p.seat).filter((x) => x !== self);
    const out: Info[] = [{ players: [], role: null }];
    for (const a of others) for (const b of others) if (a < b) for (const role of roles) out.push({ players: [a, b], role });
    return out;
  }
  private subsets(xs: RoleId[]): Info[] {
    return [...Array(1 << xs.length).keys()].map((mask) => ({ roles: xs.filter((_, i) => mask & (1 << i)) }));
  }
  private grimoire(seat: number): void {
    const P = this.s.players;
    this.emit('grimoire', [seat], {
      players: P.map((q) => ({ ...q, poisoned: this.poisoned(q) })), poisoned: this.s.poisoned, protected: this.s.protected, redHerring: this.s.redHerring, bluffs: this.s.bluffs,
    });
  }

  // ---------- info calculations ----------
  pairInfo(self: number, team: Team): Info[] {
    const out = new Map<string, Info>();
    const others = this.s.players.filter((p) => p.seat !== self);
    for (const x of others) {
      for (const r of this.regs(x)) {
        if (teamOf(r.role) !== team) continue;
        for (const y of others) if (y !== x) {
          const info = { players: [x.seat, y.seat].sort((a, b) => a - b), role: r.role };
          out.set(key(info), info);
        }
      }
    }
    if (others.every((x) => this.regs(x).some((r) => teamOf(r.role) !== team))) out.set('zero', { players: [], role: null });
    return [...out.values()];
  }

  /** Every possible per-seat alignment assignment (branches only on Recluse/Spy). */
  alignCombos(): Alignment[][] {
    let combos: Alignment[][] = [[]];
    for (const p of this.s.players) {
      const opts = [...new Set(this.regs(p).map((r) => r.alignment))];
      combos = combos.flatMap((c) => opts.map((a) => [...c, a]));
    }
    return combos;
  }

  countInfo(f: (al: Alignment[]) => number): Info[] {
    return [...new Set(this.alignCombos().map(f))].sort((a, b) => a - b).map((count) => ({ count }));
  }

  neighbors(seat: number): number[] {
    const n = this.s.players.length;
    const find = (dir: number) => {
      for (let i = 1; i < n; i++) { const q = this.s.players[(seat + dir * i + n) % n]; if (q.alive && q.seat !== seat) return q.seat; }
      return -1;
    };
    const [a, b] = [find(-1), find(1)];
    return a === -1 ? [] : a === b ? [a] : [a, b];
  }

  roleInfo(seat: number): Info[] {
    return [...new Set(this.regs(this.s.players[seat]).map((r) => r.role))].map((role) => ({ role }));
  }

  // ---------- night ----------
  async night(): Promise<void> {
    if (this.s.winner) throw new RuleError('game over');
    if (this.s.phase !== 'setup' && !(this.s.phase === 'day' && this.s.dayOver)) throw new RuleError('night must follow setup or endDay()');
    if (this.s.phase === 'day') this.s.day++;
    this.s.phase = 'night';
    Object.assign(this.s, { poisoned: null, protected: null, master: null, diedTonight: [] });
    this.emit('dusk', 'public');
    const first = this.s.day === 0;
    for (const step of first ? this.s.script.firstNight : this.s.script.otherNight) {
      if (this.s.winner) break;
      await this.step(step);
    }
    if (this.s.winner) return;
    this.emit('dawn', 'public', { deaths: this.s.diedTonight });
    if (this.s.day === 0) this.s.day = 1;
    Object.assign(this.s, { phase: 'day', nominators: [], nominees: [], open: null, votes: [], executionDone: false, executed: null, dayOver: false, outsiderDied: false });
  }

  private async step(step: string): Promise<void> {
    const P = this.s.players;
    const n = P.length;
    const all = P.map((p) => p.seat);
    const evil = P.filter((p) => p.alignment === 'evil');
    if (step === 'minioninfo' || step === 'demoninfo') {
      if (n < 7) return;
      const demon = evil.find((p) => teamOf(p.role) === 'demon')!;
      const minions = evil.filter((p) => teamOf(p.role) === 'minion').map((p) => p.seat);
      if (step === 'minioninfo') for (const m of minions) this.emit('evilInfo', [m], { demon: demon.seat, minions });
      else this.emit('evilInfo', [demon.seat], { minions, bluffs: this.s.bluffs });
      return;
    }
    if (step === 'ravenkeeper') {
      for (const seat of this.s.diedTonight) {
        const p = P[seat];
        if (this.ability(p) !== 'ravenkeeper') continue;
        const [t] = await this.ask(seat, 'ravenkeeper', 1, all);
        await this.inform(p, this.roleInfo(t), this.anyRole(), [t]);
      }
      return;
    }
    if (step === 'moonchild') {
      for (const m of this.s.moonchild.filter((x) => this.s.day >= x.fireAt)) {
        this.s.moonchild.splice(this.s.moonchild.indexOf(m), 1);
        const alive = this.alive.map((q) => q.seat).filter((x) => x !== m.seat);
        const t = m.target ?? (alive.length ? (await this.ask(m.seat, 'moonchild', 1, alive))[0] : null);
        if (t !== null && P[t].alive && P[t].alignment === 'good') await this.die(P[t], 'moonchild');
      }
      return;
    }
    const pairs = (seat: number, team: Team) => this.inform(P[seat], this.pairInfo(seat, team), this.anyPair(seat, this.rolesOf(team)));
    for (const p of P.filter((q) => this.working(q) && this.ability(q) === step)) {
      const others = all.filter((x) => x !== p.seat);
      switch (step) {
        case 'poisoner': { const [t] = await this.ask(p.seat, 'poisoner', 1, all); if (this.healthy(p)) this.s.poisoned = t; break; }
        case 'monk': { const [t] = await this.ask(p.seat, 'monk', 1, others); if (this.healthy(p)) this.s.protected = t; break; }
        case 'butler': { const [t] = await this.ask(p.seat, 'butler', 1, others); this.s.master = t; break; }
        case 'imp': case 'nodashii': case 'vortox': case 'vigormortis': { const [t] = await this.ask(p.seat, 'imp', 1, all); if (this.healthy(p)) await this.demonKill(p, t); break; }
        case 'washerwoman': await pairs(p.seat, 'townsfolk'); break;
        case 'librarian': await pairs(p.seat, 'outsider'); break;
        case 'investigator': await pairs(p.seat, 'minion'); break;
        case 'chef': await this.inform(p, this.countInfo((al) => all.filter((i) => al[i] === 'evil' && al[(i + 1) % n] === 'evil').length), this.counts(Math.floor(n / 2))); break;
        case 'empath': { const nb = this.neighbors(p.seat); await this.inform(p, this.countInfo((al) => nb.filter((i) => al[i] === 'evil').length), this.counts(2)); break; }
        case 'oracle': {
          const dead = all.filter((i) => !P[i].alive);
          await this.inform(p, this.countInfo((al) => dead.filter((i) => al[i] === 'evil').length), this.counts(dead.length));
          break;
        }
        case 'widow': {
          this.grimoire(p.seat);
          const [t] = await this.ask(p.seat, 'widow', 1, all);
          if (this.healthy(p)) this.s.widowPoison = t;
          const good = P.filter((q) => q.alignment === 'good').map((q) => q.seat);
          const w = this.st.stPick ? this.check(await this.st.stPick(this, 'widowKnows', good), good, 'widowKnows') : this.pick(good);
          this.emit('info', [w], { seat: w, role: 'widow', info: { role: 'widow' } });
          break;
        }
        case 'godfather': {
          if (this.s.day === 0) {
            const outs = this.rolesOf('outsider');
            await this.inform(p, [{ roles: outs.filter((x) => P.some((q) => q.role === x)) }], this.subsets(outs));
          } else if (this.s.outsiderDied) {
            const [t] = await this.ask(p.seat, 'godfather', 1, all);
            if (this.healthy(p)) await this.die(P[t], 'godfather');
          }
          break;
        }
        case 'cerenovus': {
          const [t, as] = await this.askRole(p.seat, 'cerenovus', all, this.rolesOf('townsfolk', 'outsider'));
          if (!this.healthy(p)) break;
          const day = Math.max(1, this.s.day);
          this.s.mad.push({ seat: t, as, kind: 'cerenovus', day });
          this.emit('mad', [t], { seat: t, as, day });
          break;
        }
        case 'pixie': {
          const tf = [...new Set(P.filter((q) => q.seat !== p.seat).flatMap((q) => this.regs(q).map((r) => r.role)).filter((x) => teamOf(x) === 'townsfolk'))];
          const info = await this.inform(p, tf.map((role) => ({ role })), this.rolesOf('townsfolk').map((role) => ({ role })));
          this.s.mad.push({ seat: p.seat, as: (info as { role: RoleId }).role, kind: 'pixie', day: 0 });
          break;
        }
        case 'grandmother': {
          const good = this.rolesOf('townsfolk', 'outsider');
          const truthful = P.filter((q) => q.seat !== p.seat).flatMap((q) => this.regs(q).filter((r) => r.alignment === 'good' && good.includes(r.role)).map((r) => ({ players: [q.seat], role: r.role })));
          const info = await this.inform(p, truthful, others.flatMap((x) => good.map((role) => ({ players: [x], role }))));
          this.s.grandchild[p.seat] = (info as { players: number[] }).players[0];
          break;
        }
        case 'dreamer': {
          const [t] = await this.ask(p.seat, 'dreamer', 1, others);
          const good = this.rolesOf('townsfolk', 'outsider');
          const evil = this.rolesOf('minion', 'demon');
          const truthful = this.regs(P[t]).flatMap((r) => (good.includes(r.role) ? evil.map((e) => ({ roles: [r.role, e] })) : good.map((x) => ({ roles: [x, r.role] }))));
          await this.inform(p, truthful, good.flatMap((x) => evil.map((e) => ({ roles: [x, e] }))), [t]);
          break;
        }
        case 'seamstress': {
          if (this.s.spent.includes(`seamstress:${p.seat}`)) break;
          const ts = await this.ask(p.seat, 'seamstress', 2, others, true);
          if (!ts.length) break;
          this.s.spent.push(`seamstress:${p.seat}`);
          const [a, b] = ts;
          await this.inform(p, [...new Set(this.alignCombos().map((al) => al[a] === al[b]))].map((yes) => ({ yes })), this.yesNo(), ts);
          break;
        }
        case 'gambler': {
          const [t, guess] = await this.askRole(p.seat, 'gambler', all, this.s.script.roles);
          if (this.healthy(p) && !this.regs(P[t]).some((r) => r.role === guess)) await this.die(p, 'gambler');
          break;
        }
        case 'fortuneteller': {
          const ts = await this.ask(p.seat, 'fortuneteller', 2, all);
          const demonish = (x: number) => x === this.s.redHerring || this.regs(P[x]).some((r) => teamOf(r.role) === 'demon');
          const plain = (x: number) => x !== this.s.redHerring && this.regs(P[x]).some((r) => teamOf(r.role) !== 'demon');
          const truthful: Info[] = [];
          if (ts.some(demonish)) truthful.push({ yes: true });
          if (ts.every(plain)) truthful.push({ yes: false });
          await this.inform(p, truthful, this.yesNo(), ts);
          break;
        }
        case 'undertaker': if (this.s.executed !== null) await this.inform(p, this.roleInfo(this.s.executed), this.anyRole(), [this.s.executed]); break;
        case 'spy': this.grimoire(p.seat); break;
      }
    }
  }

  private async demonKill(imp: Player, t: number): Promise<void> {
    const P = this.s.players;
    if (t === imp.seat) return this.die(imp, imp.role === 'imp' ? 'starpass' : 'demon');
    const safe = (x: Player) => !x.alive || this.s.protected === x.seat || (x.role === 'soldier' && this.healthy(x));
    let target = P[t];
    if (safe(target)) return;
    if (target.role === 'mayor' && this.healthy(target)) {
      const opts = this.alive.filter((x) => x.seat !== t).map((x) => x.seat);
      const b = await this.st.mayorBounce(this, t, opts);
      if (b !== null) {
        target = P[this.check(b, opts, 'mayorBounce')];
        this.emit('mayorBounce', 'st', { mayor: t, to: b });
        if (safe(target)) return;
      }
    }
    await this.die(target, 'demon');
    if (target.alive) return;
    for (const gm of P) if (gm.role === 'grandmother' && gm.alive && this.healthy(gm) && this.s.grandchild[gm.seat] === target.seat) await this.die(gm, 'grandmother');
    if (imp.role === 'vigormortis' && teamOf(target.role) === 'minion') {
      this.s.keeps.push(target.seat);
      const nb = this.tfNeighbors(target.seat);
      if (nb.length) {
        const x = this.st.stPick ? this.check(await this.st.stPick(this, 'vigorPoison', nb), nb, 'vigorPoison') : this.pick(nb);
        this.s.vigorPoison.push(x);
        this.emit('vigorPoison', 'st', { minion: target.seat, seat: x });
      }
    }
  }

  // ---------- deaths & wins ----------
  private async die(p: Player, cause: 'demon' | 'starpass' | 'execution' | 'slayer' | 'gambler' | 'godfather' | 'moonchild' | 'grandmother'): Promise<void> {
    if (!p.alive) return;
    const aliveBefore = this.alive.length;
    const wasHealthy = this.healthy(p);
    p.alive = false;
    if (this.s.phase === 'day' && teamOf(p.role) === 'outsider') this.s.outsiderDied = true;
    if (p.role === 'moonchild' && wasHealthy) this.s.moonchild.push({ seat: p.seat, fireAt: Math.max(1, this.s.day) + 1, target: null });
    for (const px of this.s.players) {
      const m = this.s.mad.find((x) => x.seat === px.seat && x.kind === 'pixie');
      if (m && m.as === p.role && px.alive && px.role === 'pixie' && this.healthy(px) && this.s.pixieOk.includes(px.seat) && !px.gained) {
        px.gained = p.role;
        this.emit('gained', [px.seat], { seat: px.seat, role: p.role });
      }
    }
    if (this.s.phase === 'night') this.s.diedTonight.push(p.seat);
    if (cause === 'execution') this.s.executed = p.seat;
    this.emit('death', this.s.phase === 'night' ? 'st' : 'public', { seat: p.seat, cause });
    if (p.role === 'saint' && cause === 'execution' && this.healthy(p)) return this.win('evil', 'Saint executed');
    if (teamOf(p.role) === 'demon') {
      const sw = this.active('scarletwoman');
      if (sw && aliveBefore >= 5) this.become(sw, p.role);
      else if (cause === 'starpass') {
        const minions = this.alive.filter((x) => teamOf(x.role) === 'minion').map((x) => x.seat);
        if (minions.length) this.become(this.s.players[this.check(await this.st.starpass(this, minions), minions, 'starpass')], 'imp');
      }
    }
    this.checkWin();
  }

  private become(p: Player, role: RoleId): void {
    this.emit('becomes', [p.seat], { seat: p.seat, from: p.role, role });
    p.role = role;
    p.shownRole = role;
  }

  checkWin(): void {
    if (this.s.winner) return;
    if (!this.alive.some((p) => teamOf(p.role) === 'demon')) this.win('good', 'Demon dead');
    else if (this.alive.length <= 2) this.win('evil', 'two players left');
  }

  private win(side: Alignment, reason: string): void {
    if (this.s.winner) return;
    Object.assign(this.s, { winner: side, winReason: reason, phase: 'over' });
    this.emit('gameOver', 'public', { winner: side, reason, roles: this.s.players.map((p) => p.role) });
  }

  // ---------- day ----------
  private dayCheck(): void {
    if (this.s.phase !== 'day') throw new RuleError('not daytime');
    if (this.s.dayOver) throw new RuleError('day is over');
  }

  async nominate(by: number, of: number): Promise<void> {
    this.dayCheck();
    const P = this.s.players;
    if (this.s.open) throw new RuleError('a vote is still open');
    if (!P[by]?.alive) throw new RuleError('only living players nominate');
    if (!P[of]) throw new RuleError('no such player');
    if (this.s.nominators.includes(by)) throw new RuleError('already nominated today');
    if (this.s.nominees.includes(of)) throw new RuleError('already nominated today');
    this.s.nominators.push(by);
    this.s.nominees.push(of);
    this.emit('nomination', 'public', { by, of });
    const v = P[of];
    if (v.role === 'virgin' && !this.s.virginSpent) {
      this.s.virginSpent = true;
      if (v.alive && this.healthy(v) && (await this.registersAs(by, 'townsfolk', 'virgin'))) {
        this.emit('virgin', 'public', { by, of });
        await this.execute(by);
        this.s.dayOver = true;
        return;
      }
    }
    this.s.open = { by, of };
  }

  /** Close the open nomination. voters: every seat raising a hand. */
  vote(voters: number[]): void {
    this.dayCheck();
    const P = this.s.players;
    if (!this.s.open) throw new RuleError('no open nomination');
    if (new Set(voters).size !== voters.length) throw new RuleError('duplicate voter');
    for (const v of voters) {
      const p = P[v];
      if (!p) throw new RuleError('no such player');
      if (!p.alive && !p.ghostVote) throw new RuleError(`${v} has no ghost vote left`);
      if (p.role === 'butler' && p.alive && this.healthy(p) && this.s.master !== null && !voters.includes(this.s.master)) throw new RuleError('Butler may only vote with their master');
    }
    for (const v of voters) if (!P[v].alive) P[v].ghostVote = false;
    const { of } = this.s.open;
    this.s.votes.push({ of, count: voters.length, voters });
    this.emit('vote', 'public', { of, count: voters.length, voters });
    this.s.open = null;
  }

  async slay(by: number, target: number): Promise<void> {
    this.dayCheck();
    const P = this.s.players;
    if (!P[by]?.alive || !P[target]) throw new RuleError('bad slay');
    this.emit('slayClaim', 'public', { by, target });
    const p = P[by];
    if (this.ability(p) !== 'slayer' || this.s.shotUsed.includes(by)) return this.emit('slayResult', 'public', { by, target, died: false });
    this.s.shotUsed.push(by);
    const hit = this.healthy(p) && P[target].alive && (await this.registersAs(target, 'demon', 'slayer'));
    this.emit('slayResult', 'public', { by, target, died: hit });
    if (hit) await this.die(P[target], 'slayer');
  }

  /** Who the votes so far would execute at day end, or null. */
  pendingExecution(): number | null {
    if (this.s.executionDone) return null;
    const need = Math.ceil(this.alive.length / 2);
    const top = Math.max(0, ...this.s.votes.map((v) => v.count));
    const leaders = this.s.votes.filter((v) => v.count === top);
    return top >= need && leaders.length === 1 ? leaders[0].of : null;
  }

  /** The storyteller's ruling on a mad player today (call before endDay). Returns true if they were executed. */
  async madVerdict(seat: number, broke: boolean): Promise<boolean> {
    this.dayCheck();
    const ms = this.madToday().filter((m) => m.seat === seat);
    if (!ms.length) throw new RuleError(`seat ${seat} is not mad today`);
    const p = this.s.players[seat];
    if (!broke) {
      if (ms.some((m) => m.kind === 'pixie') && !this.s.pixieOk.includes(seat)) this.s.pixieOk.push(seat);
      return false;
    }
    const punish = ms.some((m) => m.kind === 'cerenovus' || (m.kind === 'mutant' && this.healthy(p)));
    if (!punish || this.s.executionDone || this.pendingExecution() !== null) return false;
    this.emit('madExecution', 'public', { seat });
    await this.execute(seat);
    this.s.dayOver = true;
    return true;
  }

  /** Moonchild: publicly choose a living player after learning they died. */
  moonchildPick(seat: number, target: number): void {
    const m = this.s.moonchild.find((x) => x.seat === seat && x.target === null);
    if (!m) throw new RuleError('no Moonchild choice pending');
    if (target === seat || !this.s.players[target]?.alive) throw new RuleError('Moonchild must choose another living player');
    m.target = target;
    this.emit('moonchildPick', 'public', { seat, target });
  }

  /** Artist: once per game, a private yes/no question. null if they can't ask. */
  async artistAsk(seat: number, question: string): Promise<boolean | null> {
    this.dayCheck();
    const p = this.s.players[seat];
    if (!p?.alive || this.ability(p) !== 'artist' || this.s.spent.includes(`artist:${seat}`)) return null;
    this.s.spent.push(`artist:${seat}`);
    const req = { seat, question, impaired: !this.healthy(p), vortox: this.healthy(p) && this.vortox };
    const yes = this.st.artist ? !!(await this.st.artist(this, req)) : this.random() < 0.5;
    this.emit('info', [seat], { seat, role: 'artist', info: { yes }, question });
    if (req.impaired || req.vortox) this.emit('impairedInfo', 'st', { seat, role: 'artist', info: { yes }, question, vortox: req.vortox });
    return yes;
  }

  /** Tally votes, execute, check the Mayor and Vortox. Call night() next. */
  async endDay(): Promise<void> {
    if (this.s.phase !== 'day') throw new RuleError('not daytime');
    if (this.s.open) throw new RuleError('a vote is still open');
    const x = this.pendingExecution();
    if (x !== null) await this.execute(x);
    if (this.s.winner) return;
    this.s.dayOver = true;
    if (!this.s.executionDone && this.vortox) return this.win('evil', 'Vortox: no execution');
    if (!this.s.executionDone && this.alive.length === 3 && this.active('mayor')) return this.win('good', 'Mayor: 3 alive, no execution');
    this.emit('dayEnd', 'public', { executed: this.s.executed });
  }

  private async execute(seat: number): Promise<void> {
    this.s.executionDone = true;
    this.emit('execution', 'public', { seat });
    await this.die(this.s.players[seat], 'execution');
  }
}
