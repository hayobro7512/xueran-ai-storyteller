# 血染钟楼 AI 说书人 (free, non-commercial fan project)

In-person 血染钟楼 with no human storyteller. Scripts: 暗流涌动 (Trouble Brewing) and 江城·决 (12p and up, all 15 extra roles); 江城·启 and 梦殒春宵 are in scripts/ but not playable yet. A laptop runs the table screen and speaker; each player uses their phone.

## Run a game
Needs Node 24+ (runs .ts directly).
```
git clone https://github.com/hayobro7512/xueran-ai-storyteller && cd xueran-ai-storyteller/web
npm i && npm start      # npm i also installs ../storyteller; loads ../.env if present
```
For AI storyteller and AI seats, put your own key in `.env` at the repo root: `ANTHROPIC_API_KEY=...` (never commit it; .env is gitignored).
1. Open `http://localhost:3000/table` on the laptop. Everyone on the same wifi scans the QR code.
2. iPhones: turn silent mode off (or use an earbud) so the wake beep plays. Tap 🔔 in the lobby to test.
3. Pick the script on the table screen. Optional: +AI fills empty seats (needs the API key).
4. Keep the table laptop's mic on (听写): the day goes 私聊 → 公聊 (free talk; tap 我在说话 on your phone so it knows who is speaking) → 提名, and the storyteller and AI seats listen, e.g. to judge 洗脑 madness and when to end the day.
5. Start. At night only your phone wakes you; every role slot lasts 15s so timing leaks nothing.

Voice (Yunjian, free, no key): `pip install edge-tts`, then once `node web/prerender.ts` (~2 min) to save the fixed lines. Optional official route: AZURE_SPEECH_KEY + AZURE_SPEECH_REGION in .env. Other voice: TTS_VOICE=zh-CN-YunxiaNeural.

No key = free code-only storyteller, no AI seats. With a key: Claude Sonnet storyteller and AI seats (~$0.2-0.7 per AI-filled game).

## Parts
- `engine/` rules engine, all 22 roles, 5-15 players (`npm test`: 27 tests)
- `storyteller/` balance meter + Claude storyteller (`npm test`, `node src/selfplay.ts --st rules --games 300`)
- `players/` AI fill-in players
- `web/` server + phone/table pages (`npm test`: bot-phone game + AI-seat game)
- `research/` storyteller craft, in-person design, existing AI games, AI players

## Not done
Real-phone test, balance tuning with real games, Travellers/jinxes, WeChat mini-program (web page opens inside WeChat for now).
Unofficial fan project, not affiliated with The Pandemonium Institute, which owns Blood on the Clocktower and its role names and text. Free and non-commercial.
