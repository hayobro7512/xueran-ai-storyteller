// AI fill-in players. Implements the engine's Agents (night picks) and drives the day
// (talk, claims, nominations, votes) for any set of AI seats. Humans' seats are simply not in `seats`.
import { Game, type Agents, type ChoiceRequest, type GameEvent, type Info } from '../engine/src/game.ts';
import { ROLES } from '../engine/src/roles.ts';
import { Llm } from './llm.ts';
import { TIPS, roleLine, system, teamName } from './tips.ts';

interface Mem { notes: string[]; suspicion: Record<string, number>; plan: string; picks: string[] }
export interface Chat { day: number; seat: number; text: string; kind: 'say' | 'accuse' | 'defend' | 'vote' | 'dead' }

const ROLE_BY_NAME = Object.fromEntries(Object.values(ROLES).flatMap((r) => [[r.name.toLowerCase(), r.id], [r.id, r.id], [r.zh, r.id]]));
const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
const overlap = (a: string, b: string) => { const x = words(a), y = words(b); let k = 0; x.forEach((w) => y.has(w) && k++); return k / Math.max(1, Math.min(x.size, y.size)); };

export class AIPlayers implements Agents {
  chat: Chat[] = [];
  claims = new Map<number, { role: string; day: number }>();
  mem = new Map<number, Mem>();
  transcript: string[] = [];
  nominationsPerDay = 2;
  talkRounds = 2;
  onChat: ((seat: number, text: string, kind: Chat['kind']) => void) | null = null; // web: show lines on the table screen

  seats: number[];
  llm: Llm;
  lang: 'en' | 'zh';
  constructor(seats: number[], llm: Llm, lang: 'en' | 'zh' = 'en') {
    this.seats = seats;
    this.llm = llm;
    this.lang = lang;
  }

  private m(seat: number): Mem {
    if (!this.mem.has(seat)) this.mem.set(seat, { notes: [], suspicion: {}, plan: '', picks: [] });
    return this.mem.get(seat)!;
  }
  private log(s: string) { this.transcript.push(s); }

  // ---------- what a seat knows ----------
  private nm(g: Game, i: number) { return g.s.players[i].name; }
  private fmtInfo(g: Game, e: GameEvent): string {
    const info = e.info as any, role = ROLES[e.role as string].name;
    const t = (e.targets as number[] | undefined)?.map((x) => this.nm(g, x)).join(' & ');
    if ('players' in info) return info.role ? `${role}: either ${this.nm(g, info.players[0])} or ${this.nm(g, info.players[1])} is the ${ROLES[info.role].name}.` : `${role}: zero such players in play.`;
    if ('count' in info) return `${role}: count = ${info.count}.`;
    if ('yes' in info) return `${role}: you chose ${t}: ${info.yes ? 'YES, one is the Demon' : 'NO'}.`;
    return `${role}${t ? ` (chose ${t})` : ''}: the character is ${ROLES[info.role].name}.`;
  }

  private known(g: Game, seat: number): string {
    const out: string[] = [];
    for (const e of g.view(seat)) {
      if (e.vis === 'public') continue;
      if (e.type === 'info') out.push(`Night ${e.day || 1} info — ${this.fmtInfo(g, e)}`);
      else if (e.type === 'evilInfo') {
        const ms = (e.minions as number[] | undefined)?.map((x) => this.nm(g, x)).join(', ');
        out.push(e.demon !== undefined ? `Your Demon is ${this.nm(g, e.demon as number)}; Minions: ${ms}.` : `Your Minions: ${ms}. Not-in-play bluffs: ${(e.bluffs as string[]).map((r) => ROLES[r].name).join(', ')}.`);
      } else if (e.type === 'grimoire') out.push(`Grimoire seen: ${(e.players as any[]).map((p) => `${p.name}=${ROLES[p.role].name}`).join(', ')}.`);
      else if (e.type === 'becomes') out.push(`You became the ${ROLES[e.role as string].name}.`);
    }
    return out.join('\n') || 'none';
  }

  private publicHistory(g: Game, seat: number): string {
    const out: string[] = [];
    for (const e of g.view(seat)) {
      if (e.vis !== 'public') continue;
      const n = (k: string) => this.nm(g, e[k] as number);
      if (e.type === 'dawn') { const d = e.deaths as number[]; out.push(`Dawn ${e.day}: ${d.length ? d.map((x) => this.nm(g, x)).join(', ') + ' died in the night' : 'nobody died'}.`); }
      else if (e.type === 'nomination') out.push(`Day ${e.day}: ${n('by')} nominated ${n('of')}.`);
      else if (e.type === 'vote') out.push(`Day ${e.day}: ${n('of')} got ${e.count} votes (${(e.voters as number[]).map((x) => this.nm(g, x)).join(', ') || 'none'}).`);
      else if (e.type === 'execution') out.push(`Day ${e.day}: ${n('seat')} was executed.`);
      else if (e.type === 'virgin') out.push(`Day ${e.day}: ${n('of')} was the Virgin; ${n('by')} was executed instantly.`);
      else if (e.type === 'slayResult') out.push(`Day ${e.day}: ${n('by')} shot ${n('target')}: ${e.died ? 'they died' : 'nothing happened'}.`);
    }
    return out.join('\n') || 'nothing yet';
  }

