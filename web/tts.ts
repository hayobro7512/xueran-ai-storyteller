// Mandarin TTS: Azure Speech REST, mp3 cached on disk by text hash. No key + no cache hit => null (client falls back to browser voice).
import fs from 'node:fs';
import crypto from 'node:crypto';

const DIR = new URL('./tts-cache/', import.meta.url);
const VOICE = process.env.TTS_VOICE ?? 'zh-CN-YunjianNeural'; // calibrate: try zh-CN-YunyeNeural / XiaoxiaoNeural
const RATE = process.env.TTS_RATE ?? '-10%', PITCH = process.env.TTS_PITCH ?? '-8%';
const esc = (s: string) => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));

export async function tts(text: string): Promise<Buffer | null> {
  fs.mkdirSync(DIR, { recursive: true });
  const f = new URL(crypto.createHash('sha1').update(VOICE + RATE + PITCH + text).digest('hex') + '.mp3', DIR);
  if (fs.existsSync(f)) return fs.readFileSync(f);
  const key = process.env.AZURE_SPEECH_KEY, region = process.env.AZURE_SPEECH_REGION;
  if (!key || !region) return null;
  const ssml = `<speak version="1.0" xml:lang="zh-CN"><voice name="${VOICE}"><prosody rate="${RATE}" pitch="${PITCH}">${esc(text)}</prosody></voice></speak>`;
  try {
    const r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: { 'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'botc' },
      body: ssml,
    });
    if (!r.ok) return null;
    const b = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(f, b);
    return b;
  } catch { return null; }
}
