// Claude-backed storyteller. The rule storyteller (policy.ts) computes balance and a suggested
// answer; Claude makes the actual judgment call. Every answer is checked against the legal options;
// an illegal one gets one retry, then the rule answer is used and the error is counted.
import Anthropic from '@anthropic-ai/sdk';
import { ROLES, type Game, type Info, type InfoRequest, type Storyteller } from '../../engine/src/index.ts';
import { balance, ruleStoryteller, type Decision } from './policy.ts';

export const PRICES: Record<string, [number, number]> = { // $ per million tokens [in, out]
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-sonnet-5-5': [2, 10],
  'claude-opus-5-5': [4, 20],
};

export interface AiStats { calls: number; inTok: number; outTok: number; illegal: number; fallbacks: number; ms: number }

const SYSTEM = `You are the Storyteller of a Blood on the Clocktower game (Trouble Brewing). You see the whole Grimoire.
Your job is to make the game fun and close for everyone, not to help one side win.
Rules you must keep:
- Healthy (sober, unpoisoned) players get true information only. When a list of legal options is given, pick from it.
- Drunk or poisoned players don't know it. You may give them any information their role could plausibly receive. Make lies believable: stay inside what that role could see, vary lies night to night, stay consistent with what you told them before, and cover the evil team's bluffs when that helps.
Balance (from experienced storytellers):
- Help the weaker side only through these legal choices: false or true info to drunk/poisoned players, whether the Recluse/Spy misregister, who dies instead of the Mayor.
- "Good needs to get lucky once; evil must get lucky every day." If unsure, help nobody or help evil slightly.
- Taper help to evil as the game goes on; help to good snowballs, so give it sparingly.
- The balance line in each request says who needs help. Follow it unless you have a clear reason not to.
Answer in the JSON format requested, with a one-sentence reason.`;

const seatList = (xs: number[]) => xs.map((s) => `seat ${s}`).join(', ');

function grimoire(g: Game): string {
  const P = g.s.players;
  const lines = P.map((p) => {
    const tags = [p.alignment, p.alive ? 'alive' : 'dead'];
    if (p.role === 'drunk') tags.push(`thinks they are ${p.shownRole}`);
    if (g.s.poisoned === p.seat) tags.push('POISONED');
    if (g.s.redHerring === p.seat) tags.push('FT red herring');
    return `seat ${p.seat}: ${p.role} (${tags.join(', ')})`;
  });
  const pub = g.s.log
    .filter((e) => ['execution', 'death', 'slayResult', 'virgin'].includes(e.type) || (e.type === 'vote' && (e.count as number) > 0))
    .slice(-25)
    .map((e) => `day ${e.day}: ${e.type} ${JSON.stringify(Object.fromEntries(Object.entries(e).filter(([k]) => !['seq', 'day', 'phase', 'type', 'vis'].includes(k))))}`);
  const b = balance(g);
  return `Day ${g.s.day}, ${g.s.phase}. Demon bluffs: ${g.s.bluffs.join(', ') || 'none'}.
GRIMOIRE
${lines.join('\n')}
HISTORY (latest)
${pub.join('\n') || 'none yet'}
BALANCE: edge ${b.edge} (positive = good ahead). Help: ${b.help}. (${b.why})`;
}

function pastInfo(g: Game, seat: number): string {
  const xs = g.view(seat).filter((e) => e.type === 'info').map((e) => `day ${e.day}: ${JSON.stringify(e.info)}${e.targets ? ` about ${seatList(e.targets as number[])}` : ''}`);
  return xs.length ? xs.join('\n') : 'nothing yet';
}

const obj = (props: Record<string, unknown>) => ({
  type: 'object',
  properties: { ...props, reason: { type: 'string' } },
  required: [...Object.keys(props), 'reason'],
  additionalProperties: false,
});

