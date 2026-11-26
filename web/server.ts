// Phone web app for the BotC engine: one Node process = lobby + game host + static pages.
// Phones open /, the speaker's laptop opens /table. State lives in memory (one table per process).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import { WebSocketServer, WebSocket } from 'ws';
import { tts } from './tts.ts';
import QRCode from 'qrcode';
import { Game, RuleError, ROLES, TROUBLE_BREWING, loadScript, type Script, type Agents, type ChoiceRequest, type GameEvent, type Storyteller } from '../engine/src/index.ts';
import { ruleStoryteller } from '../storyteller/src/policy.ts';
import { aiStoryteller } from '../storyteller/src/ai.ts';
import { judge, type Heard } from '../storyteller/src/judge.ts';
import { AIPlayers } from '../players/ai.ts';
import { Llm } from '../players/llm.ts';

const TEAM_ZH: Record<string, string> = { townsfolk: '镇民', outsider: '外来者', minion: '爪牙', demon: '恶魔' };
const ABILITY_ZH: Record<string, string> = {
  washerwoman: '首夜得知:两名玩家中有一人是某个特定的镇民。', librarian: '首夜得知:两名玩家中有一人是某个特定的外来者(或场上没有外来者)。',
  investigator: '首夜得知:两名玩家中有一人是某个特定的爪牙。', chef: '首夜得知:有多少对邪恶玩家相邻。', empath: '每晚得知:你存活的两位邻座中有几位是邪恶的。',
  fortuneteller: '每晚选两名玩家:得知其中是否有恶魔。有一名善良玩家会被你误判为恶魔。', undertaker: '每晚(首夜除外)得知今天被处决的玩家的身份。',
  monk: '每晚(首夜除外)选一名其他玩家:今晚恶魔伤害不了他。', ravenkeeper: '若你在夜晚死亡,你会被唤醒,选一名玩家得知其身份。',
  virgin: '第一次被提名时,若提名者是镇民,提名者立即被处决。', slayer: '每局一次,白天公开选一名玩家:若他是恶魔,他死亡。', soldier: '恶魔伤害不了你。',
  mayor: '若只剩 3 名玩家存活且当天无人被处决,你的阵营获胜。若你在夜晚被攻击,可能有别人替你死。', butler: '每晚选一名其他玩家(主人):次日你只有在他投票时才能投票。',
  drunk: '你不知道自己是酒鬼。你以为自己是某个镇民,但你并没有能力。', recluse: '你可能被当作邪恶阵营/爪牙/恶魔,即使死亡。', saint: '若你被处决,你的阵营失败。',
  poisoner: '每晚选一名玩家:他今晚和明天白天中毒。', spy: '每晚查看魔典。你可能被当作善良阵营的镇民或外来者。', scarletwoman: '若场上至少 5 人存活且恶魔死亡,你变成恶魔。',
  baron: '场上额外增加 2 名外来者。', imp: '每晚(首夜除外)选一名玩家:他死亡。若你选自己,一名爪牙变成小恶魔。',
  grandmother: '首夜得知一名善良玩家和他的身份。若恶魔杀死了他,你也会死亡。', dreamer: '每晚选一名其他玩家:得知一个善良角色和一个邪恶角色,其中一个是他的身份。',
  gambler: '每晚(首夜除外)选一名玩家并猜他的角色:若猜错,你死亡。', oracle: '每晚(首夜除外)得知死亡玩家中有几位是邪恶的。',
  seamstress: '每局一次,夜晚选两名其他玩家:得知他们是否属于同一阵营。', pixie: '首夜得知一个在场的镇民角色。若你"疯狂"地证明自己是这个角色,他死亡时你获得他的能力。',
  artist: '每局一次,白天私下向说书人问一个是非题。', mutant: '若你"疯狂"地证明自己是外来者,你可能被处决。',
  moonchild: '当你得知自己死亡时,公开选一名存活玩家:若他是善良的,他今晚死亡。',
  godfather: '首夜得知场上有哪些外来者。若今天有外来者死亡,今晚选一名玩家:他死亡。[外来者 -1 或 +1]',
  cerenovus: '每晚选一名玩家和一个善良角色:他明天必须"疯狂"地证明自己是这个角色,否则可能被处决。',
  widow: '首夜查看魔典并选一名玩家:他中毒。会有一名善良玩家得知场上有寡妇。',
  vortox: '每晚(首夜除外)选一名玩家:他死亡。镇民的能力得到的都是假信息。每个白天若无人被处决,邪恶阵营获胜。',
  nodashii: '每晚(首夜除外)选一名玩家:他死亡。你左右最近的两名镇民中毒。',
  vigormortis: '每晚(首夜除外)选一名玩家:他死亡。被你杀死的爪牙保留能力,并让一名相邻镇民中毒。[外来者 -1]',
};
const KIND_ZH: Record<string, string> = { poisoner: '选择要下毒的玩家', monk: '选择要保护的玩家', imp: '选择今晚要杀的玩家', fortuneteller: '选择两名玩家占卜', butler: '选择你的主人', ravenkeeper: '选择一名玩家查看身份',
  widow: '选择要下毒的玩家', godfather: '选择今晚要杀的玩家', gambler: '选一名玩家并猜他的角色', cerenovus: '选一名玩家和一个善良角色',
  seamstress: '选两名玩家比较阵营(可以不使用)', dreamer: '选择一名玩家', moonchild: '选一名存活玩家:若他是善良的,他今晚死亡' };

