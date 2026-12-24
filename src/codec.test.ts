import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseCodec, openStream, resampler } from './codec';

/** A stand-in for WebCodecs' AudioEncoder that supports what it is told to. */
function fakeEncoder(supported: Array<[string, number]>) {
  const configs: AudioEncoderConfig[] = [];
  const fed: number[] = [];
  class Fake {
    static async isConfigSupported(c: AudioEncoderConfig) {
      return { supported: supported.some(([codec, rate]) => codec === c.codec && rate === c.sampleRate), config: c };
    }
    encodeQueueSize = 0;
    private t = 0;
    constructor(private init: AudioEncoderInit) {}
    configure(c: AudioEncoderConfig) { configs.push(c); }
    encode(d: { numberOfFrames: number; sampleRate: number }) {
      fed.push(d.numberOfFrames);
      const duration = Math.round((d.numberOfFrames / d.sampleRate) * 1e6);
      const chunk = { byteLength: 2, timestamp: this.t, duration, copyTo: (b: Uint8Array) => b.set([9, 9]) };
      this.t += duration;
      this.init.output(chunk as unknown as EncodedAudioChunk, { decoderConfig: { codec: 'x', sampleRate: 1, numberOfChannels: 1, description: new Uint8Array([0x13, 0x08]) } });
    }
    async flush() {}
    close() {}
  }
  return { Encoder: Fake as unknown as typeof AudioEncoder, configs, fed };
}

class FakeAudioData {
  numberOfFrames: number;
  sampleRate: number;
  constructor(init: { numberOfFrames: number; sampleRate: number }) { this.numberOfFrames = init.numberOfFrames; this.sampleRate = init.sampleRate; }
  close() {}
}

afterEach(() => vi.unstubAllGlobals());

describe('chooseCodec', () => {
  it('prefers AAC, at the recording rate when it can', async () => {
    expect(await chooseCodec(fakeEncoder([['mp4a.40.2', 24000], ['opus', 48000]]).Encoder)).toMatchObject({ id: 'aac', extension: 'm4a', mediaType: 'audio/mp4', sampleRate: 24000 });
    expect(await chooseCodec(fakeEncoder([['mp4a.40.2', 48000]]).Encoder)).toMatchObject({ id: 'aac', sampleRate: 48000 });
  });

  it('falls back to Opus where there is no AAC encoder', async () => {
    expect(await chooseCodec(fakeEncoder([['opus', 48000]]).Encoder)).toMatchObject({ id: 'opus', extension: 'opus', mediaType: 'audio/ogg; codecs=opus' });
  });

  it('finds nothing without an encoder for either', async () => {
    expect(await chooseCodec(fakeEncoder([]).Encoder)).toBeNull();
    expect(await chooseCodec(null)).toBeNull();
  });
});

describe('openStream', () => {
  it('encodes in blocks, resampling to the encoder rate, and writes an M4A', async () => {
    vi.stubGlobal('AudioData', FakeAudioData);
    const { Encoder, configs, fed } = fakeEncoder([]);
    const stream = openStream({ id: 'aac', extension: 'm4a', mediaType: 'audio/mp4', sampleRate: 48000 }, 24000, Encoder);
    await stream.push(new Float32Array(36000));
    const file = await stream.finish();
    expect(configs[0]).toMatchObject({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 1 });
    expect(fed.reduce((a, b) => a + b, 0)).toBe(72000);
    expect(String.fromCharCode(...file.subarray(4, 8))).toBe('ftyp');
  });

  it('writes Opus into Ogg', async () => {
    vi.stubGlobal('AudioData', FakeAudioData);
    const stream = openStream({ id: 'opus', extension: 'opus', mediaType: 'audio/ogg; codecs=opus', sampleRate: 48000 }, 48000, fakeEncoder([]).Encoder);
    await stream.push(new Float32Array(4800));
    expect(String.fromCharCode(...(await stream.finish()).subarray(0, 4))).toBe('OggS');
  });

  it('stops when cancelled', async () => {
    vi.stubGlobal('AudioData', FakeAudioData);
    const stream = openStream({ id: 'aac', extension: 'm4a', mediaType: 'audio/mp4', sampleRate: 24000 }, 24000, fakeEncoder([]).Encoder);
    const controller = new AbortController();
    controller.abort();
    await expect(stream.push(new Float32Array(10), controller.signal)).rejects.toThrow();
  });
});

describe('resampler', () => {
  it('keeps the length in step across blocks', () => {
    const up = resampler(24000, 48000);
    const total = [1000, 333, 667].reduce((n, len) => n + up(new Float32Array(len).fill(0.5)).length, 0);
    expect(total).toBe(4000);
    const down = resampler(48000, 44100);
    const got = [4800, 4800].reduce((n, len) => n + down(new Float32Array(len)).length, 0);
    expect(Math.abs(got - 8820)).toBeLessThanOrEqual(1);
  });
});
