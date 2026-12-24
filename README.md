# OD-TalkingBook

An add-on for [OpenDraft](https://github.com/Proteus-Technologies-Private-Limited/OpenDraft)
that saves a Table Read: as an audio file, or as a talking book, which is an
EPUB 3 whose text highlights line by line as the recording plays.

## Using it

Turn it on in **Settings → Add-ons → Table Read Audio and Talking Books**.
Then open a script and choose **File → Export → Add-ons**:

- **Table Read Audio** records the whole read into one audio file.
- **Talking book (EPUB)** gives each scene a chapter with its page, its
  recording and a Media Overlay (SMIL) that pairs each line with its stretch
  of audio. Reading apps that play read-aloud books, such as Thorium Reader
  and Apple Books, highlight each line as it is spoken. Others still show the
  full text, and they can play the audio too. The package carries schema.org
  accessibility metadata (`synchronizedAudioText`).

The recording uses Table Read's own settings: the elements it reads, its cast
voices, delivery notes and pauses. Only AI voices can be recorded. That means
Kokoro, which is free and runs on your device, or a provider you have set up.
The voices built into your device play straight to the speakers and can't be
saved. The export dialog tells you this, and warns you when every line will go
to a cloud provider, before anything is recorded. A long script takes a while.
Cancel stops the export at any time. If you close the save prompt without
saving, the dialog keeps the recording, so you can save it without recording
again.

### Audio format

The add-on uses the encoder built into your device, so it contains no codec
code of its own:

| Where | Format |
| --- | --- |
| A device with an AAC encoder, usually Windows, macOS and Android | AAC in MPEG-4 (`.m4a`, `audio/mp4`), which plays almost everywhere |
| A device without one, such as Linux desktop builds and open-source Chromium | Opus in Ogg (`.opus`, `audio/ogg; codecs=opus`), a core media type in EPUB 3.3 |
| A device with neither | The export dialog explains that it can't run, before anything is recorded |

The dialog names the format before you start. Opus plays in most current
players and browsers, but not every reading app plays Opus inside an EPUB, so
try the book in yours before you share it.

## Building it into OpenDraft

Core builds the add-on into the app when `OPENDRAFT_PLUGINS` names its entry:

```bash
# in OpenDraft/frontend, with this repository checked out beside OpenDraft
OPENDRAFT_PLUGINS=$PWD/../../od-talkingbook/src/register.ts npm run build
```

`tauri build`, `tauri android build` and `build-ios-device.sh` work the same
way. See *Build-time plugins* in OpenDraft's `docs/PLUGIN_DEVELOPMENT.md`. The
add-on needs a core with `recordTableRead` and the export dialog for slow
exporters (`usesTableRead`, `prepare`). It has no npm dependencies of its own,
and it uses core's copies of JSZip and i18next.

## Developing

```bash
npm test            # vitest, against ../OpenDraft (or OPENDRAFT_CORE=/path/to/OpenDraft)
npm run check-types
```

| File | What it does |
| --- | --- |
| `src/register.ts` | Registers the add-on and its two exporters |
| `src/exporters.ts` | `prepare` picks the format and tells the writer; `export` records through `ctx.recordTableRead` |
| `src/codec.ts` | WebCodecs `AudioEncoder`: picks AAC or Opus, encodes as the samples arrive |
| `src/mp4.ts`, `src/ogg.ts` | Write the encoded frames as `.m4a` and `.opus` |
| `src/talkingBookEpub.ts` | The EPUB 3 package with Media Overlays |
| `src/locales/` | The add-on's text in OpenDraft's 19 languages |

## Licence

MIT, like OpenDraft.
