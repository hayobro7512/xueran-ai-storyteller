// Headless Trouble Brewing rules engine. Plain code enforces the rules; every storyteller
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
}

// pair: washerwoman/librarian/investigator ({players: [], role: null} = "zero in play")
// count: chef/empath; yes: fortune teller; role: undertaker/ravenkeeper
export type Info =
  | { players: number[]; role: RoleId | null }
  | { count: number }
  | { yes: boolean }
  | { role: RoleId };

export interface InfoRequest {
  seat: number;
  role: RoleId; // ability being used (the Drunk's shown role)
  impaired: boolean; // drunk or poisoned: any well-formed Info is legal
  truthful: Info[]; // every legal answer for a sober, healthy player (includes Recluse/Spy registrations)
  targets?: number[]; // fortune teller / ravenkeeper picks
}

export type ChoiceKind = 'poisoner' | 'monk' | 'imp' | 'fortuneteller' | 'butler' | 'ravenkeeper';
export interface ChoiceRequest { seat: number; kind: ChoiceKind; count: number; options: number[] }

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
}

export interface Agents { choose(g: Game, req: ChoiceRequest): M<number[]> }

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

export function validateRoles(roles: RoleId[], script: Script = TROUBLE_BREWING): void {
  const n = roles.length;
  const dist = DISTRIBUTION[n];
  if (!dist) throw new RuleError(`player count ${n} not in 5-15`);
  if (new Set(roles).size !== n) throw new RuleError('duplicate role');
  for (const x of roles) if (!ROLES[x] || !script.roles.includes(x)) throw new RuleError(`role ${x} not on script ${script.name}`);
  const [t, o, m, d] = dist;
  const baron = roles.includes('baron') ? 2 : 0;
  const want: Record<Team, number> = { townsfolk: t - baron, outsider: o + baron, minion: m, demon: d };
  for (const team of Object.keys(want) as Team[]) {
    const got = roles.filter((x) => teamOf(x) === team).length;
    if (got !== want[team]) throw new RuleError(`${n} players need ${want[team]} ${team}, got ${got}`);
  }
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
      open: null, votes: [], executionDone: false, executed: null, dayOver: false, winner: null, winReason: null, log: [],
    }, st, agents);
    const roles = opts.roles ?? (await st.setup?.(g, n)) ?? g.randomRoles(n);
    validateRoles(roles, g.s.script);
    g.s.players = roles.map((role, seat) => ({
      seat, name: opts.names[seat], role, shownRole: role, alive: true, ghostVote: true,
      alignment: ['minion', 'demon'].includes(teamOf(role)) ? 'evil' : 'good',
    }));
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
    const [t, o, m] = DISTRIBUTION[n];
    const minions = this.shuffle(roleIds('minion', this.s.script)).slice(0, m);
    const baron = minions.includes('baron') ? 2 : 0;
    return this.shuffle([
      'imp', ...minions,
      ...this.shuffle(roleIds('outsider', this.s.script)).slice(0, o + baron),
      ...this.shuffle(roleIds('townsfolk', this.s.script)).slice(0, t - baron),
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
  ability(p: Player): RoleId { return p.role === 'drunk' ? p.shownRole : p.role; }
  poisoned(p: Player): boolean {
    return this.s.poisoned === p.seat && this.s.players.some((q) => q.role === 'poisoner' && q.alive);
  }
  healthy(p: Player): boolean { return p.role !== 'drunk' && !this.poisoned(p); }
  /** Live, working copy of a role's ability. */
  active(role: RoleId): Player | undefined {
    return this.s.players.find((p) => p.role === role && p.alive && this.healthy(p));
  }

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

  async ask(seat: number, kind: ChoiceKind, count: number, options: number[]): Promise<number[]> {
    const got = await this.agents.choose(this, { seat, kind, count, options });
    if (got.length !== count || new Set(got).size !== count) throw new RuleError(`${kind}: need ${count} distinct picks`);
    got.forEach((x) => this.check(x, options, kind));
    this.emit('choice', 'st', { seat, kind, targets: got });
    return got;
  }

  async inform(p: Player, truthful: Info[], targets?: number[]): Promise<void> {
    const impaired = !this.healthy(p);
    const role = this.ability(p);
    const info = await this.st.info(this, { seat: p.seat, role, impaired, truthful, targets });
    if (!impaired && !truthful.some((t) => key(t) === key(info))) throw new RuleError(`${role}: info ${key(info)} is false for a healthy player`);
    this.emit('info', [p.seat], { seat: p.seat, role, info, targets });
    if (impaired) this.emit('impairedInfo', 'st', { seat: p.seat, role, info, truthful });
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
    Object.assign(this.s, { phase: 'day', nominators: [], nominees: [], open: null, votes: [], executionDone: false, executed: null, dayOver: false });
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
        await this.inform(p, this.roleInfo(t), [t]);
      }
      return;
    }
    for (const p of P.filter((q) => q.alive && this.ability(q) === step)) {
      const others = all.filter((x) => x !== p.seat);
      switch (step) {
        case 'poisoner': { const [t] = await this.ask(p.seat, 'poisoner', 1, all); if (this.healthy(p)) this.s.poisoned = t; break; }
        case 'monk': { const [t] = await this.ask(p.seat, 'monk', 1, others); if (this.healthy(p)) this.s.protected = t; break; }
        case 'butler': { const [t] = await this.ask(p.seat, 'butler', 1, others); this.s.master = t; break; }
        case 'imp': { const [t] = await this.ask(p.seat, 'imp', 1, all); if (this.healthy(p)) await this.demonKill(p, t); break; }
        case 'washerwoman': await this.inform(p, this.pairInfo(p.seat, 'townsfolk')); break;
        case 'librarian': await this.inform(p, this.pairInfo(p.seat, 'outsider')); break;
        case 'investigator': await this.inform(p, this.pairInfo(p.seat, 'minion')); break;
        case 'chef': await this.inform(p, this.countInfo((al) => all.filter((i) => al[i] === 'evil' && al[(i + 1) % n] === 'evil').length)); break;
        case 'empath': { const nb = this.neighbors(p.seat); await this.inform(p, this.countInfo((al) => nb.filter((i) => al[i] === 'evil').length)); break; }
        case 'fortuneteller': {
          const ts = await this.ask(p.seat, 'fortuneteller', 2, all);
          const demonish = (x: number) => x === this.s.redHerring || this.regs(P[x]).some((r) => teamOf(r.role) === 'demon');
          const plain = (x: number) => x !== this.s.redHerring && this.regs(P[x]).some((r) => teamOf(r.role) !== 'demon');
          const truthful: Info[] = [];
          if (ts.some(demonish)) truthful.push({ yes: true });
          if (ts.every(plain)) truthful.push({ yes: false });
          await this.inform(p, truthful, ts);
          break;
        }
        case 'undertaker': if (this.s.executed !== null) await this.inform(p, this.roleInfo(this.s.executed), [this.s.executed]); break;
        case 'spy': this.emit('grimoire', [p.seat], { players: P.map((q) => ({ ...q })), poisoned: this.s.poisoned, protected: this.s.protected, redHerring: this.s.redHerring, bluffs: this.s.bluffs }); break;
      }
    }
  }

  private async demonKill(imp: Player, t: number): Promise<void> {
    const P = this.s.players;
    if (t === imp.seat) return this.die(imp, 'starpass');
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
  }

  // ---------- deaths & wins ----------
  private async die(p: Player, cause: 'demon' | 'starpass' | 'execution' | 'slayer'): Promise<void> {
    if (!p.alive) return;
    const aliveBefore = this.alive.length;
    p.alive = false;
    if (this.s.phase === 'night') this.s.diedTonight.push(p.seat);
    if (cause === 'execution') this.s.executed = p.seat;
    this.emit('death', this.s.phase === 'night' ? 'st' : 'public', { seat: p.seat, cause });
    if (p.role === 'saint' && cause === 'execution' && this.healthy(p)) return this.win('evil', 'Saint executed');
    if (teamOf(p.role) === 'demon') {
      const sw = this.active('scarletwoman');
      if (sw && aliveBefore >= 5) this.become(sw, 'imp');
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

  /** Tally votes, execute, check the Mayor. Call night() next. */
  async endDay(): Promise<void> {
    if (this.s.phase !== 'day') throw new RuleError('not daytime');
    if (this.s.open) throw new RuleError('a vote is still open');
    if (!this.s.executionDone) {
      const need = Math.ceil(this.alive.length / 2);
      const top = Math.max(0, ...this.s.votes.map((v) => v.count));
      const leaders = this.s.votes.filter((v) => v.count === top);
      if (top >= need && leaders.length === 1) await this.execute(leaders[0].of);
    }
    if (this.s.winner) return;
    this.s.dayOver = true;
    if (!this.s.executionDone && this.alive.length === 3 && this.active('mayor')) return this.win('good', 'Mayor: 3 alive, no execution');
    this.emit('dayEnd', 'public', { executed: this.s.executed });
  }

  private async execute(seat: number): Promise<void> {
    this.s.executionDone = true;
    this.emit('execution', 'public', { seat });
    await this.die(this.s.players[seat], 'execution');
  }
}
