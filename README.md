# VoiceMatch

Speak (or type) anything; the perfect meme sound effect plays back.

The web app listens for English and Mandarin and plays matching sounds from [soundbuttonsworld.com](https://soundbuttonsworld.com). You can switch languages between phrases while the orb is listening.

## How it works

1. **Tap the orb** — it stays in listening mode (red) until you tap to stop.
2. **Speak a sentence** — pause for about half a second to finish a phrase. Try “I dropped my phone,” then “我终于赢了！” The app shows the transcript and plays a sound for up to four seconds.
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

With an API key, the browser detects speech locally and sends short microphone clips to the server for OpenAI transcription. It trims quiet gaps and splits continuous speech into clips of up to 15 seconds. Background noise can trigger a clip. The server forwards audio in memory to `gpt-transcribe` with English and Chinese language hints. Transcription is billed separately from sound matching. The matcher reads the original text in either language. Tap again to stop listening and discard pending speech.

Without a key, the first microphone tap loads the on-device English recognizer (about 45 MB). If automatic transcription fails, tap again for on-device English or reload to retry automatic detection. You can type in either language. Local matching recognizes a limited set of Chinese phrases when AI matching is unavailable.

## macOS desktop pet

Open **build/VoiceMatch Pet.app** to put the animated headphone fish on your desktop. To build and open it from a checkout, run `npm run pet` on a Mac with Node.js and the Xcode Command Line Tools. Use `npm run pet:build` to build the app by itself. After building, the app runs independently of the browser and Node server.

On first launch, allow Microphone and Speech Recognition. The fish listens for English automatically. Try saying “play Vine Boom.” Its mouth opens wide when you speak loudly, and it bobs to the beat while a clip plays. The microphone and live transcript stay active during playback. Finish another phrase to switch to its sound.

Click the fish to pause or resume, drag it to move, and right-click it or open the fish menu to quit. The desktop app uses the shared local sound-matching rules. Apple Speech transcribes on-device when available and may use Apple’s speech service otherwise. Sound playback requires internet access.

## Deployment

Use a Node.js host with the start command `node server.mjs`. Set `PUBLIC_ORIGIN` to the public HTTPS origin and store `OPENAI_API_KEY` in the host’s environment settings. The server uses the host’s `PORT` or defaults to 8000.

## File map

- [`index.html`](index.html) — interface, speech recognition, local matching, and playback
- [`sounds.mjs`](sounds.mjs) — sound catalog shared by the browser and server
- [`speech-processor.js`](speech-processor.js) — microphone buffering and silence detection
- [`server.mjs`](server.mjs) — local web server, transcription and matching endpoints
- [`sounds.md`](sounds.md) — sound trigger map (priority, conditions, example phrases)

## Notes

- On playback, the server streams the selected MP3 from Sound Buttons World. It stores no audio files on disk. Playback requires the sound host to be reachable. Use **View source** on a match to visit the original sound page.
