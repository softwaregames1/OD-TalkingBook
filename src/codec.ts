/**
 * The platform's own audio encoder (WebCodecs `AudioEncoder`): AAC in an
 * MPEG-4 file where the platform has one, otherwise Opus in Ogg. Nothing here
 * is bundled codec code. Samples are encoded as they arrive and only the
 * compressed frames are kept.
 */
import { writeM4a } from './mp4';
import { writeOgg } from './ogg';

export type CodecId = 'aac' | 'opus';

export interface Codec {
  id: CodecId;
  /** File extension, without the dot. */
  extension: string;
  /** Media type in an EPUB package. */
  mediaType: string;
  /** Rate the encoder runs at; input at other rates is resampled to it. */
  sampleRate: number;
}

const BITRATE = 64000;
const CANDIDATES: Array<{ id: CodecId; codec: string; extension: string; mediaType: string; rates: number[] }> = [
  { id: 'aac', codec: 'mp4a.40.2', extension: 'm4a', mediaType: 'audio/mp4', rates: [24000, 48000, 44100] },
  { id: 'opus', codec: 'opus', extension: 'opus', mediaType: 'audio/ogg; codecs=opus', rates: [48000, 24000] },
];

type EncoderClass = typeof AudioEncoder;

const encoderClass = (): EncoderClass | null =>
  typeof globalThis.AudioEncoder === 'function' ? globalThis.AudioEncoder : null;

const configFor = (codec: string, sampleRate: number): AudioEncoderConfig => ({ codec, sampleRate, numberOfChannels: 1, bitrate: BITRATE });

/** The best encoder this platform has: AAC, else Opus, else null. */
export async function chooseCodec(Encoder: EncoderClass | null = encoderClass()): Promise<Codec | null> {
  if (!Encoder) return null;
  for (const c of CANDIDATES) {
    for (const rate of c.rates) {
      try {
        const { supported } = await Encoder.isConfigSupported(configFor(c.codec, rate));
        if (supported) return { id: c.id, extension: c.extension, mediaType: c.mediaType, sampleRate: rate };
      } catch {
        // An unknown codec string can throw instead of answering "no".
      }
    }
  }
  return null;
}

export interface AudioStream {
  push(samples: Float32Array, signal?: AbortSignal): Promise<void>;
  finish(): Promise<Uint8Array>;
}

/** Linear resampling that carries its place from one block to the next. */
export function resampler(from: number, to: number): (input: Float32Array) => Float32Array {
  if (from === to) return (input) => input;
  const step = from / to;
  let pos = 0; // in input samples, relative to the start of the next block
  let last = 0;
  return (input) => {
    const out: number[] = [];
    for (; pos < input.length; pos += step) {
      const i = Math.floor(pos);
      const frac = pos - i;
      const a = i < 0 ? last : input[i];
      const b = i + 1 < input.length ? input[i + 1] : input[i];
      out.push(a + (b - a) * frac);
    }
    pos -= input.length;
    if (input.length) last = input[input.length - 1];
    return Float32Array.from(out);
  };
}

const BLOCK = 24000;

/** Encode mono samples at `inputRate` with `codec`, a block at a time, yielding to the page between blocks. */
export function openStream(codec: Codec, inputRate: number, Encoder: EncoderClass | null = encoderClass()): AudioStream {
  if (!Encoder) throw new Error('This device has no audio encoder.');
  const id = CANDIDATES.find((c) => c.id === codec.id)!;
  const frames: { data: Uint8Array; end: number }[] = [];
  let description: Uint8Array | null = null;
  let failure: unknown = null;
  const encoder = new Encoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      frames.push({ data, end: chunk.timestamp + (chunk.duration ?? 0) });
      const desc = meta?.decoderConfig?.description;
      if (desc && !description) {
        description = desc instanceof ArrayBuffer ? new Uint8Array(desc.slice(0)) : new Uint8Array((desc as ArrayBufferView).buffer.slice(0));
      }
    },
    error: (err) => { failure = err; },
  });
  encoder.configure(configFor(id.codec, codec.sampleRate));
  const resample = resampler(inputRate, codec.sampleRate);
  let written = 0;

  const check = (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    if (failure) throw failure instanceof Error ? failure : new Error(String(failure));
  };

  return {
    async push(samples, signal) {
      for (let at = 0; at < samples.length; at += BLOCK) {
        check(signal);
        const block = resample(samples.subarray(at, at + BLOCK));
        if (!block.length) continue;
        const data = new AudioData({
          format: 'f32', sampleRate: codec.sampleRate, numberOfChannels: 1, numberOfFrames: block.length,
          timestamp: Math.round((written / codec.sampleRate) * 1e6), data: block as Float32Array<ArrayBuffer>,
        });
        encoder.encode(data);
        data.close();
        written += block.length;
        // Let the encoder catch up and the page breathe.
        while (encoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 0));
        await new Promise((r) => setTimeout(r, 0));
      }
      check(signal);
    },
    async finish() {
      await encoder.flush();
      check();
      encoder.close();
      if (codec.id === 'aac') {
        return writeM4a({ sampleRate: codec.sampleRate, channels: 1, config: description, frames: frames.map((f) => f.data) });
      }
      // Opus timestamps count from 0 in microseconds; Ogg counts 48 kHz samples.
      const head = description as Uint8Array | null;
      const preSkip = head && head.length >= 12 ? head[10] | (head[11] << 8) : 0;
      return writeOgg({
        channels: 1,
        preSkip,
        inputRate,
        packets: frames.map((f) => ({ data: f.data, end: Math.round((f.end * 48000) / 1e6) })),
      });
    },
  };
}