  private claimTable(g: Game): string {
    const byRole = new Map<string, string[]>();
    for (const [s, c] of this.claims) byRole.set(c.role, [...(byRole.get(c.role) ?? []), this.nm(g, s)]);
    const lines = [...this.claims].map(([s, c]) => `${this.nm(g, s)}: ${ROLES[c.role].name} (day ${c.day})`);
    const dup = [...byRole].filter(([, v]) => v.length > 1).map(([r, v]) => `CONFLICT: ${v.join(' and ')} both claim ${ROLES[r].name}`);
    return [...lines, ...dup].join('\n') || 'no claims yet';
  }

  private ctx(g: Game, seat: number, extra: string): string {
    const p = g.s.players[seat], mem = this.m(seat);
    const roster = g.s.players.map((q) => `${q.name}${q.alive ? '' : q.ghostVote ? ' (dead, ghost vote left)' : ' (dead)'}`).join(', ');
    const today = this.chat.filter((c) => c.day === g.s.day).map((c) => `${c.seat < 0 ? 'someone at the table' : this.nm(g, c.seat)}: ${c.text}`).join('\n') || '(quiet so far)';
    const sus = Object.entries(mem.suspicion).map(([k, v]) => `${k}=${v}`).join(', ') || 'none yet';
    return `You are ${p.name} (seat order clockwise: ${roster}).
Your character: ${roleLine(p.shownRole)}  Team: ${teamName(ROLES[p.role].team)}.
Tip: ${TIPS[p.shownRole] ?? ''}${p.role !== p.shownRole && p.role === 'drunk' ? '' : ''}
${mem.plan ? `TEAM PLAN (evil): ${mem.plan}\n` : ''}Private knowledge:
${this.known(g, seat)}
${mem.picks.length ? `Your own night picks: ${mem.picks.join('; ')}\n` : ''}Public history:
${this.publicHistory(g, seat)}
Public claims so far (cross-check them):
${this.claimTable(g)}
Your notes from earlier days:
${mem.notes.join('\n') || '(none)'}
Your current suspicion (0-100 evil): ${sus}
Today (day ${g.s.day}) conversation so far:
${today}

${extra}`;
  }

  // ---------- night (Agents) ----------
  async choose(g: Game, req: ChoiceRequest): Promise<number[]> {
    const fallback = () => g.shuffle(req.options.filter((x) => g.s.players[x].alive)).slice(0, req.count);
    if (!this.seats.includes(req.seat)) return fallback();
    const names = req.options.map((x) => this.nm(g, x));
    const want = req.kind === 'imp' ? 'Choose who to kill tonight (avoid an obvious pattern; picking yourself passes the Imp to a Minion).'
      : req.kind === 'poisoner' ? 'Choose who to poison (the information role you most want to mislead).'
      : req.kind === 'monk' ? 'Choose who to protect from the Demon tonight.'
      : req.kind === 'fortuneteller' ? 'Choose 2 players to check for the Demon.'
      : req.kind === 'butler' ? 'Choose your master.' : 'Choose the player whose character you want to learn.';
    const r = await this.llm.json(system(g.s.players.length, this.lang), this.ctx(g, req.seat, `NIGHT ${g.s.day}. ${want}\nOptions: ${names.join(', ')}. Pick exactly ${req.count}.\nJSON: {"think":"<=40 words","targets":["Name",...]}`), 600);
    const picks = ((r?.targets as string[] | undefined) ?? []).map((x) => g.s.players.findIndex((p) => p.name === x)).filter((x) => req.options.includes(x));
    const uniq = [...new Set(picks)];
    const got = uniq.length === req.count ? uniq : fallback();
    if (uniq.length !== req.count) this.log(`[${this.nm(g, req.seat)}] bad night pick, random fallback`);
    this.m(req.seat).picks.push(`night ${g.s.day} ${req.kind}: ${got.map((x) => this.nm(g, x)).join(' & ')}`);
    this.log(`[night ${g.s.day}] ${this.nm(g, req.seat)} ${req.kind} → ${got.map((x) => this.nm(g, x)).join(', ')} (${r?.think ?? ''})`);
    return got;
  }

