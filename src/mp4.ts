/**
 * AAC-LC frames in an MPEG-4 audio file (.m4a, `audio/mp4`): the smallest
 * file that every player and EPUB reading system takes. One track, one
 * chunk, the index (`moov`) before the audio so it can start playing at once.
 */

/** Raw AAC frames as WebCodecs' AudioEncoder hands them over. */
export interface AacTrack {
  sampleRate: number;
  channels: number;
  /** AudioSpecificConfig (the encoder's decoderConfig.description), or null to derive it. */
  config: Uint8Array | null;
  frames: Uint8Array[];
}

const SAMPLES_PER_FRAME = 1024;
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/** AudioSpecificConfig for AAC-LC at this rate and channel count. */
export function audioSpecificConfig(sampleRate: number, channels: number): Uint8Array {
  const index = RATES.indexOf(sampleRate);
  if (index < 0) throw new Error(`AAC cannot be written at ${sampleRate} Hz.`);
  const bits = (2 << 11) | (index << 7) | (channels << 3);
  return new Uint8Array([bits >> 8, bits & 0xff]);
}

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u16 = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const u24 = (n: number) => [(n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

type Bytes = number[] | Uint8Array;

function box(type: string, ...parts: Bytes[]): number[] {
  const body = parts.flatMap((p) => Array.from(p));
  return [...u32(8 + body.length), ...ascii(type), ...body];
}
const fullBox = (type: string, version: number, flags: number, ...parts: Bytes[]) => box(type, [version, ...u24(flags)], ...parts);

/** An MPEG-4 descriptor: tag, length (one byte is plenty here), body. */
function descriptor(tag: number, body: number[]): number[] {
  if (body.length > 127) throw new Error('Descriptor too long.');
  return [tag, body.length, ...body];
}

export function writeM4a(track: AacTrack): Uint8Array {
  const { sampleRate: rate, channels, frames } = track;
  const config = Array.from(track.config ?? audioSpecificConfig(rate, channels));
  const duration = frames.length * SAMPLES_PER_FRAME;
  const dataSize = frames.reduce((n, f) => n + f.length, 0);
  const bitrate = duration ? Math.round((dataSize * 8 * rate) / duration) : 0;

  const esds = fullBox('esds', 0, 0, descriptor(3, [
    ...u16(1), 0,
    ...descriptor(4, [0x40, 0x15, ...u24(0), ...u32(bitrate), ...u32(bitrate), ...descriptor(5, config)]),
    ...descriptor(6, [0x02]),
  ]));
  const mp4a = box('mp4a', [0, 0, 0, 0, 0, 0, ...u16(1), ...u32(0), ...u32(0), ...u16(channels), ...u16(16), ...u16(0), ...u16(0), ...u32(rate * 65536 >>> 0)], esds);

  const ftyp = box('ftyp', ascii('M4A '), u32(0), ascii('M4A '), ascii('isom'), ascii('mp42'));
  const moovFor = (offset: number) => {
    const stbl = box('stbl',
      fullBox('stsd', 0, 0, u32(1), mp4a),
      fullBox('stts', 0, 0, u32(1), u32(frames.length), u32(SAMPLES_PER_FRAME)),
      fullBox('stsc', 0, 0, u32(1), u32(1), u32(frames.length), u32(1)),
      fullBox('stsz', 0, 0, u32(0), u32(frames.length), frames.flatMap((f) => u32(f.length))),
      fullBox('stco', 0, 0, u32(1), u32(offset)),
    );
    const matrix = [...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];
    return box('moov',
      fullBox('mvhd', 0, 0, u32(0), u32(0), u32(rate), u32(duration), u32(0x10000), u16(0x100), new Array(10).fill(0), matrix, new Array(24).fill(0), u32(2)),
      box('trak',
        fullBox('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(duration), new Array(8).fill(0), u16(0), u16(0), u16(0x100), u16(0), matrix, u32(0), u32(0)),
        box('mdia',
          fullBox('mdhd', 0, 0, u32(0), u32(0), u32(rate), u32(duration), u16(0x55c4), u16(0)),
          fullBox('hdlr', 0, 0, u32(0), ascii('soun'), new Array(12).fill(0), ascii('Sound'), [0]),
          box('minf',
            fullBox('smhd', 0, 0, u16(0), u16(0)),
            box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))),
            stbl,
          ),
        ),
      ),
    );
  };
  // stco points past ftyp, moov and the mdat header; moov's size doesn't depend on the offset.
  const moov = moovFor(ftyp.length + moovFor(0).length + 8);
  const out = new Uint8Array(ftyp.length + moov.length + 8 + dataSize);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  let at = ftyp.length + moov.length;
  out.set([...u32(8 + dataSize), ...ascii('mdat')], at);
  at += 8;
  for (const f of frames) { out.set(f, at); at += f.length; }
  return out;
}
