// Balance score + rule-based storyteller (no LLM). Follows research/storyteller.md:
// help the weaker side only through legal choices; taper help to evil as the game goes on;
// healthy players always get true info; the lever is drunk/poisoned info, registration, Mayor bounce.
import { ROLES, roleIds, type Game, type Info, type InfoRequest, type Player, type Storyteller } from '../../engine/src/index.ts';

export type Help = 'good' | 'evil' | 'none';
export interface Balance { edge: number; push: number; help: Help; why: string }

// Defaults from dwarkeshsp/clocktower state.POLICY (MIT). The balance meter shifts them:
// push > 0 means good is ahead, so choices lean evil; push < 0 leans good.
export const POLICY = {
  poisonedFalse: 0.8, // impaired player's info is false (else true)
  falseVouchEvil: 0.7, // a lying Washerwoman's pair includes an evil player
  misregister: 0.5, // healthy info uses a Recluse/Spy misregistration when one is available
  recluseSlain: 0.2, // the Slayer's shot kills the Recluse
  spyVirgin: 0.2, // the Spy registers as Townsfolk to the Virgin (and dies)
  mayorBounce: 0.5, // someone else dies instead of the Mayor
  drunkInfoWeight: 3, // the Drunk thinks they are an info role, 3x as likely as another role
  shift: 0.3, // how far a full push (+-1) moves each weight
};
const w = (base: number, push: number) => Math.max(0.02, Math.min(0.98, base + POLICY.shift * push));