  /** Evil team plans one consistent bluff. Call once after night 1 (needs 7+ players for evilInfo). */
  async planEvil(g: Game): Promise<void> {
    const P = g.s.players;
    const demon = P.find((p) => p.role === 'imp');
    if (!demon || !this.seats.includes(demon.seat)) return;
    const evil = P.filter((p) => p.alignment === 'evil');
    const bluffs = g.s.bluffs.length ? g.s.bluffs : Object.values(ROLES).filter((r) => r.team === 'townsfolk' && !P.some((p) => p.role === r.id)).map((r) => r.id).slice(0, 3);
    const r = await this.llm.json(system(P.length, this.lang), this.ctx(g, demon.seat,
      `You are the Demon. Make ONE plan for your team. Evil: ${evil.map((p) => `${p.name}(${ROLES[p.role].name})`).join(', ')}. Not-in-play bluff roles: ${bluffs.map((b) => ROLES[b].name).join(', ')}.
Give each evil player a distinct good role to claim (a bluff role or a believable in-play-safe one) with the exact fake night-1 info they will report, which must be consistent with the player count. Also decide who to push for execution and who to avoid killing early.
JSON: {"claims":{"Name":{"role":"Role name","info":"fake info or ''"}},"strategy":"<=40 words"}`), 600);
    const claims = (r?.claims ?? {}) as Record<string, { role: string; info: string }>;
    const used = new Set<string>();
    const lines = evil.map((p) => {
      let c = claims[p.name]; let id = c && ROLE_BY_NAME[String(c.role).toLowerCase()];
      if (!id || used.has(id)) { id = bluffs.find((b) => !used.has(b)) ?? 'washerwoman'; c = { role: ROLES[id].name, info: '' }; }
      used.add(id);
      return `${p.name} claims ${ROLES[id].name}${c.info ? ` with info "${c.info}"` : ''}`;
    });
    const plan = `${lines.join('; ')}. ${r?.strategy ?? ''}`;
    for (const p of evil) if (this.seats.includes(p.seat)) this.m(p.seat).plan = plan;
    this.log(`[evil plan] ${plan}`);
  }

  // ---------- day ----------
  /** A real player's words from the table mic (seat null = speaker unknown), so AI seats can answer them. */
  hear(day: number, seat: number | null, text: string) { this.chat.push({ day, seat: seat ?? -1, text, kind: 'say' }); }

  speak(g: Game, seat: number, text: string, kind: Chat['kind'] = 'say'): boolean {
    text = (text ?? '').trim();
    if (!text) return false;
    if (this.chat.slice(-6).some((c) => c.day === g.s.day && overlap(text, c.text) > 0.7)) { this.log(`[${this.nm(g, seat)}] suppressed echo: ${text}`); return false; }
    this.chat.push({ day: g.s.day, seat, text, kind });
    this.onChat?.(seat, text, kind);
    this.log(`${this.nm(g, seat)}${kind === 'say' ? '' : ' (' + kind + ')'}: ${text}`);
    return true;
  }

  async talk(g: Game, seat: number, round: number) {
    const r = await this.llm.json(system(g.s.players.length, this.lang), this.ctx(g, seat,
      `Day ${g.s.day}, talk round ${round + 1} of ${this.talkRounds}. Speak to the town, or stay silent. If you have information to report (or fake info per your plan), report it once; do not repeat it each round.
JSON: {"think":"<=40 words","say":"","claim":"role name you are publicly claiming, or null","slay":"player name to shoot if you are the Slayer, or null"}`), 700);
    if (!r) return;
    this.log(`  (${this.nm(g, seat)} thinks: ${r.think ?? ''})`);
    const said = this.speak(g, seat, r.say);
    const id = r.claim ? ROLE_BY_NAME[String(r.claim).toLowerCase()] : null;
    if (said && id && !this.claims.has(seat)) this.claims.set(seat, { role: id, day: g.s.day });
    if (said && r.slay && g.ability(g.s.players[seat]) === 'slayer' && !g.s.shotUsed.includes(seat)) {
      const t = g.s.players.findIndex((p) => p.name === r.slay);
      if (t >= 0 && !g.s.winner) await g.slay(seat, t);
    }
  }

  async askVote(g: Game, seat: number, nominee: number, soFar: number[]) {
    const need = Math.ceil(g.alive.length / 2);
    const r = await this.llm.json(system(g.s.players.length, this.lang), this.ctx(g, seat,
      `VOTE on ${this.nm(g, nominee)}. Votes so far: ${soFar.map((x) => this.nm(g, x)).join(', ') || 'none'} (${soFar.length}; ${need} needed to put them on the block). Execution is the town's only way to win. Vote YES only if you believe this player is evil enough, or you have to for your team.
JSON: {"think":"<=30 words","vote":true|false}`), 700);
    return r?.vote === true;
  }