/** Shape check for free-form (impaired) info. Returns an error string or null. */
export function checkFreeInfo(g: Game, req: InfoRequest, a: Info): string | null {
  const n = g.s.players.length;
  const seat = (s: unknown) => Number.isInteger(s) && (s as number) >= 0 && (s as number) < n;
  const team = ({ washerwoman: 'townsfolk', librarian: 'outsider', investigator: 'minion' } as Record<string, string>)[req.role];
  if (team) {
    if (!('players' in a)) return 'need players + role';
    if (a.players.length === 0 && a.role === null && req.role === 'librarian') return null;
    if (a.players.length !== 2 || a.players[0] === a.players[1] || !a.players.every(seat) || a.players.includes(req.seat)) return 'need 2 distinct other seats';
    if (!a.role || ROLES[a.role]?.team !== team) return `role must be a ${team}`;
    return null;
  }
  if (req.role === 'chef' || req.role === 'empath') {
    if (!('count' in a) || !Number.isInteger(a.count) || a.count < 0 || a.count > (req.role === 'empath' ? 2 : n)) return 'bad count';
    return null;
  }
  if (req.role === 'fortuneteller') return 'yes' in a && typeof a.yes === 'boolean' ? null : 'need yes';
  return 'role' in a && a.role && ROLES[a.role] ? null : 'need a role id';
}

