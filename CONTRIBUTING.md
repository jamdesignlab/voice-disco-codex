# Working on Voice Disco

## Run locally

Use Node.js 22.22 or newer. Run `npm test`, then `npm start` and open [the studio](http://127.0.0.1:47392/). This repository has no runtime npm dependencies. Use headphones and a recent Chrome browser. The development server listens on the IPv4 loopback interface.

Use `npm run doctor` to check an existing Codex sign-in and model capabilities. Use `npm run check:codex` for one real account-backed request. The default test suite uses generated audio, local rendering and simulated Codex messages. No test runs your physical microphone.

## Find the right file

| Change | Entry point | Check |
| --- | --- | --- |
| Command syntax or allowed edits | [Score language](core/program.mjs) and [Codex adapter](server/codex.mjs) | Unknown verbs and invalid arguments must reject the whole edit. Preserve other parts and undo. |
| Model selection and handoff | [Orchestrator](server/orchestrator.mjs) and [adapter tests](test/server.test.mjs) | Check account and service tiers before sending input. Give the score writer the transcript and original score only. Test corrections and cancellation during a preview. |
| Live recording | [Recorder](tools/record-live.mjs), [timings](tools/session.mjs) and [session guide](docs/session.md) | Confirm an empty start, no demo actions, an isolated lead silent before capture, an unchanged stereo output and no Codex calls in local mode. |
| Instruments and timing | [Score](core/score.mjs), [sample clock](core/engine.mjs), [voices](core/voice.mjs) and [mixer](core/mixer.mjs) | Check edits during held chords, tempo changes, pickup fills, pauses and loop boundaries. |
| Microphone behavior | [Listener](core/listener.mjs), [pitch detection](core/ear.mjs), [provisional notes](core/stream.mjs) and [guide](core/monitor.mjs) | Vary input levels, silence, pitch, onset timing, buffer sizes and late Codex replies. |
| Voice processing | [Vocal worker logic](core/vocal.mjs), [spectral analysis](core/colour.mjs) and [duet](core/coda.mjs) | Exercise clean and accompanied takes and check the output for clipping or missing consonants. |
| Projection | [Stage](web/stage.js), [layout](web/project.js), [geometry](web/geometry.js) and [shaders](web/shaders.js) | Check the WebGL path and 2D fallback, reduced motion, resize and touch controls. |
| Browser and audio routing | [Studio](web/studio.js), [transport](web/transport.js), [worklet](web/worklet.js) and [export](web/export.js) | Exercise cancellation, permission denial, local-only recording, undo and export. |

## Try a change

1. Add a regression test with `node:test`. Start the app, use **Play demo** and make a manual edit with **C**. Try a different tempo or key to catch dependencies on the example.
2. For UI changes run `npm run check:studio` with a pre-existing Playwright and Chrome. This covers a synthetic microphone, the score and mixer, WAV export, narrow screens and drawing modes. Pass `-- --codex` to include one real typed request.
3. If measurement results change, describe how you tested. A browser event time excludes microphone, sound card and speaker latency. Use your own recordings or synthesized notes when sharing a reproducer.

## Protect recordings and credentials

Keep the server local. Treat score programs as data. Avoid enabling agent tools or shell evaluation. Use the user’s own Codex session through app-server. A continuous listener may classify a nearby conversation as a cue. The local take buttons and offline tests should stay usable without an account. Never include personal audio, transcripts, account information, model credentials, private logs, API keys or other people’s source files in a change.

## Prepare a release

1. Review the [MIT license](LICENSE), the [sound credits](docs/instruments.md) and the release file list in [tools/bundle.mjs](tools/bundle.mjs). Keep the upstream digests and CC0 notice with the instrument bank.
2. Run `npm test` and `npm run pack:local` with an existing `zip` executable. The package contains only the named source, assets and reports. It does not include Git history. The `private` flag in `package.json` prevents accidental npm publication.
3. Extract the ZIP into an empty folder outside any other project. From that folder run `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS`, then `npm test`, `npm run doctor` and `npm start`. Verify the preview, score editing and WAV export in Chrome.
4. Review staged files before committing. Share recordings separately from the source, with permission from anyone whose voice is included.