const SLOT_MS = Number(process.env.SLOT_MS ?? 20000); // every night slot lasts a random 1-1.5x this (20-30s), in play or not, human or AI: same floor so a short slot leaks nothing
const slotLen = () => SLOT_MS * (1 + Math.random() * 0.5);
const CHOOSE_MS = Number(process.env.CHOOSE_MS ?? 300000); // safety cutoff for a human's night pick, then the random fallback
const NUDGE_MS = (process.env.NUDGE_MS ?? '20000,45000').split(',').map(Number); // re-buzz + "请尽快选择" at these marks
const VOTE_MS = Number(process.env.VOTE_MS ?? 30000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Member { token: string; name: string; ws: Set<WebSocket>; ai?: boolean }
const members: Member[] = [];
const tables = new Set<WebSocket>();
let g: Game | null = null;
let phase: 'lobby' | 'handout' | 'night' | 'day' | 'over' = 'lobby';
let ready = new Set<number>(); // seats that have seen their role card (handout)
const infos: { day: number; text: string; grim?: unknown[] }[][] = []; // delivered private info per seat
let pubLog: string[] = [];
let slot: { i: number; total: number; role: string } | null = null;
// Everything the storyteller says out loud, in order. The table speaks each new seq once (TTS: web/tts.ts).
let voice: { seq: number; text: string }[] = [];
let voiceSeq = 0;
const say = (text: string) => { voice.push({ seq: ++voiceSeq, text }); voice = voice.slice(-20); };
let awake = new Set<number>(); // seats whose phone is "woken"
let idle = new Set<number>(); // woken with nothing to do (spent once-per-game ability), so a missing wake doesn't give it away
const ALWAYS_WAKE = new Set(['seamstress']); // once-per-game night abilities: keep waking the holder after use
let buzz = new Map<number, number>(); // seat -> counter, phones vibrate when it changes
let prompt = new Map<number, { type: 'choose'; req: ChoiceRequest; nudge?: boolean }>();
let vote: { by: number; of: number; hands: Map<number, boolean>; eligible: number[]; endsAt: number } | null = null;
let lastVote: { of: number; count: number; voters: number[] } | null = null;
const toasts = new Map<number, string>();
// Claude storyteller when a key is set (npm start loads ../.env), else the free rule storyteller. Bad/failed Claude answers fall back to rules per call.
const useAi = !!process.env.ANTHROPIC_API_KEY;
const ST_MODEL = process.env.ST_MODEL ?? 'claude-sonnet-5-5'; // storyteller judgment: Sonnet; AI seats stay on Haiku (AI_MODEL)
let makeStoryteller: () => Storyteller = () => (useAi ? aiStoryteller({ model: ST_MODEL }).st : ruleStoryteller());
export const setStoryteller = (f: () => Storyteller) => { makeStoryteller = f; };

// ---------- AI fill-in players (players/): seats added from the table screen, they talk Chinese on the table screen ----------
type Brain = Pick<AIPlayers, 'choose' | 'planEvil' | 'talk' | 'nominationCall' | 'nomineeOf' | 'defend' | 'askVote' | 'summarize' | 'speak' | 'hear' | 'onChat' | 'nominationsPerDay' | 'talkRounds'>;
let makeBrain: ((seats: number[]) => Brain) | null = useAi ? (seats) => new AIPlayers(seats, new Llm(process.env.AI_MODEL ?? 'claude-haiku-5-5'), 'zh') : null;
export const setBrain = (f: ((seats: number[]) => Brain) | null) => { makeBrain = f; };
const AI_GAP_MS = Number(process.env.AI_GAP_MS ?? 5000); // pause between AI lines so humans can talk too
const AI_NAMES = ['小明', '阿花', '老王', '小红', '大壮', '阿杰', '小美', '老李', '阿强', '小雨', '阿宝', '老张', '小刚', '阿玲', '大伟'];
let brain: Brain | null = null;
let planned = false;
let aiRun = 0; // bumped to cancel a running AI day
let chatLog: { name: string; text: string; kind: string }[] = [];

// ---------- engine glue: night choices wait for phones ----------
let pending: { req: ChoiceRequest; resolve: (x: number[], roles?: string[]) => void } | null = null;
let nightDone = true;
let skipPick: (() => void) | null = null; // table "跳过当前": resolve the human pick with the fallback
let idleWaiters: (() => void)[] = [];
const signal = () => { const w = idleWaiters; idleWaiters = []; w.forEach((f) => f()); };
const curPending = () => pending; // a call, so TS doesn't keep `pending` narrowed to null across awaits
const waitIdle = () => (pending || nightDone ? Promise.resolve() : new Promise<void>((r) => idleWaiters.push(r)));
const agents: Agents = {
  choose: (_g, req) => new Promise((resolve) => { pending = { req, resolve }; signal(); }),
  // Gambler/Cerenovus: a player and a character. Timeouts and AI seats send seats only, so the character is random.
  chooseRole: (G, req) => new Promise((resolve) => {
    pending = { req, resolve: (xs, rs) => resolve({ target: xs[0], role: rs?.[0] ?? G.shuffle(req.roles)[0] }) }; signal();
  }),
};

// ---------- scripts (板子): ../scripts/*.json, picked on the table screen ----------
const SCRIPT_DIR = new URL('../scripts/', import.meta.url);
function scriptList(): { id: string; name: string; ok: boolean; why?: string }[] {
  const out: { id: string; name: string; ok: boolean; why?: string }[] = [{ id: 'tb', name: TROUBLE_BREWING.name, ok: true }];
  for (const f of fs.existsSync(SCRIPT_DIR) ? fs.readdirSync(SCRIPT_DIR).filter((x) => x.endsWith('.json')).sort() : []) {
    const id = f.slice(0, -5);
    try { out.push({ id, name: getScript(id).name, ok: true }); } catch (e) { out.push({ id, name: id, ok: false, why: (e as Error).message }); }
  }
  return out;
}
const getScript = (id: string): Script => (id === 'tb' ? TROUBLE_BREWING : loadScript(JSON.parse(fs.readFileSync(new URL(`${id}.json`, SCRIPT_DIR), 'utf8'))));
const scripts = scriptList();
let scriptId = process.env.SCRIPT ?? 'tb';

const seatName = (s: number) => `${s + 1}号 ${g!.s.players[s].name}`;
const names = (xs: number[]) => xs.map(seatName).join('、');
const zh = (r: string) => ROLES[r].zh;

function infoText(e: GameEvent): string {
  const x = e as any;
  if (e.type === 'evilInfo') return x.demon !== undefined
    ? `你是爪牙。恶魔是 ${seatName(x.demon)}。${x.minions.length > 1 ? `你的爪牙同伴:${names(x.minions.filter((m: number) => m !== (e.vis as number[])[0]))}。` : ''}`
    : `你是恶魔。你的爪牙:${names(x.minions)}。三个可以假扮的善良身份:${x.bluffs.map(zh).join('、')}。`;
  if (e.type === 'grimoire') return '魔典:\n' + x.players.map((p: any) => `${p.seat + 1}号 ${p.name}:${zh(p.role)}${p.alive ? '' : '(死亡)'}`).join('\n');
  if (e.type === 'becomes') return `你现在是 ${zh(x.role)}。`;
  if (e.type === 'mad') return `洗脑师选中了你:明天你必须"疯狂"地证明自己是 ${zh(x.as)},否则可能被处决。`;
  if (e.type === 'gained') return `你获得了 ${zh(x.role)} 的能力。`;
  const i = x.info;
  if (x.role === 'widow') return '场上有一名寡妇。';
  if (x.role === 'pixie') return `场上有一名 ${zh(i.role)}。若你"疯狂"地证明自己是 ${zh(i.role)},他死亡时你会获得他的能力。`;
  if (x.role === 'grandmother') return `你的孙子是 ${names(i.players)},身份是 ${zh(i.role)}。`;
  if (x.role === 'dreamer') return `${seatName(x.targets[0])} 的身份是 ${zh(i.roles[0])} 或 ${zh(i.roles[1])}。`;
  if (x.role === 'godfather') return i.roles.length ? `场上的外来者:${i.roles.map(zh).join('、')}。` : '场上没有外来者。';
  if (x.role === 'oracle') return `死亡玩家中有 ${i.count} 位是邪恶的。`;
  if (x.role === 'seamstress') return `${names(x.targets)}:${i.yes ? '属于同一阵营。' : '不属于同一阵营。'}`;
  if (x.role === 'artist') return `你问:「${x.question}」说书人回答:${i.yes ? '是' : '否'}。`;
  if ('players' in i) return i.role === null ? '场上没有这类角色。' : `${names(i.players)} 中有一人是 ${zh(i.role)}。`;
  if ('count' in i) return x.role === 'chef' ? `场上有 ${i.count} 对相邻的邪恶玩家。` : `你的邻座中有 ${i.count} 位邪恶玩家。`;
  if ('yes' in i) return `${names(x.targets)}:${i.yes ? '其中有恶魔!' : '都不是恶魔。'}`;
  return `${seatName(x.targets[0])} 的身份是 ${zh(i.role)}。`;
}

const REASON_ZH: Record<string, string> = { 'Vortox: no execution': '涡流在场且今天无人被处决', 'Demon dead': '恶魔已经死亡', 'two players left': '只剩两名玩家存活', 'Saint executed': '圣徒被处决', 'Mayor: 3 alive, no execution': '只剩三人且无人被处决,镇长带领善良获胜' };
/** What the storyteller says when a night step's slot opens. Every script role is called, in play or not. */
const callOf = (step: string) => step === 'minioninfo' ? '爪牙请睁眼,确认你的恶魔。' : step === 'demoninfo' ? '恶魔请睁眼,确认你的爪牙,并查看三个伪装身份。' : `${zh(step)},请睁眼。`;
const closeOf = (step: string) => step === 'minioninfo' ? '爪牙请闭眼。' : step === 'demoninfo' ? '恶魔请闭眼。' : `${zh(step)},请闭眼。`;
const stepName = (step: string) => step === 'minioninfo' ? '爪牙' : step === 'demoninfo' ? '恶魔' : zh(step);

function publicLine(e: GameEvent): string | null {
  const x = e as any;
  switch (e.type) {
    case 'dawn': return x.deaths.length ? `天亮了。昨晚死亡:${names(x.deaths)}。` : '天亮了。昨晚平安无事。';
    case 'nomination': return `${seatName(x.by)} 提名了 ${seatName(x.of)}。`;
    case 'virgin': return `${seatName(x.of)} 是贞洁者!${seatName(x.by)} 被立即处决。`;
    case 'vote': return `对 ${seatName(x.of)} 的投票:${x.count} 票(${x.voters.length ? names(x.voters) : '无人'})。`;
    case 'execution': return `${seatName(x.seat)} 被处决。`;
    case 'madExecution': return `说书人判定 ${seatName(x.seat)} 没有保持"疯狂"。`;
    case 'moonchildPick': return `${seatName(x.seat)}(月之子)选择了 ${seatName(x.target)}。`;
    case 'slayClaim': return `${seatName(x.by)} 宣布射击 ${seatName(x.target)}。`;
    case 'slayResult': return x.died ? `${seatName(x.target)} 倒下了!` : '什么也没发生。';
    case 'dayEnd': return x.executed === null ? '今天无人被处决。' : null;
    case 'gameOver': return `游戏结束,${x.winner === 'good' ? '善良阵营' : '邪恶阵营'}获胜!${REASON_ZH[x.reason] ?? ''}。现在公布所有人的身份:${x.roles.map((r: string, i: number) => `${seatName(i)},${zh(r)}`).join(';')}。`;
  }
  return null;
}

let flushed = 0;
function flushPublic() {
  if (!g) return;
  for (; flushed < g.s.log.length; flushed++) { const l = g.s.log[flushed].vis === 'public' ? publicLine(g.s.log[flushed]) : null; if (l) { pubLog.push(l); say(l); } }
}

const stepOf = (e: GameEvent): string | null => {
  const x = e as any;
  if (e.type === 'evilInfo') return x.demon !== undefined ? 'minioninfo' : 'demoninfo';
  if (e.type === 'info') return x.role;
  if (e.type === 'grimoire') return g!.ability(g!.s.players[(e.vis as number[])[0]]); // spy or widow
  if (e.type === 'mad') return 'cerenovus';
  return null;
};
const delivered = new Set<number>();
function deliver(step: string | null): number[] {
  const seats: number[] = [];
  for (const e of g!.s.log) {
    if (delivered.has(e.seq) || !Array.isArray(e.vis)) continue;
    if (step === null ? e.type !== 'becomes' : stepOf(e) !== step) continue;
    delivered.add(e.seq);
    const grim = e.type === 'grimoire' ? (e as any).players.map((p: any) => ({ seat: p.seat, name: p.name, role: zh(p.role), team: TEAM_ZH[ROLES[p.role].team], alive: p.alive, poisoned: p.poisoned, drunk: p.role === 'drunk' })) : undefined;
    for (const s of e.vis) { infos[s].push({ day: g!.s.day, text: infoText(e), ...(grim && { grim }) }); seats.push(s); }
  }
  return seats;
}
const wake = (seats: number[]) => { for (const s of seats) { awake.add(s); buzz.set(s, (buzz.get(s) ?? 0) + 1); } };

async function runNight() {
  const G = g!;
  const script = G.s.day === 0 ? G.s.script.firstNight : G.s.script.otherNight;
  say(G.s.day === 0 ? '天黑了,请所有人闭上眼睛。' : '入夜了,请所有人闭上眼睛。');
  phase = 'night'; ending = false; nightDone = false; pending = null; awake = new Set(); prompt = new Map(); vote = null;
  G.night().then(() => { nightDone = true; signal(); }, (err) => { console.error('night error', err); nightDone = true; signal(); });
  // One 恶魔 slot for all script demons (they sit together in the night order); there is only one per game.
  const isDemon = (x: string) => (ROLES as any)[x]?.team === 'demon';
  const groups: string[][] = [];
  for (const x of script) { const last = groups.at(-1); if (last && isDemon(x) && isDemon(last[0])) last.push(x); else groups.push([x]); }
  for (let i = 0; i < groups.length; i++) {
    const grp = groups[i], step = grp[0], demon = isDemon(step), asked: number[] = [];
    slot = { i: i + 1, total: groups.length, role: demon ? '恶魔' : stepName(step) };
    say(demon ? '恶魔请睁眼。' : callOf(step));
    broadcast();
    const started = Date.now(); // before waitIdle: slow storyteller calls eat into the slot instead of lengthening it
    let len = slotLen();
    await waitIdle();
    // A step can ask more than once (Ravenkeeper, a gained ability). Demons all ask with kind 'imp'.
    for (let p = curPending(); p && (grp.includes(p.req.kind) || grp.includes(G.ability(G.s.players[p.req.seat])!) || (demon && p.req.kind === 'imp')); p = curPending()) {
      const engineRes = p.resolve; asked.push(p.req.seat);
      const rand = () => G.shuffle(p.req.options.filter((o) => G.s.players[o].alive)).slice(0, p.req.count);
      let picked: number[], roles: string[] | undefined;
      if (brain && members[p.req.seat]?.ai) { // AI seat: decide inside the same random slot; slow answers fall back to random so slot length never leaks
        picked = await Promise.race([brain.choose(G, p.req).catch(() => rand()), sleep(Math.max(1000, len * 0.85)).then(rand)]);
        pending = null;
      } else {
        wake([p.req.seat]); len = Math.max(len, SLOT_MS);
        const pr = { type: 'choose' as const, req: p.req, nudge: false };
        prompt.set(p.req.seat, pr);
        broadcast();
        let ts: ReturnType<typeof setTimeout>[] = [];
        picked = await new Promise<number[]>((res) => { // wait for the player; reminders never name a seat
          skipPick = () => res(p.req.optional ? [] : rand());
          ts = [setTimeout(skipPick, CHOOSE_MS), ...NUDGE_MS.map((ms) => setTimeout(() => { pr.nudge = true; wake([p.req.seat]); broadcast(); }, ms))];
          p.resolve = (x, rs) => { roles = rs; res(x); };
        });
        ts.forEach(clearTimeout); skipPick = null;
        pending = null; prompt.delete(p.req.seat);
      }
      engineRes(picked, roles);
      await waitIdle();
    }
    const got = grp.flatMap(deliver);
    wake(got);
    const spent = G.s.players.filter((x) => x.alive && ALWAYS_WAKE.has(G.ability(x)!) && grp.includes(G.ability(x)!) && !asked.includes(x.seat) && !got.includes(x.seat)).map((x) => x.seat);
    wake(spent); spent.forEach((x) => idle.add(x));
    if (got.some((x) => !members[x]?.ai)) len = Math.max(len, SLOT_MS); // a human needs time to read
    broadcast();
    await sleep(Math.max(0, len - (Date.now() - started)));
    awake = new Set(); idle = new Set();
    say(demon ? '恶魔请闭眼。' : closeOf(step));
    broadcast();
  }
  await waitIdle();
  for (let p = curPending(); p; p = curPending()) { pending = null; p.resolve(G.shuffle(p.req.options).slice(0, p.req.count)); await waitIdle(); }
  wake(deliver(null));
  slot = null; awake = new Set(); // phones keep showing new info via history
  flushPublic();
  if (brain && !planned && !G.s.winner) { planned = true; await brain.planEvil(G).catch(console.error); }
  phase = G.s.winner ? 'over' : 'day';
  chatLog = [];
  broadcast();
  if (phase === 'day') runDay().catch(console.error);
}
// ---------- day ----------
async function startVote() {
  const G = g!;
  if (!G.s.open) return;
  const eligible = G.s.players.filter((p) => p.alive || p.ghostVote).map((p) => p.seat);
  vote = { by: G.s.open.by, of: G.s.open.of, hands: new Map(), eligible, endsAt: Date.now() + VOTE_MS };
  const v = vote;
  broadcast();
  if (brain) {
    if (members[v.of]?.ai && G.s.players[v.of].alive) brain.defend(G, v.of, v.by).catch(console.error);
    for (const s of eligible.filter((x) => members[x]?.ai)) brain.askVote(G, s, v.of, [...v.hands].filter(([, up]) => up).map(([x]) => x)).catch(() => false).then((up) => { if (vote === v) { v.hands.set(s, up); broadcast(); } });
  }
  await new Promise<void>((res) => { const t = setInterval(() => { if (v.hands.size >= v.eligible.length || Date.now() >= v.endsAt) { clearInterval(t); res(); } }, 300); });
  let voters = eligible.filter((s) => v.hands.get(s));
  const b = G.s.players.find((p) => p.role === 'butler');
  if (b && G.s.master !== null && voters.includes(b.seat) && !voters.includes(G.s.master)) voters = voters.filter((s) => s !== b.seat);
  G.vote(voters);
  lastVote = { of: v.of, count: voters.length, voters };
  vote = null; lastAction = Date.now();
  flushPublic(); broadcast();
  if (ending) endDayNow(); // 结束白天 was pressed during this vote
}

async function act(fn: () => Promise<void>, seat?: number) {
  try { await fn(); } catch (e) {
    if (e instanceof RuleError && seat !== undefined) toasts.set(seat, e.message); else console.error(e);
  }
  flushPublic();
  if (g?.s.winner) phase = 'over';
  broadcast();
}

async function aiStep(fn: () => Promise<unknown>) {
  try { await fn(); } catch (e) { if (!(e instanceof RuleError)) console.error(e); }
  flushPublic();
  if (g?.s.winner) phase = 'over';
  broadcast();
}
// ---------- day: 私聊, then 公聊 (free talk, AI seats chime in), then nominations, then the storyteller closes the day ----------
const IDLE_MS = Number(process.env.IDLE_MS ?? 90000); // this long with no nomination or vote -> storyteller considers ending the day
const CLAIM_MS = Number(process.env.CLAIM_MS ?? 20000); // a 我在说话 claim lapses after this long with no heard line
const AI_TALK_MS = Number(process.env.AI_TALK_MS ?? 15000); // during 公聊 an AI seat may speak every random 1-2x this
const AI_LINES = 2; // 公聊 lines per AI seat per day (API spend)
let talker: number | null = null; // seat that tapped 我在说话: table mic lines are credited to it
let talkerT: ReturnType<typeof setTimeout> | undefined;
const holdTalker = (s: number | null) => { clearTimeout(talkerT); talker = s; if (s !== null) talkerT = setTimeout(() => { talker = null; broadcast(); }, CLAIM_MS); };
let lastHeard = 0;
let stage: 'private' | 'talk' | 'nominate' = 'private';
// Moving on from 私聊/公聊: a majority of living human seats tap (tap again to take it back), or the table overrides. No humans: AI move on after AI_GAP_MS.
let advance = new Set<number>();
let stageGo: (() => void) | null = null;
const humans = () => members.flatMap((x, i) => (!x.ai && g?.s.players[i]?.alive ? [i] : []));
const advCount = () => { const h = humans(); return { n: h.filter((x) => advance.has(x)).length, total: h.length }; };
const enough = () => { const c = advCount(); return c.n * 2 > c.total; };
const waitStage = () => (!humans().length ? sleep(AI_GAP_MS) : enough() ? Promise.resolve() : new Promise<void>((r) => { stageGo = () => { stageGo = null; r(); }; }));
const setStage = (x: typeof stage) => { stage = x; advance = new Set(); };
let heard: Heard[] = []; // speech-to-text lines from the table/phones
let lastAction = Date.now();
const judgeAi = useAi ? judge({ model: ST_MODEL }) : null;

async function runDay() {
  const G = g!, id = ++aiRun;
  const live = () => id === aiRun && g === G && phase === 'day' && !G.s.winner;
  setStage('private');
  moonchildPrompts(G);
  say('现在是私聊时间。'); broadcast();
  await waitStage();
  if (!live()) return;
  setStage('talk');
  say('私聊结束,现在开始公聊。'); broadcast();
  const lines = new Map<number, number>(); // AI seat -> 公聊 lines today
  const aiSeats = () => G.alive.map((p) => p.seat).filter((x) => members[x]?.ai && (lines.get(x) ?? 0) < AI_LINES);
  const aiSay = (x: number) => { lines.set(x, (lines.get(x) ?? 0) + 1); return aiStep(() => brain!.talk(G, x, lines.get(x)! - 1)); };
  if (brain && !humans().length) { for (const x of aiSeats()) { if (!live() || G.s.dayOver) break; await aiSay(x); await sleep(AI_GAP_MS); } } // all AI: one line each, then nominate
  else if (brain) (async () => { // humans talking freely: an AI chimes in when the table goes quiet
    while (live() && stage === 'talk') {
      await sleep(AI_TALK_MS * (1 + Math.random()));
      if (!live() || stage !== 'talk' || G.s.dayOver) return;
      if (Date.now() - lastHeard < 8000) continue;
      const xs = G.shuffle(aiSeats()).sort((a, b) => (lines.get(a) ?? 0) - (lines.get(b) ?? 0));
      if (!xs.length) return;
      const recent = heard.filter((h) => h.day === G.s.day).slice(-5).map((h) => h.text).join(' ');
      await aiSay(xs.find((x) => new RegExp(`(^|[^0-9])${x + 1}号`).test(recent) || recent.includes(G.s.players[x].name)) ?? xs[0]); // named lately, else spoke least
    }
  })().catch(console.error);
  if (!live()) return;
  if (!G.s.dayOver) await waitStage(); // free talk until players vote to nominate
  if (!live()) return;
  setStage('nominate'); lastAction = Date.now(); // IDLE_MS counts from here
  if (!G.s.dayOver) say('发言结束,现在开放提名。');
  broadcast();
  if (brain) aiNominate(G, id).catch(console.error);
  while (live()) {
    await sleep(Math.min(3000, IDLE_MS / 3));
    if (!live() || vote) continue;
    if (G.s.dayOver) return endDayNow(); // Virgin execution ends the day
    const quiet = Date.now() - lastAction;
    if (quiet < IDLE_MS) continue;
    let line = '天色已晚,今天的讨论到此为止。';
    if (judgeAi && quiet < IDLE_MS * 3) { // judge says keep going -> ask again in half the idle time; after 3x idle the day ends anyway
      const j = await judgeAi.dayEnd(G, heard, Math.round(quiet / 1000));
      if (!live() || vote) continue;
      if (j && !j.end) { lastAction = Date.now() - IDLE_MS / 2; continue; }
      if (j?.say) line = j.say;
    }
    say(line);
    return endDayNow();
  }
}

/** Moonchild who died last night: publicly pick a living player today (AI seats pick at random). Unpicked ones are asked at night. */
function moonchildPrompts(G: Game) {
  for (const m of G.s.moonchild.filter((x) => x.target === null)) {
    const options = G.alive.map((p) => p.seat).filter((x) => x !== m.seat);
    if (!options.length) continue;
    if (members[m.seat]?.ai) { G.moonchildPick(m.seat, G.shuffle(options)[0]); flushPublic(); continue; }
    prompt.set(m.seat, { type: 'choose', req: { seat: m.seat, kind: 'moonchild', count: 1, options } });
    buzz.set(m.seat, (buzz.get(m.seat) ?? 0) + 1);
  }
}

/** Before the day ends, the storyteller rules on every mad player from today's transcript. No judge (no key): nobody broke it. */
async function judgeMadness(G: Game) {
  const ms = G.madToday();
  if (!ms.length) return;
  const rulings = await Promise.all(ms.map((m) => (judgeAi ? judgeAi.madness(G, m, heard).catch(() => null) : Promise.resolve(null))));
  for (let i = 0; i < ms.length && !G.s.dayOver; i++) await G.madVerdict(ms[i].seat, !!rulings[i]?.broke);
}

let ending = false; // 结束白天 pressed: the table shows it at once (the madness judge can take seconds)
function endDayNow() {
  ending = true; aiRun++; stageGo?.(); holdTalker(null);
  return act(async () => {
    for (const [s, x] of prompt) if (x.req.kind === 'moonchild') prompt.delete(s);
    await judgeMadness(g!);
    if (!g!.s.winner) await g!.endDay();
    flushPublic();
    if (!g!.s.winner) { phase = 'night'; broadcast(); runNight().catch(console.error); brain?.summarize(g!).catch(console.error); }
  }).finally(() => { if (phase === 'day') { ending = false; broadcast(); } }); // a rule error left it day: let the table press again
}

// AI seats nominate once 提名 opens; humans nominate from their phones.
async function aiNominate(G: Game, id: number) {
  const B = brain!;
  const live = () => id === aiRun && g === G && phase === 'day' && !G.s.winner;
  const seats = () => G.shuffle(G.alive.map((p) => p.seat)).filter((x) => members[x]?.ai);
  let noms = 0;
  for (const x of seats()) {
    await sleep(AI_GAP_MS);
    while (vote && live()) await sleep(300);
    if (!live() || noms >= B.nominationsPerDay) return;
    if (!G.s.players[x].alive || G.s.nominators.includes(x) || G.s.dayOver) continue;
    const r = await B.nominationCall(G, x, noms).catch(() => null);
    const t = B.nomineeOf(G, r);
    if (t < 0 || !live() || vote) continue;
    noms++;
    B.speak(G, x, `我提名${G.s.players[t].name}。${r.say ?? ''}`, 'accuse');
    await aiStep(async () => { await G.nominate(x, t); if (G.s.open) startVote().catch(console.error); });
    while (vote && live()) await sleep(300);
  }
}

// ---------- messages ----------
/** A transcript line. Without a seat, it belongs to whoever tapped 我在说话 (and keeps their claim alive), else nobody. */
function hear(seat: number | null, text: string) {
  if (!g || !text.trim()) return;
  if (seat === null && talker !== null) holdTalker(seat = talker);
  lastHeard = Date.now();
  heard.push({ day: g.s.day, seat, text: text.trim().slice(0, 500), at: lastHeard });
  brain?.hear(g.s.day, seat, text.trim().slice(0, 500));
  heard = heard.slice(-300);
}

/** Handout ends and night 1 starts once every seat has seen its role. */
function maybeBegin() {
  if (phase === 'handout' && ready.size >= members.length) runNight().catch(console.error);
  else broadcast();
}

function onPhone(m: Member, msg: any) {
  const G = g;
  const mySeat = members.indexOf(m);
  if (!G) return;
  const day = prompt.get(mySeat)?.req.kind === 'moonchild' && !pending ? prompt.get(mySeat)!.req : null;
  if (msg.t === 'choose' && ((pending && pending.req.seat === mySeat) || day)) {
    const req = day ?? pending!.req;
    const xs: number[] = msg.seats, rs: string[] = Array.isArray(msg.roles) ? msg.roles : [];
    const skip = req.optional && Array.isArray(xs) && xs.length === 0;
    const bad = !Array.isArray(xs) || (!skip && (xs.length !== req.count || new Set(xs).size !== xs.length || !xs.every((x) => req.options.includes(x))))
      || (req.roles && !skip && (rs.length !== 1 || !req.roles.includes(rs[0])));
    if (bad) { toasts.set(mySeat, '选择不合法'); return broadcast(); }
    if (day) { prompt.delete(mySeat); return act(async () => G.moonchildPick(mySeat, xs[0]), mySeat); }
    const p = pending!; pending = null; p.resolve(xs, req.roles ? rs : undefined);
  } else if (msg.t === 'ask' && phase === 'day' && typeof msg.text === 'string' && msg.text.trim()) { // Artist
    act(async () => { if ((await G.artistAsk(mySeat, msg.text.trim().slice(0, 200))) !== null) wake(deliver('artist')); }, mySeat);
  } else if (msg.t === 'ready' && phase === 'handout') {
    ready.add(mySeat); maybeBegin();
  } else if (msg.t === 'talking' && phase === 'day') { // 我在说话: table mic lines go to this seat
    holdTalker(mySeat); broadcast();
  } else if (msg.t === 'stage' && phase === 'day' && stage !== 'nominate' && humans().includes(mySeat)) { // 进入公聊/进入提名, tap again to take back
    if (!advance.delete(mySeat)) advance.add(mySeat);
    if (enough()) stageGo?.();
    broadcast();
  } else if (msg.t === 'heard' && typeof msg.text === 'string') { // speech-to-text from this player's phone mic
    hear(mySeat, msg.text);
  } else if (msg.t === 'nominate' && phase === 'day' && stage === 'nominate' && !vote) {
    lastAction = Date.now();
    act(async () => { await G.nominate(mySeat, msg.of); if (G.s.open) startVote().catch(console.error); }, mySeat);
  } else if (msg.t === 'hand' && vote && vote.eligible.includes(mySeat)) {
    vote.hands.set(mySeat, !!msg.up); broadcast();
  } else if (msg.t === 'slay' && phase === 'day' && !vote) {
    act(() => G.slay(mySeat, msg.target), mySeat);
  }
}

function onTable(msg: any) {
  if (msg.t === 'addAi' && phase === 'lobby' && makeBrain && members.length < 15) {
    const name = AI_NAMES.find((n) => !members.some((x) => x.name === n));
    if (name) { members.push({ token: Math.random().toString(36).slice(2), name, ws: new Set(), ai: true }); broadcast(); }
  } else if (msg.t === 'removeAi' && phase === 'lobby') {
    const i = members.map((x) => !!x.ai).lastIndexOf(true);
    if (i >= 0) { members.splice(i, 1); broadcast(); }
  } else if (msg.t === 'start' && phase === 'lobby' && members.length >= 5) {
    const aiSeats = members.flatMap((x, i) => (x.ai ? [i] : []));
    brain = aiSeats.length && makeBrain ? makeBrain(aiSeats) : null; planned = false; chatLog = [];
    if (brain) brain.onChat = (seat, text, kind) => { chatLog.push({ name: members[seat]?.name ?? '', text, kind }); broadcast(); };
    Game.create({ names: members.map((x) => x.name), seed: (Date.now() & 0x7fffffff), script: getScript(scriptId) }, makeStoryteller(), agents).then((game) => {
      g = game; pubLog = []; flushed = 0; delivered.clear(); infos.length = 0; voice = [];
      members.forEach(() => infos.push([]));
      phase = 'handout'; ready = new Set(aiSeats);
      say(`欢迎来到${game.s.script.name}。身份已经发到每个人的手机上,请悄悄查看你的身份牌,看完点击准备。`);
      maybeBegin();
    }, (e) => console.error(e));
  } else if (msg.t === 'script' && phase === 'lobby' && scripts.some((x) => x.id === msg.id && x.ok)) {
    scriptId = msg.id; broadcast();
  } else if (msg.t === 'begin' && phase === 'handout') { // table override when a phone has dropped
    ready = new Set(members.map((_, i) => i)); maybeBegin();
  } else if (msg.t === 'endDay' && phase === 'day' && g && !ending) { // during a vote: end the day when it closes
    if (vote) { ending = true; broadcast(); } else endDayNow();
  } else if (msg.t === 'advance' && phase === 'day') { // table: move on to 公聊/提名 now
    stageGo?.();
  } else if (msg.t === 'skipPick' && phase === 'night') { // table: stop waiting for the current night pick
    skipPick?.();
  } else if (msg.t === 'heard' && g && typeof msg.text === 'string') { // speech-to-text from the table mic
    hear(Number.isInteger(msg.seat) ? msg.seat : null, msg.text);
  } else if (msg.t === 'reset') {
    aiRun++; brain = null; chatLog = []; stageGo?.();
    g = null; phase = 'lobby'; members.length = 0; voice = []; heard = []; holdTalker(null); ready = new Set(); pubLog = []; slot = null; vote = null; pending = null; nightDone = true; signal(); broadcast();
  }
}

function snapPhone(m: Member) {
  const seat = members.indexOf(m);
  const base: any = { t: 'state', phase, me: { name: m.name, seat }, roster: members.map((x) => x.name), pubLog };
  if (!g) return base;
  const P = g.s.players, me = P[seat];
  const isAwake = awake.has(seat);
  const pr = prompt.get(seat);
  Object.assign(base, {
    role: { id: me.shownRole, zh: zh(me.shownRole), team: TEAM_ZH[ROLES[me.shownRole].team], ability: ABILITY_ZH[me.shownRole] },
    alive: me.alive, ghostVote: me.ghostVote, ready: ready.has(seat),
    players: P.map((p) => ({ seat: p.seat, name: p.name, alive: p.alive })),
    awake: isAwake, idle: idle.has(seat), buzz: buzz.get(seat) ?? 0, infos: infos[seat],
    prompt: pr ? {
      kind: pr.req.kind, title: KIND_ZH[pr.req.kind] ?? '请选择', nudge: !!pr.nudge, count: pr.req.count, options: pr.req.options, optional: !!pr.req.optional,
      roles: pr.req.roles?.map((id) => ({ id, zh: zh(id), team: TEAM_ZH[ROLES[id].team] })), roleCount: pr.req.roles ? 1 : 0,
    } : null,
    mad: madNotice(g, seat),
    canAsk: phase === 'day' && me.alive && g.ability(me) === 'artist' && !g.s.spent.includes(`artist:${seat}`),
    vote: vote ? { by: vote.by, of: vote.of, canVote: vote.eligible.includes(seat), mine: vote.hands.get(seat) ?? null, endsAt: vote.endsAt } : null,
    talker: phase === 'day' ? talker : null, stage,
    adv: phase === 'day' && stage !== 'nominate' && humans().length ? { ...advCount(), mine: advance.has(seat), can: humans().includes(seat) } : null,
    canNominate: phase === 'day' && stage === 'nominate' && me.alive && !vote && !g.s.nominators.includes(seat) && !g.s.dayOver,
    nominees: g.s.nominees,
    canSlay: phase === 'day' && me.alive && !vote && g.ability(me) === 'slayer' && !g.s.shotUsed.includes(seat),
    toast: toasts.get(seat) ?? null,
    winner: g.s.winner,
  });
  toasts.delete(seat);
  return base;
}
/** What this seat must be mad about today (Cerenovus, or the Pixie's Townsfolk). The Mutant knows its own rule. */
function madNotice(G: Game, seat: number) {
  const m = G.madToday().find((x) => x.seat === seat && x.kind !== 'mutant');
  return m ? { role: zh(m.as), why: zh(m.kind) } : null;
}
function snapTable() {
  return { t: 'state', phase, voice, stage, ending, talker: phase === 'day' && talker !== null && g ? { seat: talker, name: seatName(talker) } : null,
    adv: phase === 'day' && stage !== 'nominate' && humans().length ? advCount() : null, scripts, script: scriptId, ready: { done: ready.size, total: members.length }, roster: members.map((x) => x.name), ai: members.map((x) => !!x.ai), canAi: !!makeBrain, chat: chatLog.slice(-40), pubLog, slot, day: g?.s.day ?? 0,
    alive: g ? g.s.players.map((p) => ({ name: p.name, seat: p.seat, alive: p.alive })) : [],
    vote: vote ? { by: seatNameSafe(vote.by), of: seatNameSafe(vote.of), done: vote.hands.size, total: vote.eligible.length } : null,
    lastVote: lastVote && g ? { of: seatNameSafe(lastVote.of), count: lastVote.count } : null, url: joinUrl() };
}
const seatNameSafe = (s: number) => (g ? seatName(s) : '');

function broadcast() {
  for (const m of members) for (const w of m.ws) if (w.readyState === 1) w.send(JSON.stringify(snapPhone(m)));
  const t = JSON.stringify(snapTable());
  for (const w of tables) if (w.readyState === 1) w.send(t);
}

// ---------- http ----------
const PORT = Number(process.env.PORT ?? 3000);
const lanIp = () => Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address ?? 'localhost';
const joinUrl = () => `http://${process.env.HOST_IP ?? lanIp()}:${PORT}/`;
const pub = new URL('./public/', import.meta.url);
const server = http.createServer(async (req, res) => {
  const u = (req.url ?? '/').split('?')[0];
  if (u === '/qr.svg') { res.setHeader('content-type', 'image/svg+xml'); return res.end(await QRCode.toString(joinUrl(), { type: 'svg', margin: 1 })); }
  if (u === '/tts') { const t = new URL(req.url!, 'http://x').searchParams.get('t')?.slice(0, 300); const b = t ? await tts(t) : null; if (!b) { res.statusCode = 204; return res.end(); } res.setHeader('content-type', 'audio/mpeg'); return res.end(b); }
  const file = u === '/' ? 'index.html' : u === '/table' ? 'table.html' : null;
  if (!file) { res.statusCode = 404; return res.end(); }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(fs.readFileSync(new URL(file, pub)));
});
const wss = new WebSocketServer({ server });
wss.on('connection', (ws, req) => {
  if (req.url?.startsWith('/ws-table')) {
    tables.add(ws); ws.on('close', () => tables.delete(ws));
    ws.on('message', (d) => { try { onTable(JSON.parse(String(d))); } catch (e) { console.error(e); } });
    ws.send(JSON.stringify(snapTable()));
    return;
  }
  let me: Member | null = null;
  ws.on('close', () => me?.ws.delete(ws));
  ws.on('message', (d) => {
    let msg: any; try { msg = JSON.parse(String(d)); } catch { return; }
    if (msg.t === 'join') {
      me = members.find((x) => x.token === msg.token) ?? null;
      if (!me) {
        const name = String(msg.name ?? '').trim().slice(0, 8);
        if (phase !== 'lobby' || !name || members.length >= 15 || members.some((x) => x.name === name)) return ws.send(JSON.stringify({ t: 'error', msg: phase !== 'lobby' ? '游戏已开始' : '名字为空、重复或人数已满' }));
        me = { token: Math.random().toString(36).slice(2) + Date.now().toString(36), name, ws: new Set() };
        members.push(me);
      }
      me.ws.add(ws);
      ws.send(JSON.stringify({ t: 'token', token: me.token }));
      return broadcast();
    }
    if (me) onPhone(me, msg);
  });
});

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()!)) {
  server.listen(PORT, () => console.log(`phones: ${joinUrl()}   speaker: http://localhost:${PORT}/table   storyteller: ${useAi ? ST_MODEL : 'rules (no ANTHROPIC_API_KEY)'}`));
}
const heardLog = () => heard; // tests
export { server, heardLog };
