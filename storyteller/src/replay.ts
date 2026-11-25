// Replay eval: ask our storyteller each decision a real storyteller made on camera, score the match.
// Usage: node --env-file=../.env src/replay.ts [--models claude-sonnet-5-5,claude-opus-5-5] [--n 3] [--out run.json] [--videos ID,ID]
//   rerun cheaply: --reuse run.json (keeps the grader's answer key) --no-reasons (skips reason grading)
// Each row of research/st-decisions.json becomes a DECISION in the same system prompt and pick-by-number
// format ai.ts uses. The grimoire is the row's text, not a rebuilt engine Game: the videos don't show seats.
// A Sonnet grader maps the real choice to an option (once per row) and scores each reason 0-2.
import Anthropic from '@anthropic-ai/sdk';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { PRICES, SYSTEM } from './ai.ts';

const { values: a } = parseArgs({ options: {
  file: { type: 'string', default: fileURLToPath(new URL('../../research/st-decisions.json', import.meta.url)) },
  models: { type: 'string', default: 'claude-sonnet-5-5' }, n: { type: 'string', default: '3' },
  grader: { type: 'string', default: 'claude-sonnet-5-5' }, out: { type: 'string' }, only: { type: 'string' }, videos: { type: 'string' },
  reuse: { type: 'string' }, reasons: { type: 'boolean', default: true }, 'no-reasons': { type: 'boolean' },
} });

interface Row { id: number; video?: string; t: string; phase: string; point: string; state: string; options: unknown; choice: string; why: string }
interface Source { video?: string; script?: string; players?: number; setup?: string }
const raw = JSON.parse(readFileSync(a.file!, 'utf8'));
const sets: { source: Source; decisions: Row[] }[] = Array.isArray(raw) ? raw : raw.games ?? [raw];
const rows = sets.flatMap((s) => s.decisions.map((r) => ({ ...r, src: s.source })))
  .filter((r) => Array.isArray(r.options) && r.options.length >= 2) // single-option / n/a rows decide nothing
  .filter((r) => !a.only || a.only.split(',').includes(String(r.id)))
  .filter((r) => !a.videos || a.videos.split(',').includes(r.video ?? r.src.video ?? ''));

const HOOK: Record<string, string> = { fortune_teller_red_herring: 'redHerring', drunk_identity: 'drunkRole', mayor_bounce: 'mayorBounce', new_demon_choice: 'starpass' };
const client = new Anthropic({ timeout: 60_000, maxRetries: 2 });
const spend: Record<string, number> = {};

let busy = 0; const waiting: (() => void)[] = []; // ponytail: 4 calls in flight, the org's concurrency limit is low
async function json<T>(model: string, system: string, prompt: string, props: Record<string, object>, key = model): Promise<T> {
  if (busy >= 4) await new Promise<void>((go) => waiting.push(go));
  busy++;
  try { return await call<T>(model, system, prompt, props, key); } finally { busy--; waiting.shift()?.(); }
}
async function call<T>(model: string, system: string, prompt: string, props: Record<string, object>, key: string): Promise<T> {
  const res = await client.messages.create({
    model, max_tokens: 4000, system, messages: [{ role: 'user', content: prompt }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: { type: 'object', properties: props, required: Object.keys(props), additionalProperties: false } } },
  });
  const [i, o] = PRICES[model] ?? [0, 0];
  spend[key] = (spend[key] ?? 0) + (res.usage.input_tokens * i + res.usage.output_tokens * o) / 1e6;
  return JSON.parse(res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join(''));
}

type R = (typeof rows)[number];
const menu = (r: R) => (r.options as unknown[]).map((o, i) => `${i}: ${JSON.stringify(o)}`).join('\n');

/** Same shape as ai.ts's request: grimoire, then DECISION (hook) and a numbered menu. */
const ask = (model: string, r: R) => json<{ option: number; reason: string }>(model, SYSTEM,
  `Script ${r.src.script ?? 'Trouble Brewing (may be modified)'}.${r.src.players ? ` ${r.src.players} players.` : ''}${r.src.setup ? ` Setup: ${r.src.setup}.` : ''} ${r.phase}.
GRIMOIRE (storyteller's notes)
${r.state}

DECISION (${HOOK[r.point] ?? (r.point.includes('poison') ? 'info' : r.point)})
Pick by number.
${menu(r)}`,
  { option: { type: 'integer', enum: (r.options as unknown[]).map((_, i) => i) }, reason: { type: 'string' } });

