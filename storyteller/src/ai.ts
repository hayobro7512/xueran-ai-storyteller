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

export const SYSTEM = `You are the Storyteller of a Blood on the Clocktower game. You see the whole Grimoire.
Your job is to make the game fun and close for everyone, not to help one side win.
Rules you must keep:
- Healthy (sober, unpoisoned) players get true information only. When a list of legal options is given, pick from it.
- When the Vortox is alive, Townsfolk get false information only (the legal list already holds only false answers).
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
    if (g.poisoned(p)) tags.push('POISONED');
    if (g.s.redHerring === p.seat) tags.push('FT red herring');
    if (p.gained) tags.push(`gained ${p.gained}`);
    for (const m of g.s.mad.filter((x) => x.seat === p.seat)) tags.push(m.kind === 'mutant' ? 'must not claim Outsider' : `mad as ${m.as}${m.day ? ` on day ${m.day}` : ''}`);
    return `seat ${p.seat}: ${p.role} (${tags.join(', ')})`;
  });
  const pub = g.s.log
    .filter((e) => ['execution', 'death', 'slayResult', 'virgin'].includes(e.type) || (e.type === 'vote' && (e.count as number) > 0))
    .slice(-25)
    .map((e) => `day ${e.day}: ${e.type} ${JSON.stringify(Object.fromEntries(Object.entries(e).filter(([k]) => !['seq', 'day', 'phase', 'type', 'vis'].includes(k))))}`);
  const b = balance(g);
  return `Script ${g.s.script.name}. Day ${g.s.day}, ${g.s.phase}. Demon bluffs: ${g.s.bluffs.join(', ') || 'none'}.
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
      if (req.legal.length === 1) return req.legal[0]; // nothing to decide
      const same = (a: Info, b: Info) => JSON.stringify(a) === JSON.stringify(b);
      const isTrue = (o: Info) => req.truthful.some((t) => same(t, o));
      let opts = req.legal;
      if (opts.length > 40) { // ponytail: sample big answer sets (impaired pair info can have ~1000)
        const pool = [fb, ...g.shuffle(opts.filter(isTrue)).slice(0, 15), ...g.shuffle(opts.filter((o) => !isTrue(o))).slice(0, 39)];
        opts = pool.filter((o, i) => pool.findIndex((x) => same(x, o)) === i).slice(0, 40);
      }
      const list = opts.map((o, i) => `${i}: ${JSON.stringify(o)}${isTrue(o) ? ' (true)' : ''}`).join('\n');
      const vortox = !req.impaired && !req.legal.some(isTrue);
      const state = req.impaired ? `They are ${g.s.players[req.seat].role === 'drunk' ? 'the DRUNK' : 'POISONED'}: any option is allowed, a believable lie or the truth.`
        : vortox ? 'The Vortox is alive: this Townsfolk must get FALSE info. Pick a believable lie.' : 'They are healthy: pick one true answer.';
      const who = `Seat ${req.seat} (${req.role}) wakes${req.targets ? `; they chose ${seatList(req.targets)}` : ''}. What they were told before:\n${pastInfo(g, req.seat)}`;
      return ask('info', g, `${who}\n${state} Pick by number.\n${list}\nRule suggestion: ${JSON.stringify(fb)}.`,
        obj({ option: { type: 'integer' } }), (j) => (opts[j.option] ? [opts[j.option], null] : [undefined, 'no such option']), fb, req.seat);
    },
    artist: async (g, q) => {
      const fb = g.random() < 0.5; // ponytail: no rule engine for free-form questions; only the LLM answers them properly
      const how = q.impaired ? 'They are drunk/poisoned: answer either way.' : q.vortox ? 'The Vortox is alive: answer FALSELY.' : 'They are healthy: answer truthfully from the Grimoire.';
      return ask('artist', g, `The Artist (seat ${q.seat}) privately asks: "${q.question}". ${how} If the question has no clear yes/no answer, pick the more helpful-to-the-game one.`,
        obj({ yes: { type: 'boolean' } }), (j) => (typeof j.yes === 'boolean' ? [j.yes, null] : [undefined, 'need boolean']), fb, q.seat);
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