const INFO = ['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'undertaker', 'ravenkeeper'];
const evilP = (p: Player) => p.alignment === 'evil';
const clamp = (x: number) => Math.max(-1, Math.min(1, x));

/**
 * edge > 0: good is ahead. Mix of (a) evil's share of the living vs at start, (b) healthy info roles
 * still alive, (c) how close the town came to executing the demon lately.
 * ponytail: hand-tuned weights; tune thresholds with self-play once real (LLM) players exist.
 */
export function balance(g: Game): Balance { return balanceOf(g); }
function balanceOf(g: Game): Balance {
  const P = g.s.players;
  const start = P.filter(evilP).length / P.length;
  const alive = g.alive;
  const now = alive.filter(evilP).length / Math.max(1, alive.length);
  const share = clamp((start - now) / start); // evil thinning out -> good ahead
  const infoStart = P.filter((p) => INFO.includes(g.ability(p))).length || 1;
  const infoAlive = alive.filter((p) => INFO.includes(p.role)).length / infoStart - 0.5;
  const demon = P.find((p) => ROLES[p.role].team === 'demon');
  const need = Math.ceil(alive.length / 2);
  const recent = g.s.log.filter((e) => e.type === 'vote' && e.day >= g.s.day - 1 && e.of === demon?.seat);
  const heat = Math.max(0, ...recent.map((e) => (e.count as number) / need)); // >=1 means nearly executed
  const edge = clamp(0.6 * share + 0.3 * infoAlive + 0.3 * Math.min(1, heat));
  // taper: after day 3, evil only gets help if clearly behind
  const evilBar = g.s.day <= 3 ? 0.25 : 0.5;
  const help: Help = edge > evilBar ? 'evil' : edge < -0.1 ? 'good' : 'none';
  const push = edge > 0 && g.s.day > 3 ? edge / 2 : edge; // taper help to evil
  return { edge: +edge.toFixed(2), push: +push.toFixed(2), help, why: `evil share ${(start * 100).toFixed(0)}%->${(now * 100).toFixed(0)}%, info alive ${(infoAlive + 0.5).toFixed(2)}, demon vote heat ${heat.toFixed(2)}, day ${g.s.day}` };
}

// ---------- info helpers ----------
const sameInfo = (a: Info, b: Info) => JSON.stringify(a) === JSON.stringify(b);

/** The answer you'd give if Recluse/Spy registered as themselves (the "plain truth"). Trouble Brewing info roles only. */
export function plainTruth(g: Game, req: InfoRequest): Info | undefined {
  if (!INFO.includes(req.role)) return undefined;
  const P = g.s.players;
  return req.truthful.find((o) => {
    if ('players' in o) return o.role === null ? true : o.players.some((s) => P[s].role === o.role);
    if ('role' in o) return P[req.targets![0]].role === o.role;
    if ('yes' in o) return o.yes === (req.targets!.some((t) => ROLES[P[t].role].team === 'demon' || t === g.s.redHerring));
    if ('count' in o) return o.count === trueCount(g, req);
    return false;
  });
}

function trueCount(g: Game, req: InfoRequest): number {
  const P = g.s.players;
  const n = P.length;
  if (req.role === 'chef') return P.filter((p, i) => evilP(p) && evilP(P[(i + 1) % n])).length;
  return g.neighbors(req.seat).filter((s) => evilP(P[s])).length;
}

/** A plausible lie that hurts good (for drunk/poisoned players when evil gets help, or by default). */
export function harmfulLie(g: Game, req: InfoRequest): Info {
  const P = g.s.players;
  const others = P.filter((p) => p.seat !== req.seat);
  const good = others.filter((p) => !evilP(p) && p.alive);
  const evil = others.filter(evilP);
  const two = (a: Player, pool: Player[]) => [a.seat, g.pick(pool.filter((p) => p.seat !== a.seat)).seat].sort((x, y) => x - y);
  const bluff = g.s.bluffs.find((b) => ROLES[b].team === 'townsfolk') ?? g.pick(roleIds('townsfolk', g.s.script));
  switch (req.role) {
    case 'washerwoman': return { players: two(g.pick(g.random() < POLICY.falseVouchEvil ? evil : others), others), role: bluff }; // usually vouch for an evil player
    case 'librarian': return { players: two(g.pick(good.length ? good : others), others), role: g.pick(roleIds('outsider', g.s.script)) };
    case 'investigator': return { players: two(g.pick(good.length ? good : others), good.length > 1 ? good : others), role: g.pick(roleIds('minion', g.s.script)) }; // frame good
    case 'chef': case 'empath': {
      const t = trueCount(g, req);
      const max = req.role === 'empath' ? 2 : Math.max(2, t + 1);
      return { count: g.pick([...Array(max + 1).keys()].filter((c) => c !== t)) };
    }
    case 'fortuneteller': {
      const real = req.targets!.some((t) => ROLES[P[t].role].team === 'demon');
      return { yes: !real }; // hide the demon, or cast doubt on two good players
    }
    case 'undertaker': case 'ravenkeeper': {
      const t = P[req.targets![0]];
      return { role: evilP(t) ? bluff : g.pick(roleIds('minion', g.s.script)) };
    }
    default: { // ponytail: no tailored lie for 江城·决 roles yet; any legal false answer
      const lies = req.legal.filter((x) => !req.truthful.some((t) => sameInfo(t, x)));
      return g.pick(lies.length ? lies : req.legal);
    }
  }
}

// ---------- the rule storyteller ----------
export interface Decision { hook: string; seat?: number; answer: unknown; reason: string; by: 'rules' | 'llm' }

export function ruleStoryteller(decisions: Decision[] = [], force?: Help): Storyteller {
  const balance = (g: Game): Balance => (force ? { edge: 0, push: { good: -1, none: 0, evil: 1 }[force], help: force, why: 'forced' } : balanceOf(g));
  const note = (d: Omit<Decision, 'by'>) => decisions.push({ ...d, by: 'rules' });
  return {
    drunkRole: (g, seat, options) => {
      const r = g.pick(options.flatMap((x) => Array(INFO.includes(x) ? POLICY.drunkInfoWeight : 1).fill(x)));
      note({ hook: 'drunkRole', seat, answer: r, reason: 'info role: lies stay plausible' });
      return r;
    },
    redHerring: (g, options) => {
      const P = g.s.players;
      const pool = options.filter((s) => !INFO.includes(P[s].role) && P[s].role !== 'fortuneteller');
      const r = g.pick(pool.length ? pool : options);
      note({ hook: 'redHerring', answer: r, reason: 'non-info good player keeps the FT busy' });
      return r;
    },
    bluffs: (g, options) => {
      const info = g.shuffle(options.filter((r) => INFO.includes(r)));
      const rest = g.shuffle(options.filter((r) => !info.includes(r)));
      const b = [...info.slice(0, 2), ...rest, ...info.slice(2)].slice(0, 3);
      note({ hook: 'bluffs', answer: b, reason: 'two claimable info roles + one other' });
      return b;
    },
    info: (g, req) => {
      const bal = balance(g);
      const truth = plainTruth(g, req) ?? req.truthful[0];
      const legal = (x: Info) => req.legal.some((o) => sameInfo(o, x));
      const vortox = !req.impaired && !legal(truth); // Townsfolk under the Vortox must get false info
      let a: Info;
      const mis = req.truthful.filter((o) => !sameInfo(o, truth));
      if (vortox) a = harmfulLie(g, req);
      else if (req.impaired) a = g.random() < w(POLICY.poisonedFalse, bal.push) ? harmfulLie(g, req) : truth;
      else a = mis.length && g.random() < w(POLICY.misregister, bal.push) ? g.pick(mis) : truth;
      let why = `${req.role}${req.impaired ? ' (impaired)' : vortox ? ' (Vortox)' : ''}, push ${bal.push}`;
      if (!legal(a)) {
        const t = req.legal.filter((o) => req.truthful.some((x) => sameInfo(x, o)));
        a = g.pick(t.length ? t : req.legal);
        why += '; lie was not legal, picked a legal answer';
      }
      note({ hook: 'info', seat: req.seat, answer: a, reason: why });
      return a;
    },
    registers: (g, q) => {
      // true = the Recluse dies to the Slayer (bad for good) / the Spy dies to the Virgin (good for good)
      const helpsGood = q.by === 'virgin';
      const bal = balance(g);
      const r = g.random() < (helpsGood ? w(POLICY.spyVirgin, -bal.push) : w(POLICY.recluseSlain, bal.push));
      note({ hook: 'registers', seat: q.seat, answer: r, reason: `${q.by} on ${g.s.players[q.seat].role}, push ${bal.push}` });
      return r;
    },
    mayorBounce: (g, mayor, options) => {
      const bal = balance(g);
      const P = g.s.players;
      let r: number | null = null;
      if (g.random() < POLICY.mayorBounce) {
        const minion = options.find((s) => ROLES[P[s].role].team === 'minion');
        r = bal.push < -0.1 && minion !== undefined ? minion : g.pick(options.filter((s) => !evilP(P[s]))) ?? null;
      }
      note({ hook: 'mayorBounce', seat: mayor, answer: r, reason: `push ${bal.push}` });
      return r;
    },
    starpass: (g, minions) => {
      const r = g.pick(minions);
      note({ hook: 'starpass', answer: r, reason: 'random minion' });
      return r;
    },
  };
}
