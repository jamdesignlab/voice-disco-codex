# Voice Disco · Codex edition

Build a track by speaking directions, humming a melody, and singing into your microphone. Codex turns directions into score edits. The browser renders the music and a reactive 3D projection.

An independent, open-source studio inspired by the Google team's Voice Disco demo.

## Watch both demos

| Google's Voice Disco | Voice Disco with Codex |
| --- | --- |
| [Watch Google's original post](https://x.com/Google/status/2134039753381285922) | [![Preview of Voice Disco turning a hum into a lead](docs/media/demo-preview.gif)](https://github.com/jamdesignlab/voice-disco-codex/releases/download/v1.0.0/voice-disco-codex-demo.mp4) |
| Google's demo shows a track taking shape through spoken directions, humming and singing, with the music and visuals changing as the session progresses. | This session starts with an empty score. Spoken directions build the arrangement, a hummed phrase becomes the synth lead, and a vocal take joins the mix. The 3D scene follows the live score. |

[Watch the full Codex demo with sound](https://github.com/jamdesignlab/voice-disco-codex/releases/download/v1.0.0/voice-disco-codex-demo.mp4)

The recording uses prerecorded GPT speech for the directions and original, synthesized hummed and sung parts fed through the browser’s microphone input. Codex processes the directions during the take. It follows the same performance workflow shown in Google’s demo, with this project’s own arrangement, sound and visuals.

## Start playing

Use Node.js 22.22 or newer and a current desktop Chrome browser. For natural language, use an existing, signed-in [Codex CLI](https://developers.openai.com/codex/cli/). Download and extract the project or clone it. On a Mac you can open **Open Voice Disco.command**. Keep the terminal open while playing. On any supported platform, run the following from the directory containing this README.

```sh
node server/index.mjs
```

Open the [live session](http://127.0.0.1:47392/?live) in a current desktop Chrome window. The Mac launcher opens this view directly. Use headphones. Press **Control C** in the terminal to stop the server. If the port is busy, `node server/index.mjs 47400` uses [port 47400](http://127.0.0.1:47400/?live) instead. The server only listens on the local machine.

- The app ships with all the sounds it needs. No npm install, build step or API key is required.
- The live view starts with an empty score, visible Codex events, a moving note display and a lead that can only come from the microphone. The [home page](http://127.0.0.1:47392/) has a separate **Play demo** button for an instrumental preset that runs locally.
- **Start listening** uses an already signed-in Codex CLI. Allow the browser microphone prompt. Wear headphones, speak one direction and give the app a moment to respond. Watch the input meter and the score. A preview can be audible before the final edit. See the [recording guide and latency measurements](docs/session.md).
- **H** and **V** record a single local take. These work without Codex. Use them if you want to keep a particular recording entirely on your computer. Let the mic prompt appear before singing and leave a short silence after the last note.
- The keyboard button or **/** sends typed natural language to Codex. With **C** you can enter score commands locally. This also works with the microphone off.

For natural language, sign in to Codex with ChatGPT. The test machine used Codex CLI 0.179.0. The CLI must support app-server, isolated tools and Fast or Ultrafast access. For speech, it must offer audio input with GPT-6.3 Astra. On the test account, Astra Fast hears each cue and GPT-6.2 Sol Ultrafast writes the score. Typed cues go straight to a fast score writer. Run `npm run doctor` to see the routes available on your account. The app uses ordinary Codex turns without a realtime API, a separate API key, a browser speech recognizer or persistent settings changes.

**Account usage** depends on your plan. A spoken direction usually uses two short Codex turns. Typed directions use one. [Fast and Ultrafast](https://developers.openai.com/codex/speed/) can consume more of your allowance. The server checks the model and tier before sending content. If they are unavailable, the local instruments, score editor, recording controls and WAV export still work.

Only Codex is implemented and tested. The [adapter](server/codex.mjs) could be adapted for Claude or Gemini Antigravity.

Press **C** to see the score as you play. The clock at the top measures microphone activity or elapsed time waiting for Codex. A cyan line shows a validated edit as soon as it is available. Once the reply finishes, the log shows the score program and transcript. During a local take the pitch panel follows the notes, including duration, frequency and the nearest beat value. The four output meters use levels from the playing tracks.

## Test your setup in two minutes

| Command | What it checks | Sends a prompt |
| --- | --- | --- |
| `npm test` | Offline signal processing, score edits, timing, server boundaries, release files and simulated protocol responses | No |
| `npm run doctor` | Sound bank, signed-in Codex and available input modes | No |
| `npm run check:codex` | A typed request to add bass, then a half-second stereo render | Yes |
| `npm run demo` | Write an instrumental example to `out/voice-disco.wav` | No |

To try your voice, record a short cue such as “Add bass and keep the chords” and run `npm run check:codex -- --audio "/path/to/my-cue.wav"`. This optional check uses an existing FFmpeg and sends that recording to Codex. You can also try the same cue right in the browser after adding chords.

If the setup check cannot find Codex, open the app from a terminal where `codex --version` works. If you cannot hear a new part, check mute and solo in **M**, try **Play demo** in a fresh tab and check the browser’s microphone permission. On a machine without Codex, you can use the demo, the score editor, the mixer, local takes and WAV export.

## Try the sequence

Start from an empty score. The session begins in D minor at 122 BPM. You can use your own words. The right column gives an alternative you can run with **C**. Each row is a separate step.

| Speak or perform | Local score command or control |
| --- | --- |
| Start with disco chords on a synthesizer | `play chords` |
| Hold D minor seven for two bars, then F major seven and G | `progression Dm7 Dm7 Fmaj7 G` |
| Make it an organ with a Leslie and phaser | `tone chords organ` |
| Bring in a bass line, then give the bass a live feel | `play bass` then `tone bass live` |
| Add a classic house piano and tap out the rhythm with your voice | `tone piano house` then `arm piano` |
| Give me a sparkling arpeggio | `play arp` |
| Add a tambourine | `play tambourine` |
| Let me sing the lead. Wait for the prompt, then hum a phrase | **H** |
| Bring in live drums | `play drums` |
| Let me record a vocal. Wait for the prompt, then sing | **V** |
| Make the voice higher and brighter | `tone vocal high` |
| Finish with a vocal duet | `tone vocal coda` |

The duet is an optional way to end a performance. It plays a held vowel in two registers. It needs an existing vocal. It does not stop the transport automatically.

Try a custom bass riff with `grid bass D2 . . D3 . . A2 . D2 . . . A2 . D3 .`. Each slot is a sixteenth note. Use `~` to extend the last note and `.` for a rest. Percussion uses `x` for a hit. Patterns accept 16, 32 or 64 slots. See [the complete grammar](core/program.mjs) and [instrument list](core/score.mjs). A program is an edit to the running musical score. It cannot execute shell commands or JavaScript.

| Key | Action |
| --- | --- |
| Space | Toggle continuous listening |
| H or V | Capture a lead or vocal |
| P or U | Pause or resume, or undo the last change |
| C or M | Open the score or the mixer |
| / | Type a direction |
| F | Fullscreen |
| ? | Show examples and controls |
| Escape | Dismiss the current panel or cancel an armed take |

The controls fade when you leave the pointer still. Move it or tap to bring them back. The mixer has tempo, part levels, mute, solo, a guide sound for humming, vocal sounds and **Save WAV**. Export renders one complete loop as 48 kHz stereo, with a warm-up pass for the effects. It includes a recorded vocal if it is playing. It does not capture your spoken directions. Save before reloading the page.

## What runs where

1. The browser sends the microphone through an AudioWorklet. A local worker tracks signal level and pitch, finds phrase boundaries, and turns a monophonic rhythm, melody or vocal into notes. A visual trace and optional guide sound respond during capture. The final part is quantized after the phrase ends. A long cue or overlapping voices can confuse the detector.
2. During continuous listening, foreground phrases classified as speech go to the local Node server. The [orchestrator](server/orchestrator.mjs) opens short-lived turns through [Codex app-server](https://developers.openai.com/codex/app-server/) over standard input and output. The audio model gets a short WAV and a score summary. It returns a transcript and a possible reversible preview. The score writer independently receives the words and the original score summary. The browser applies its validated score program, correcting or undoing a preview if needed. Tools are disabled for both models.
3. A sample clock in the browser schedules the score on sixteenth notes. The mixer combines local instruments, oscillators, envelopes, rotary speaker modulation, phaser and room effects. A pitch tracker, pitch-synchronous resynthesis and spectral processing change a recorded vocal. **Higher** shifts pitch and color. It can sound artificial and can shift some of the band with the singer on mixed inputs.
4. The WebGL 2 scene uses the playing score and microphone data. Chords, bass, melody and percussion drive different parts of the tunnel. A simpler 2D renderer is available if WebGL is unavailable. The level meters are computed from app parts.

**Privacy and use.** Speech and typed cues use the signed-in Codex account and can consume account usage. Continuous listening can send nearby sounds and music if they are classified as speech. Turn it off before private conversations. Use the local take controls with listening off if you want to avoid that risk. The app keeps takes in memory in this tab. It does not save microphone input on the server. The test utilities described below write local artifacts and send speech to Codex only when you select a Codex test mode.

## Record a live performance

Use an existing Chrome browser, Playwright module, FFmpeg and FFprobe. Prepare a local recording with a few seconds of silence at each end. Use audio you have permission to process. This command sends spoken cues to Codex.

```sh
npm run record:live -- --codex --input "/path/to/performance.wav" --out out/take
```

Open `out/take/index.html` to switch between the microphone, the app mix and the isolated lead. The [recording guide](docs/session.md) covers a local-only hum test, a complete sequence to try, microphone timing and recording an MP4.

## Test in a browser

With a local Playwright module and Chrome, `npm run check:studio` covers layout, score editing, mixer, synthetic microphone inputs, WAV export, WebGL and the fallback renderer. It simulates the Codex responses by default. Add `-- --codex` for one real typed cue. Set `PLAYWRIGHT_PATH` to an existing module directory and `CHROME_PATH` to the browser executable if needed.

## Portable copy

Run `npm run pack:local` with an existing `zip` executable to create `out/Voice-Disco-Codex.zip`. Extract it before opening. It includes source, tests, documentation, checksums and a small instrument bank. Each player uses their own Codex sign-in. The packaging script never publishes anything.

## License and contributions

The code and documentation are available under the [MIT License](LICENSE). The included [instrument recordings](docs/instruments.md) come from [CC0 sources](LICENSES/CC0-1.0.txt). Voice Disco is an independent project. Use your own voice or authorized recordings for demos. See [CONTRIBUTING.md](CONTRIBUTING.md) for the code map and release checklist.
