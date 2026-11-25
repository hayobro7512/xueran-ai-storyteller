// Storyteller judgment from what was said at the table (speech-to-text lines).
// Two calls: is the day over, and did a mad player (Cerenovus 洗脑, Pixie, Mutant) break madness.
// No key or a failed call returns null, and the caller uses its own rule (timer / no penalty).
import Anthropic from '@anthropic-ai/sdk';
import { ROLES, roleIds, type Game, type Mad } from '../../engine/src/index.ts';

export interface Heard { day: number; seat: number | null; text: string; at: number }

const SYSTEM = `你是《血染钟楼》的说书人，正在主持一局线下中文游戏。你会读到白天桌上的发言记录（语音转文字，可能有错字）。
按照说书人的惯例做判断：公正、果断、让游戏节奏流畅。只用 JSON 回答。`;

const lines = (g: Game, xs: Heard[]) => xs.map((h) => `${h.seat === null ? '某人' : `${h.seat + 1}号 ${g.s.players[h.seat].name}`}：${h.text}`).join('\n') || '（没有记录）';

export function judge(opts: { model?: string; client?: Anthropic } = {}) {
  const model = opts.model ?? 'claude-sonnet-5-5';
  const client = opts.client ?? new Anthropic({ timeout: 20_000, maxRetries: 1 });

  async function ask<T>(prompt: string, schema: object): Promise<T | null> {
    try {
      const res = await client.messages.create({
        model, max_tokens: 1000, system: SYSTEM, messages: [{ role: 'user', content: prompt }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema: schema as Record<string, unknown> } },
      });
      const text = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      return JSON.parse(text) as T;
    } catch (e) {
      console.error('[judge]', (e as Error).message);
      return null;
    }
  }

  return {
    /** Should the storyteller close the day now? `say` is the line to announce it. */
    dayEnd: (g: Game, heard: Heard[], quietSec: number) => ask<{ end: boolean; say: string; reason: string }>(
      `第 ${g.s.day} 天。存活 ${g.alive.length} 人。今天已提名：${g.s.nominees.map((s) => `${s + 1}号`).join('、') || '无'}。` +
      `已经 ${quietSec} 秒没有新的提名。\n最近发言：\n${lines(g, heard.slice(-30))}\n\n` +
      `大家是否已经说完、没有人还想提名？如果是，结束白天（end=true），并给出一句说书人宣布入夜前的话（say）。如果还有人在讨论或明显想提名，end=false。`,
      { type: 'object', properties: { end: { type: 'boolean' }, say: { type: 'string' }, reason: { type: 'string' } }, required: ['end', 'say', 'reason'], additionalProperties: false }),

    /** Did a mad player break their madness today? broke=true lets the storyteller punish them (or, for the Pixie, deny the ability). */
    madness: (g: Game, m: Mad, heard: Heard[]) => {
      const who = `${m.seat + 1}号 ${g.s.players[m.seat].name}`;
      const as = ROLES[m.as]?.zh ?? m.as;
      const rule = m.kind === 'mutant'
        ? `${who} 今天必须"疯狂"地表现得自己不是外来者：如果他声称或承认自己是任何外来者（${roleIds('outsider', g.s.script).map((x) => ROLES[x].zh).join('、')}），就是没有遵守疯狂。`
        : `${who} 今天被要求"疯狂"地证明自己是【${as}】：必须努力让大家相信他是这个角色。如果他明确否认、声称自己是别的角色，或完全不提，就是没有遵守疯狂。`;
      return ask<{ broke: boolean; reason: string }>(`${rule}\n今天的发言：\n${lines(g, heard.filter((h) => h.day === g.s.day))}\n\n他是否违反了疯狂（broke）？证据不足时判 false。`,
        { type: 'object', properties: { broke: { type: 'boolean' }, reason: { type: 'string' } }, required: ['broke', 'reason'], additionalProperties: false });
    },
  };
}
export type Judge = ReturnType<typeof judge>;
