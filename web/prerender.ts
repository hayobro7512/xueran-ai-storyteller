// Pre-render every fixed storyteller line into tts-cache: node prerender.ts  (Azure key or edge-tts needed)
import fs from 'node:fs';
import { ROLES, TROUBLE_BREWING, loadScript, type Script } from '../engine/src/index.ts';
import { tts } from './tts.ts';

const dir = new URL('../scripts/', import.meta.url);
const scripts: Script[] = [TROUBLE_BREWING, ...fs.readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => { try { return [loadScript(JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')))]; } catch { return []; } })] // unplayable scripts skipped;
const lines = new Set(['天黑了,请所有人闭上眼睛。', '入夜了,请所有人闭上眼睛。', '爪牙请睁眼,确认你的恶魔。', '爪牙请闭眼。', '恶魔请睁眼,确认你的爪牙,并查看三个伪装身份。', '恶魔请睁眼。', '恶魔请闭眼。', '现在是私聊时间。', '私聊结束,现在开始公聊。', '请准备总结发言。', '现在按座位顺序轮流发言。', '发言结束,现在开放提名。', '天色已晚,今天的讨论到此为止。', '什么也没发生。']);
for (let n = 1; n <= 15; n++) { lines.add(`请${n}号发言。`); }
for (const s of scripts) for (const r of s.roles) { const z = ROLES[r].zh; lines.add(`${z},请睁眼。`); lines.add(`${z},请闭眼。`); }
let ok = 0, bad = 0;
for (const t of lines) (await tts(t)) ? ok++ : (bad++, console.error('failed:', t));
console.log(`${ok} rendered/cached, ${bad} failed, of ${lines.size}`);
process.exit(bad ? 1 : 0);