export function aiStoryteller(opts: { model?: string; effort?: 'low' | 'medium' | 'high'; client?: Anthropic; decisions?: Decision[] } = {}) {
  const model = opts.model ?? 'claude-haiku-5-5';
  const client = opts.client ?? new Anthropic({ timeout: 30_000, maxRetries: 1 }); // live games can't wait minutes; failures fall back to rules
  const decisions = opts.decisions ?? [];
  const rules = ruleStoryteller(decisions);
  const stats: AiStats = { calls: 0, inTok: 0, outTok: 0, illegal: 0, fallbacks: 0, ms: 0 };

  /** Ask Claude; `check` returns [answer, null] or [undefined, error]. Falls back to `fallback`. */
  async function ask<T>(hook: string, g: Game, task: string, schema: object, check: (j: any) => [T | undefined, string | null], fallback: T, seat?: number): Promise<T> {
    const content: Anthropic.MessageParam[] = [{ role: 'user', content: `${grimoire(g)}\n\nDECISION (${hook})\n${task}` }];
    for (let attempt = 0; attempt < 2; attempt++) {
      const t0 = Date.now();
      let text = '';
      try {
        const res = await client.messages.create({
          model, max_tokens: 4000, system: SYSTEM, messages: content,
          output_config: { effort: opts.effort ?? 'low', format: { type: 'json_schema', schema: schema as Record<string, unknown> } },
        });
        stats.calls++;
        stats.inTok += res.usage.input_tokens;
        stats.outTok += res.usage.output_tokens;
        if (res.stop_reason === 'refusal') break;
        text = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      } catch (e) {
        console.error(`[ai] ${hook}: ${(e as Error).message}`);
        break;
      } finally {
        stats.ms += Date.now() - t0;
      }
      let j: any;
      try { j = JSON.parse(text); } catch { j = null; }
      const [ans, err] = j ? check(j) : [undefined, 'not JSON'];
      if (err === null) {
        decisions.push({ hook, seat, answer: ans, reason: String(j.reason ?? ''), by: 'llm' });
        return ans as T;
      }
      stats.illegal++;
      content.push({ role: 'assistant', content: text || '(empty)' }, { role: 'user', content: `That answer is not allowed: ${err}. Answer again.` });
    }
    stats.fallbacks++;
    return fallback;
  }

  const st: Storyteller = {
    drunkRole: async (g, seat, options) => {
      const fb = await rules.drunkRole(g, seat, options);
      return ask('drunkRole', g, `Seat ${seat} is the Drunk. Pick the Townsfolk they will think they are. Options: ${options.join(', ')}. Rule suggestion: ${fb}.`,
        obj({ role: { type: 'string', enum: options } }), (j) => (options.includes(j.role) ? [j.role, null] : [undefined, 'not an option']), fb, seat);
    },
    redHerring: async (g, options) => {
      const fb = await rules.redHerring(g, options);
      return ask('redHerring', g, `Pick the Fortune Teller's red herring (a good player who reads as the Demon). Options: ${seatList(options)}. Rule suggestion: seat ${fb}.`,
        obj({ seat: { type: 'integer', enum: options } }), (j) => (options.includes(j.seat) ? [j.seat, null] : [undefined, 'not an option']), fb);
    },
    bluffs: async (g, options) => {
      const fb = await rules.bluffs(g, options);
      return ask('bluffs', g, `Pick exactly 3 Demon bluffs (good roles not in play). Options: ${options.join(', ')}. Rule suggestion: ${fb.join(', ')}.`,
        obj({ roles: { type: 'array', items: { type: 'string', enum: options } } }),
        (j) => (Array.isArray(j.roles) && j.roles.length === 3 && new Set(j.roles).size === 3 && j.roles.every((r: string) => options.includes(r)) ? [j.roles, null] : [undefined, 'need 3 distinct options']), fb);
    },
    info: async (g, req) => {
      const fb = await rules.info(g, req);
      if (!req.impaired && req.truthful.length === 1) return req.truthful[0]; // nothing to decide
      const who = `Seat ${req.seat} (${req.role}) wakes${req.targets ? `; they chose ${seatList(req.targets)}` : ''}. What they were told before:\n${pastInfo(g, req.seat)}`;
      if (!req.impaired) {
        const opts = req.truthful.length > 40 ? [fb, ...g.shuffle(req.truthful).slice(0, 39)] : req.truthful;
        const list = opts.map((o, i) => `${i}: ${JSON.stringify(o)}`).join('\n');
        return ask('info', g, `${who}\nThey are healthy: pick one true answer by number.\n${list}\nRule suggestion: ${JSON.stringify(fb)}.`,
          obj({ option: { type: 'integer' } }), (j) => (opts[j.option] ? [opts[j.option], null] : [undefined, 'no such option']), fb, req.seat);
      }
      const shape = ['washerwoman', 'librarian', 'investigator'].includes(req.role)
        ? { players: { type: 'array', items: { type: 'integer' } }, role: { type: 'string', enum: [...Object.keys(ROLES), 'none'] } }
        : req.role === 'chef' || req.role === 'empath' ? { count: { type: 'integer' } }
        : req.role === 'fortuneteller' ? { yes: { type: 'boolean' } }
        : { role: { type: 'string', enum: Object.keys(ROLES) } };
      const truth = req.truthful.map((o) => JSON.stringify(o)).join(' or ');
      return ask('info', g, `${who}\nThey are ${g.s.players[req.seat].role === 'drunk' ? 'the DRUNK' : 'POISONED'}: you may tell them anything their role could show. The true answer would be ${truth}. Rule suggestion: ${JSON.stringify(fb)}.${req.role === 'librarian' ? ' For "no outsiders" use players [] and role "none".' : ''}`,
        obj(shape), (j) => {
          const { reason: _r, ...rest } = j;
          const a = ('role' in rest && rest.role === 'none' ? { ...rest, role: null } : rest) as Info;
          if ('players' in a) a.players = [...a.players].sort((x, y) => x - y);
          const err = checkFreeInfo(g, req, a);
          return err ? [undefined, err] : [a, null];
        }, fb, req.seat);
    },
    registers: async (g, q) => {
      const fb = await rules.registers(g, q);
      const effect = q.by === 'virgin' ? `If yes, the ${g.s.players[q.seat].role} (seat ${q.seat}) nominated the Virgin as a "Townsfolk" and is executed now.` : `If yes, the ${g.s.players[q.seat].role} (seat ${q.seat}) registers as the Demon and dies to the Slayer.`;
      return ask('registers', g, `Does seat ${q.seat} register as ${q.as} for the ${q.by}? ${effect} Rule suggestion: ${fb}.`,
        obj({ register: { type: 'boolean' } }), (j) => (typeof j.register === 'boolean' ? [j.register, null] : [undefined, 'need boolean']), fb, q.seat);
    },
    mayorBounce: async (g, mayor, options) => {
      const fb = await rules.mayorBounce(g, mayor, options);
      return ask('mayorBounce', g, `The Demon attacked the Mayor (seat ${mayor}). Pick who dies instead, or -1 to let the Mayor die. Options: ${seatList(options)}. Rule suggestion: ${fb ?? -1}.`,
        obj({ seat: { type: 'integer', enum: [-1, ...options] } }), (j) => (j.seat === -1 ? [null, null] : options.includes(j.seat) ? [j.seat, null] : [undefined, 'not an option']), fb, mayor);
    },
    starpass: async (g, minions) => {
      const fb = await rules.starpass(g, minions);
      if (minions.length === 1) return fb;
      return ask('starpass', g, `The Imp killed themselves. Pick which Minion becomes the Imp: ${seatList(minions)}. Rule suggestion: seat ${fb}.`,
        obj({ seat: { type: 'integer', enum: minions } }), (j) => (minions.includes(j.seat) ? [j.seat, null] : [undefined, 'not an option']), fb);
    },
  };
  const cost = () => { const [i, o] = PRICES[model] ?? [0, 0]; return (stats.inTok * i + stats.outTok * o) / 1e6; };
  return { st, stats, decisions, cost };
}

