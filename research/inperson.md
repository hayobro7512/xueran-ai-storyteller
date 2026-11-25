# In-person night flow, WeChat mini-program, Chinese voice (task 1836)
Status: first pass from web search + linklane read. Items marked VERIFY need a real test.

## 1. In-person night design
Setup: one "table" device (laptop/speaker) = the AI storyteller; each player has a phone with a web page / mini-program showing only their own info.

Night loop (per role, in script order from the rules engine):
1. Table speaker says a **fixed-length** cue: "Everyone close your eyes." Phones show a neutral "night" screen; haptic buzz tells a player it's their turn (silent, no names spoken aloud).
2. Wake by **phone, not voice**: the targeted phone vibrates + shows "You are awake" and their prompt (info, or pick targets). Nobody else's screen changes.
3. Player acts, taps confirm. Phone sleeps.
4. **Timing rule (the leak fix):** every role slot has the same minimum duration (e.g. 12-20 s) whether the role is in play, dead, drunk/poisoned or absent. Absent/dead roles still get a dummy "wake" on a random phone-less timer (table speaker only). Never end early on fast taps; wait out the slot. Drunk/poisoned players get a normal-looking prompt with false info.
5. Speaker audio is generic ("the next player may check their phone"). Names/roles never go through the shared speaker. Optional: earphones for players who want voice.
6. Day: speaker narrates deaths, opens nominations; votes by phone (hidden until reveal if wanted).
Risks: phone light/buzz audible in a quiet room (use screen-dim + vibrate only on that phone, keep all phones face-down); players peeking at others' screens; a phone dying; AI answering too slowly breaks pacing, so precompute the night script.

## 2. WeChat mini-program feasibility
Findings are from blog/Q&A sources (old, not official); VERIFY in the WeChat open docs and admin console.
- Personal-account mini-programs can be registered. No WeChat Pay, no phone-number API; **social/chat/game-ish categories may be restricted for individuals** (sources disagree; check the category list in the console). A party-game helper may need a tool/lifestyle category.
- Realtime: `wx.connectSocket` is **wss only**, and the domain must be added to the server-domain whitelist (and typically needs ICP filing for mainland domains). Reports say personal accounts may change server domains only ~5 times/month.
- Cloud dev (云开发) is reported usable by individuals, with free quota limits. Database realtime listeners (watch) give realtime without your own server. VERIFY current quota and whether watch is enough for ~15 phones.
- Options: (a) cloud dev + DB watch: no domain/filing, easiest, quotas limited; (b) own server + wss: needs filed domain + TLS, full control, can host the engine; (c) **skip the mini-program: a mobile web page (PWA)** opened by QR code. No review, no filing, works in WeChat's browser. 
**Recommendation:** build a web page first (c); the engine is headless TS so the UI is swappable. Revisit a mini-program only if the human needs it for distribution.

## 3. Does linklane's Deepgram voice agent speak Chinese?
What linklane uses (evals/voice-vendors.md, evals/grade-809/call.mjs): Deepgram **Flux** for hearing, and **Aura** `aura-2-arcas-en` for speech. That is English-only as configured.
- Aura-2 TTS: documented languages are English, Spanish, German, French, Dutch, Italian, Japanese. **No Mandarin** ([Deepgram TTS models](https://developers.deepgram.com/docs/tts-models-languages-overview)).
- Deepgram's newer Flux TTS lists Mandarin (also Taiwanese Mandarin, Cantonese), marked **Early Access** ([Flux TTS voices](https://developers.deepgram.com/docs/flux-tts/voices)).
- Flux STT Mandarin support: sources conflict ([languages page](https://deepgram.com/languages) says yes for voice agents; a [Cognigy list](https://docs.cognigy.com/voice-gateway/references/tts-and-stt-vendors) omits it). VERIFY with a test call. Deepgram Nova-3/Nova-2 STT has had Mandarin before.
**Answer:** not as linklane is configured. Chinese would need a config change plus (Flux TTS early access, or another vendor) and a test. Since night uses phones, voice is optional: the table speaker could use pre-rendered Chinese TTS clips (any vendor) instead of a live voice agent.
