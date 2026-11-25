// Minimal Anthropic Messages client (no deps). Tracks cost per model.
export const PRICES: Record<string, [number, number]> = { // USD per million tokens [in, out]
  'claude-haiku-4-5': [1, 5],
  'claude-haiku-5-5': [1, 5],
  'claude-sonnet-5-5': [2, 10],
};

export class Llm {
  cost = 0;
  calls = 0;
  tokens = { in: 0, out: 0 };
  model: string;
  key: string;
  constructor(model: string, key = process.env.ANTHROPIC_API_KEY ?? '') {
    this.model = model;
    this.key = key;
    if (!key) throw new Error('ANTHROPIC_API_KEY missing (run with node --env-file=../.env)');
  }

  async ask(system: string, user: string, maxTokens = 700): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': this.key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: this.model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] }),
      });
      if (res.status === 429 || res.status >= 500) {
        if (attempt >= 5) throw new Error(`API ${res.status}`);
        await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
        continue;
      }
      if (!res.ok) throw new Error(`API ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const j: any = await res.json();
      const [pi, po] = PRICES[this.model] ?? [3, 15];
      this.calls++;
      this.tokens.in += j.usage.input_tokens;
      this.tokens.out += j.usage.output_tokens;
      this.cost += (j.usage.input_tokens * pi + j.usage.output_tokens * po) / 1e6;
      return (j.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
    }
  }

  /** Ask for one JSON object; returns null if the reply has none. */
  async json<T = any>(system: string, user: string, maxTokens?: number): Promise<T | null> {
    // Retry once on bad/truncated JSON, with a bigger cap and a reminder.
    for (let attempt = 0; attempt < 2; attempt++) {
      const t = await this.ask(system, attempt ? user + '\n\nYour last reply was not valid JSON (maybe cut off). Reply with ONE short JSON object only.' : user, attempt ? (maxTokens ?? 700) * 2 : maxTokens);
      const a = t.indexOf('{'), b = t.lastIndexOf('}');
      if (a < 0 || b < a) continue;
      try { return JSON.parse(t.slice(a, b + 1)); } catch { /* retry */ }
    }
    return null;
  }
}
