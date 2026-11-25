// Mandarin TTS, mp3 cached on disk by text hash. Order: cache, Azure (key), edge-tts (pip install edge-tts, keyless, same voices), else null (client uses browser voice).
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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
  if (!key || !region) return edge(text, f);
  const ssml = `<speak version="1.0" xml:lang="zh-CN"><voice name="${VOICE}"><prosody rate="${RATE}" pitch="${PITCH}">${esc(text)}</prosody></voice></speak>`;
  try {
    const r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: { 'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'botc' },
      body: ssml,
    });
    if (!r.ok) return edge(text, f);
    const b = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(f, b);
    return b;
  } catch { return edge(text, f); }
}

// edge-tts CLI; ponytail: one process per uncached line (~1s), fine for a table game; null if not installed.
function edge(text: string, f: URL): Promise<Buffer | null> {
  return new Promise((res) => {
    execFile(process.env.EDGE_TTS ?? 'edge-tts', ['--voice', VOICE, `--rate=${RATE}`, `--pitch=${PITCH.replace('%', 'Hz')}`, '--text', text, '--write-media', fileURLToPath(f)], { timeout: 20000 }, (err) => {
      if (err || !fs.existsSync(f)) { fs.rmSync(f, { force: true }); return res(null); }
      res(fs.readFileSync(f));
    });
  });
}
