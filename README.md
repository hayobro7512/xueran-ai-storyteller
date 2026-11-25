# 血染钟楼 AI 说书人 (private, free, for our own group)

In-person Trouble Brewing (暗流涌动) with no human storyteller. A laptop runs the table screen and speaker; each player uses their phone.

## Run a game
```
cd web && npm i && npm start      # loads ../.env (ANTHROPIC_API_KEY) if present
```
1. Open `http://localhost:3000/table` on the laptop. Everyone on the same wifi scans the QR code.
2. iPhones: turn silent mode off (or use an earbud) so the wake beep plays. Tap 🔔 in the lobby to test.
3. Optional: +AI on the table screen fills empty seats (needs the API key).
4. Start. At night only your phone wakes you; every role slot lasts 15s so timing leaks nothing.

No key = free code-only storyteller, no AI seats. With a key: Claude storyteller (~$0.001/game) and AI seats (~$0.2-0.7 per AI-filled game).

## Parts
- `engine/` rules engine, all 22 roles, 5-15 players (`npm test`: 27 tests)
- `storyteller/` balance meter + Claude storyteller (`npm test`, `node src/selfplay.ts --st rules --games 300`)
- `players/` AI fill-in players
- `web/` server + phone/table pages (`npm test`: bot-phone game + AI-seat game)
- `research/` storyteller craft, in-person design, existing AI games, AI players

## Not done
Real-phone test, Chinese voice for the speaker (Deepgram in linklane is English-only), balance tuning with real games, Travellers/jinxes, WeChat mini-program (web page opens inside WeChat for now).
Role names/text belong to The Pandemonium Institute: keep this private and free unless licensed.
