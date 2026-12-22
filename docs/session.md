# Voice Disco live sessions

A [live session](http://127.0.0.1:47392/?live) starts in D minor at 122 BPM with no playing notes or instruments. It has one initial chord symbol, Dm7. The transport starts when the first instrument enters. The preset demo is unavailable in this view. Live mode also rejects a score program that would write the lead notes for you. Use the microphone to make that part.

## Play it yourself

1. Follow [Start playing](../README.md#start-playing) and run `npm run doctor`. Use headphones. Open the live link and click **Start listening**. Try “Start some disco chords on a synth.” Watch the microphone meter, the voice timer and the score timer.
2. Ask for a chord progression. Try two bars of D minor seven, one F major seven and one G. Ask for organ with a rotating speaker, a bass line, then a more live bass sound. Give each direction time to play.
3. Ask for house piano. When it joins, sing a short repeated rhythm on one syllable. Ask separately for arpeggio and tambourine.
4. Say “Let me hum a lead.” After the prompt, hold a first note and hum a simple, connected melody for up to four bars. Pause to finish. The provisional guide plays your current pitch. The lead row appears when the app turns the take into a loop. Try a different tune and compare.
5. Ask for live drums, then ask to record a vocal. Wait for **Sing a phrase now**. Sing for a few seconds, then leave a pause. Ask for a higher voice and, if you like, a vocal duet ending. That effect uses the captured vowel and a descending figure in the current key. It keeps looping until you pause.

The right-hand score follows the audio transport on a large screen. Use **C** for the event log and **M** to solo the lead in the mixer. **H** and **V** start a local lead or vocal take without a Codex turn when continuous listening is off.

If a spoken command fails, the app restores the preceding score, discards the queued microphone audio and stops listening. This prevents a queued performance from being sent as a new spoken request after a missed recording command. The music keeps playing. Press **Space** to reconnect and repeat the direction.

## What the models do

The local [orchestrator](../server/orchestrator.mjs) selects models from [Codex app-server](https://developers.openai.com/codex/app-server/) over standard input and output. It checks the sign-in type, input types and available speed tiers. It requires a ChatGPT sign-in, rejects a slower tier change and keeps the choices scoped to the session. The app uses no API key, realtime API or separate speech service.

| Stage | Input and output |
| --- | --- |
| Browser | Sends a bounded spoken phrase to the local server. Pitch tracking, microphone visualization and accompaniment continue locally. |
| GPT-6.3 Astra on Codex | Receives the phrase and score summary. It returns a transcript and may suggest a reversible preview. The app prevents previews from creating a lead, recording, undoing or clearing. |
| Codex score writer | Receives the original score summary and the words. It independently writes a validated [score program](../core/program.mjs). A typed cue skips the voice stage. |
| Web Audio and WebGL | Apply the change at the next sixteenth note. Matching previews continue uninterrupted. If the final program changes or the request fails, the browser restores the previous score before applying any correction. |

The app requests Ultrafast where available and otherwise Fast. It prefers GPT-6.2 Sol for score writing, then other fast text models offered by the account. These are ordinary isolated Codex turns with no agent tools. Code edits are validated instructions to a running music engine. Models have no filesystem access and cannot execute arbitrary source code.

## Record your own video

The optional recorder uses an existing Playwright module, a Chromium browser, FFmpeg and FFprobe. The app itself runs without these test tools. Set `PLAYWRIGHT_PATH` to an existing module directory if Node cannot find it. Set `CHROME_PATH` to an existing Chrome executable if the default browser path is unsuitable.

Make one microphone file with a few seconds of silence first and last. Use a single foreground voice and leave time between requests for the response. For a local-only test, record yourself humming a single phrase followed by at least three seconds of silence. Use a new output directory for each take.

```sh
npm run record:live -- --local-lead --input "/path/to/hum.wav" --out out/hum
npm run record:live -- --codex --input "/path/to/directions-and-music.wav" --out out/show
```

The first command uses **H** and makes zero Codex requests. The second presses **Start listening**. Spoken phrases use your signed-in Codex account. Continuous listening can classify ambient sound or music as speech. Use only input you are authorized to process. The recorder uses a file-backed Chrome microphone in a fresh browser profile. It never opens your computer’s physical microphone.

- `--ai-voice` adds a visible disclosure for directions you prepared with GPT speech. The recorder does not generate any speech.
- `--end-on-duet` ends capture at the quiet tail of the first duet ending. Use this only for a final cue.
- `--width 1280` changes the capture size. The default is 1600 × 900 at 25 fps.
- `--keep-raw` retains large temporary microphone and browser frame files. A two-minute recording can use several GB of disk space even without this option, until encoding finishes.

| File | Contents |
| --- | --- |
| `index.html` | A local player with chapter jumps, timing details and buttons for the microphone, app mix and dry lead. Keep the movie and WAVs alongside it. |
| `performance.mp4` | Browser screen with the stereo output and the microphone mixed for listening. All pauses and response times are real. |
| `microphone.wav` | Mono input as received by the browser, including speech and music. Browser audio processing can affect it. |
| `music.wav` | Stereo app output, including guide notes and any captured vocals used in the song. |
| `lead.wav` | Dry, mono lead from the same audio callback before panning or effects. It stays silent until the captured part plays. |
| `performance.json` | Event times, service tiers, model names, timings, note data, checksums and any capture warnings. |

All WAVs share the same 48 kHz sample clock. The video is sampled from the browser’s actual screencast. The monitor mix uses separate gain and limiting. The WAVs retain the tapped levels. The checker flags a nonempty start, unexpected demo commands, missing controls, an unpaired action or a lead signal before the microphone take. The recorder warns about audio and display clock drift, repeated frames or a long frame delay. It stops requesting new turns after a recording fault. Keep recordings private until reviewed. Speech, transcripts or music can be present in recordings and screenshots. The release script excludes them.
