# VoiceMatch

Speak (or type) anything; the perfect meme sound effect plays back.

A single-page app that uses the Web Speech API to listen continuously, classifies what you said, and plays a matching sound from [soundbuttonsworld.com](https://soundbuttonsworld.com). The orb keeps listening until you tap it again.

## How it works

1. **Tap the orb** — it stays in listening mode (red) until you tap to stop.
2. **Speak a sentence** — 500 ms after the recognizer finalizes the sentence, the matched sound plays (capped at 4 s).
3. **Or type** — same matcher runs over the text input.

The matcher tries, in order:
- **Named requests** — type or say “play” followed by a clip title to select it directly.
- **Laugh detection** — a standalone laugh rotates among cartoon, crowd and meme laughs. A sentence like “nobody laughed” goes through the normal matcher.
- **AI matching** — with a key configured, the local server sends the current sentence, up to four preceding sentences, the catalog and recent match names to OpenAI’s GPT-6 Luna. Spoken and typed sentences share one memory in the current tab. Refreshing clears it. The matcher uses earlier sentences to interpret follow-ups and favors a fresh clip when several fit. If the request fails or the key is blank, the browser uses local rules and can look back for simple follow-ups.
- **Comic reactions** — the AI picks a direct match and identifies the kind of moment. For playful moments, the board usually improvises from clips suited to that beat. A dropped sandwich can cue a cartoon power ballad. It favors clips outside the last six matches, then the least-used eligible clips in this tab. Named requests and replay select the exact clip.
- **Keyword/phrase scoring** — local matching scores names, phrases and keywords in [the catalog](sounds.mjs) and uses everyday cues to recognize the same comic beats. Direct sound-name mention = 12 pts, phrase = 5 pts, keyword = 1 pt. Clips from the last six matches receive a four-point penalty. Stem matching (`crash*` matches *crash/crashed/crashing*).
- **Favorites boost** — 12 hand-picked favorites get +3 to score on any organic hit.
- **Sentiment fallback** — if no keyword scores, route by emotional tone (happy → Ahhhhh, sad → Sad Violin, confused → Wait What, etc.).
- **Trolling random** — last resort, with a witty 1-sentence roast.

## Run locally

Create a file named `.env` in the project directory and add `OPENAI_API_KEY=your-key`. Leave the value blank to use local matching only.

Start the local server with Node.js 22.9 or newer. Restart it after changing the key.

```bash
node server.mjs
```

Open http://localhost:8000 and tap the orb. Allow the site to use your microphone. On macOS, the browser also needs access under **System Settings → Privacy & Security → Microphone**.

For on-device transcription, select **Download on-device English speech** when offered. Once the download finishes, tap the orb again. VoiceMatch uses the installed English pack for transcription. With AI matching enabled, it still sends the resulting text to the matcher.

## Deployment

Use a Node.js host with the start command `node server.mjs`. Set `PUBLIC_ORIGIN` to the public HTTPS origin and store `OPENAI_API_KEY` in the host’s environment settings. The server uses the host’s `PORT` or defaults to 8000.

## File map

- [`index.html`](index.html) — interface, speech recognition, local matching, and playback
- [`sounds.mjs`](sounds.mjs) — sound catalog shared by the browser and server
- [`server.mjs`](server.mjs) — local web server and OpenAI matching endpoint
- [`sounds.md`](sounds.md) — sound trigger map (priority, conditions, example phrases)

## Notes

- On playback, the server streams the selected MP3 from Sound Buttons World. It stores no audio files on disk. Playback requires the sound host to be reachable. Use **View source** on a match to visit the original sound page.
