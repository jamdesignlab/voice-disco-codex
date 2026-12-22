# Sound bank credits

All 23 instrument regions were rebuilt from the public originals. Each upstream source identifies these recordings as [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). A copy of the [CC0 text](../LICENSES/CC0-1.0.txt) is included. The app adds synthesizers, envelopes, filtering, phasing, pitch changes and room effects at playback.

| Sound | Source and license statement |
| --- | --- |
| Six upright piano samples | [Versilian Studios, Bright Acoustic Piano](https://raw.githubusercontent.com/sfzinstruments/Discord-SFZ-GM-Bank/7a9c478fe331f94f246d33332f0adedb25bbbe27/Discord%20GM/Melodic/002-Bright%20Acoustic%20Piano.sfz), distributed in the Discord SFZ GM Bank |
| Four fingered electric bass samples | [Karoryfer, Killer Bass](https://raw.githubusercontent.com/sfzinstruments/Discord-SFZ-GM-Bank/7a9c478fe331f94f246d33332f0adedb25bbbe27/Discord%20GM/Melodic/034-Electric%20Bass%20%28finger%29.sfz), distributed in the Discord SFZ GM Bank |
| One closed hat and one soft snare | menegass, [Freesound 100053](https://freesound.org/people/menegass/sounds/100053/) and [Freesound 100059](https://freesound.org/people/menegass/sounds/100059/), from the [Sonic Pi CC0 samples](https://github.com/sonic-pi-net/sonic-pi/blob/92e63f2b18a693aff96b14b19731384bfd09daa6/etc/samples/README.md) |
| Four claps | [Versilian Community Sample Library](https://github.com/sgossner/VCSL/tree/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e) and its [license](https://raw.githubusercontent.com/sgossner/VCSL/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e/LICENSE) |
| Seven violin ensemble samples | [Versilian Studios Chamber Orchestra Community Edition](https://github.com/sgossner/VSCO-2-CE/tree/440300901dfe9275fd84e0b7763af1f8443ae62e) and its [license](https://raw.githubusercontent.com/sgossner/VSCO-2-CE/440300901dfe9275fd84e0b7763af1f8443ae62e/LICENSE) |

## Verify the bank

[The manifest](../instruments/sources.json) records the pinned URL, byte count, source SHA-256 and license for each recording. [The index](../instruments/index.json) lists each playable region, tuning and gain reference. At startup the server verifies the bank digest, sample rate, size, region offsets and credits. The shipped file is 3,621,288 bytes of mono 48 kHz signed 16-bit little-endian PCM with SHA-256 `7c17573a4bcaf57c3e5d59f7350aee27f490760273f7f626d0a40d43e41c2e7f`.

## Optional rebuild

Normal playback reads the included sounds. To audit the source recordings, the following command explicitly fetches about 23 MB from GitHub and requires an existing FFmpeg.

```sh
npm run sounds -- --fetch
```

The [preparation script](../tools/sounds.mjs) checks all upstream digests before decoding each corresponding file. It resamples to mono, trims leading silence, filters DC, fades the edges, normalizes levels and builds the index. It writes to `out/instruments` so the distributed bank stays intact. To use existing source files instead, name them by manifest ID without extensions and run `npm run sounds -- --input /path/to/originals`.

The rebuild on Node 22.22.2 and FFmpeg 9.0.1 matched the included bank byte for byte. Resampling and rounding can differ with other builds. The source checksums refer to untouched upstream files. The bank contains instrument samples only.