  /** Ask one seat whether to nominate; returns the raw reply (use nomineeOf to read it). */
  async nominationCall(g: Game, seat: number, noms: number) {
    const free = g.s.players.filter((p) => !g.s.nominees.includes(p.seat)).map((p) => p.name);
    const r = await this.llm.json(system(g.s.players.length, this.lang), this.ctx(g, seat,
      `Nominations. ${noms} nominated so far today (max ${this.nominationsPerDay}). If nobody is ever executed the Demon keeps killing and evil wins by attrition, so GOOD should nominate the most suspicious player almost every day (even a weak read beats none); EVIL should nominate to protect itself and frame good players. Nominate only someone you want executed today. Nominatable: ${free.join(', ')}. Use null to pass.
JSON: {"think":"<=30 words","nominate":"Name or null","say":"your accusation, 1-2 sentences"}`), 700);
    this.log(`  (${this.nm(g, seat)} nomination think: ${r ? `${r.nominate} / ${r.think}` : 'NO JSON'})`);
    return r;
  }
  /** Seat index nominated by a nominationCall reply, or -1. */
  nomineeOf(g: Game, r: any): number {
    const t = r?.nominate ? g.s.players.findIndex((p) => p.name === r.nominate) : -1;
    return t < 0 || g.s.nominees.includes(t) ? -1 : t;
  }
  async defend(g: Game, t: number, by: number) {
    const d = await this.llm.json(system(g.s.players.length, this.lang), this.ctx(g, t, `You were nominated by ${this.nm(g, by)}. Defend yourself briefly (your real character stays private unless you choose to claim).\nJSON: {"say":""}`), 700);
    this.speak(g, t, d?.say ?? '', 'defend');
  }

  async day(g: Game): Promise<void> {
    const alive = () => g.shuffle(g.alive.map((p) => p.seat)).filter((s) => this.seats.includes(s));
    for (let r = 0; r < this.talkRounds && !g.s.winner; r++) for (const s of alive()) if (!g.s.winner) await this.talk(g, s, r);
    let noms = 0;
    for (const seat of alive()) {
      if (g.s.winner || g.s.dayOver || noms >= this.nominationsPerDay) break;
      if (!g.s.players[seat].alive || g.s.nominators.includes(seat)) continue;
      const r = await this.nominationCall(g, seat, noms);
      const t = this.nomineeOf(g, r);
      if (t < 0) continue;
      noms++;
      this.speak(g, seat, `${this.lang === 'zh' ? `我提名${this.nm(g, t)}。` : `I nominate ${this.nm(g, t)}.`} ${r.say ?? ''}`, 'accuse');
      await g.nominate(seat, t);
      if (!g.s.open) continue; // Virgin, or day ended
      if (g.s.players[t].alive && this.seats.includes(t)) {
        await this.defend(g, t, seat);
      }
      const order = g.s.players.map((_, i) => (t + 1 + i) % g.s.players.length); // clockwise from nominee's left, nominee last
      const voters: number[] = [];
      for (const v of order) {
        const p = g.s.players[v];
        if (!(p.alive || p.ghostVote)) continue;
        const yes = this.seats.includes(v) ? await this.askVote(g, v, t, voters) : false;
        if (yes) voters.push(v);
      }
      const butler = g.s.players.find((p) => p.role === 'butler' && p.alive);
      const fin = butler && g.s.master !== null && voters.includes(butler.seat) && !voters.includes(g.s.master) ? voters.filter((x) => x !== butler.seat) : voters;
      g.vote(fin);
      this.log(`VOTE on ${this.nm(g, t)}: ${fin.map((x) => this.nm(g, x)).join(', ') || 'none'}`);
    }
    if (!g.s.winner) await g.endDay();
    if (!g.s.winner) await this.summarize(g);
  }

  /** Daily private summary + suspicion table (keeps prompts short, re-weighs claims). */
  async summarize(g: Game): Promise<void> {
    await Promise.all(g.alive.map((p) => p.seat).filter((s) => this.seats.includes(s)).map(async (seat) => {
      const r = await this.llm.json(system(g.s.players.length, this.lang), this.ctx(g, seat,
        `The day is over. Write your private notes for tomorrow (max 70 words: claims you saw, who lied or contradicted, what you must check) and update your suspicion number (0-100 evil) for every other player. Lower it for claims independently confirmed, raise it for contradictions.
JSON: {"notes":"","suspicion":{"Name":50}}`), 700);
      if (!r) return;
      const mem = this.m(seat);
      if (r.notes) mem.notes.push(`Day ${g.s.day}: ${r.notes}`);
      if (r.suspicion) mem.suspicion = Object.fromEntries(Object.entries(r.suspicion).map(([k, v]) => [k, Number(v)]).filter(([k, v]) => g.s.players.some((p) => p.name === k) && Number.isFinite(v as number)));
    }));
  }
}