const GRADER = 'You grade an AI Blood on the Clocktower storyteller against what a real, experienced storyteller did. Be strict and literal. JSON only.';
const realOf = (r: R) => json<{ real_option: number; judgment: boolean }>(a.grader!, GRADER,
  `Situation: ${r.state}\nOptions:\n${menu(r)}\nThe real storyteller chose: ${r.choice}\nTheir reason: ${r.why}\n\n` +
  `real_option: the option number that matches the real choice (-1 if none fits). judgment: true if this was a free storyteller choice, false if the rules forced one answer (e.g. a healthy player's true info).`,
  { real_option: { type: 'integer' }, judgment: { type: 'boolean' } }, 'grader');
const gradeReason = (r: R, reason: string) => json<{ score: number; note: string }>(a.grader!, GRADER,
  `Situation: ${r.state}\nReal storyteller's reason: ${r.why}\nAI storyteller's reason: ${reason}\n\n` +
  `score 2 = names the same main consideration, 1 = partly overlaps, 0 = different or contradicts. note: under 15 words.`,
  { score: { type: 'integer', enum: [0, 1, 2] }, note: { type: 'string' } }, 'grader');

// Decisions our engine actually hands the storyteller (info, red herring, Drunk, bluffs, registration, Mayor, starpass).
// The rest (script building, Wizard wishes, rulings, player kill choices) are reported but not in the headline.
const ENGINE = /^(chef|empath|washerwoman|librarian|investigator|undertaker|fortune_teller|ravenkeeper|drunk_identity|drunk_investigator|demon_bluffs|mayor_bounce|starpass|new_demon|recluse_registration|pixie_info|duchess_numbers|cannibal|soldier_vs|virgin_nomination|slayer|scarlet_woman_catch)/;
const reuse: Map<number, { real: number; judgment: boolean }> = new Map(a.reuse ? JSON.parse(readFileSync(a.reuse, 'utf8')).rows.map((r: any) => [r.id, r]) : []);
if (a['no-reasons']) a.reasons = false;
const models = a.models!.split(','), n = +a.n!;
const out = await Promise.all(rows.map(async (r) => {
  const known = reuse.get(r.id);
  const [real, ...picks] = await Promise.all([known ? { real_option: known.real, judgment: known.judgment } : realOf(r), ...models.flatMap((m) => Array.from({ length: n }, () => ask(m, r).then((p) => ({ m, ...p }))))]);
  const graded = await Promise.all(picks.map(async (p) => ({ ...p, match: p.option === real.real_option, why: a.reasons ? await gradeReason(r, p.reason) : { score: NaN, note: '' } })));
  return { id: r.id, video: r.video ?? r.src.video, point: r.point, engine: ENGINE.test(r.point), real: real.real_option, judgment: real.judgment, choice: r.choice, picks: graded };
}));

const pct = (xs: boolean[]) => (xs.length ? Math.round((100 * xs.filter(Boolean).length) / xs.length) : NaN);
for (const r of out) {
  const by = models.map((m) => { const ps = r.picks.filter((p) => p.m === m); return `${m.replace('claude-', '')} ${ps.map((p) => p.option).join('')} r${ps.map((p) => p.why.score).join('')}`; });
  console.log(`#${r.id} ${r.point}${r.judgment ? '*' : ''}${r.engine ? '' : ' (not engine)'} real=${r.real} | ${by.join(' | ')}`);
}
const summary = models.map((m) => {
  const ps = out.flatMap((r) => r.picks.filter((p) => p.m === m && r.real >= 0).map((p) => ({ ...p, judgment: r.judgment, engine: r.engine })));
  const m_ = (f: (p: (typeof ps)[number]) => boolean) => pct(ps.filter(f).map((p) => p.match));
  return { model: m, rows: out.length, matchAll: m_(() => true), engineJudgment: m_((p) => p.engine && p.judgment), engineForced: m_((p) => p.engine && !p.judgment), notEngine: m_((p) => !p.engine),
    reasonAvg: a.reasons ? +(ps.reduce((s, p) => s + p.why.score, 0) / Math.max(1, ps.length)).toFixed(2) : undefined, dollars: +(spend[m] ?? 0).toFixed(3) };
});
console.log('* = storyteller judgment (not forced by rules)');
console.log(JSON.stringify({ summary, graderDollars: +(spend.grader ?? 0).toFixed(3) }, null, 1));
if (a.out) writeFileSync(a.out, JSON.stringify({ summary, rows: out }, null, 1));
