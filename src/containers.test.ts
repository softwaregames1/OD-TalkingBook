import { describe, expect, it } from 'vitest';
import { audioSpecificConfig, bareConfig, writeM4a } from './mp4';
import { oggCrc, opusHead, writeOgg } from './ogg';

const text = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const u32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint32(at);

/** Top-level boxes: [type, offset, size]. */
function boxes(b: Uint8Array, from = 0, to = b.length): Array<[string, number, number]> {
  const out: Array<[string, number, number]> = [];
  for (let at = from; at < to; at += u32(b, at)) out.push([text(b, at + 4, 4), at, u32(b, at)]);
  return out;
}
const find = (b: Uint8Array, path: string[]) => {
  let range: [number, number] = [0, b.length];
  for (const type of path) {
    const hit = boxes(b, range[0], range[1]).find(([t]) => t === type);
    if (!hit) throw new Error(`no ${type}`);
    range = [hit[1] + 8, hit[1] + hit[2]];
  }
  return range[0];
};

describe('writeM4a', () => {
  const frames = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5]), new Uint8Array([6])];
  const file = writeM4a({ sampleRate: 24000, channels: 1, config: null, frames });

  it('puts the index before the audio, and points it at the frames', () => {
    expect(boxes(file).map(([t]) => t)).toEqual(['ftyp', 'moov', 'mdat']);
    const stco = find(file, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stco']);
    const offset = u32(file, stco + 8);
    expect(Array.from(file.subarray(offset, offset + 6))).toEqual([1, 2, 3, 4, 5, 6]);
    const stsz = find(file, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsz']);
    expect([u32(file, stsz + 8), u32(file, stsz + 12), u32(file, stsz + 16)]).toEqual([3, 3, 2]);
  });

  it('gives the duration in samples at the track rate', () => {
    const mdhd = find(file, ['moov', 'trak', 'mdia', 'mdhd']);
    expect([u32(file, mdhd + 12), u32(file, mdhd + 16)]).toEqual([24000, 3 * 1024]);
  });

  it('derives an AAC-LC AudioSpecificConfig when the encoder gives none', () => {
    expect(Array.from(audioSpecificConfig(24000, 1))).toEqual([0x13, 0x08]);
    expect(Array.from(audioSpecificConfig(48000, 1))).toEqual([0x11, 0x88]);
    expect(() => audioSpecificConfig(12345, 1)).toThrow();
  });

  // What the AudioEncoder of the Mac and iPhone apps gives for 24 kHz mono.
  const descriptor = Uint8Array.from('038080802200000004808080144014001800000000000000000005808080021308068080800102'.match(/../g)!, (h) => parseInt(h, 16));

  it('takes the AudioSpecificConfig out of the descriptor WebKit gives', () => {
    expect(Array.from(bareConfig(descriptor)!)).toEqual([0x13, 0x08]);
    expect(writeM4a({ sampleRate: 24000, channels: 1, config: descriptor, frames })).toEqual(file);
  });

  it('leaves a bare config as it is, and derives one when a descriptor is cut short', () => {
    const bare = new Uint8Array([0x11, 0x88, 0x56, 0xe5, 0x00]);
    expect(bareConfig(bare)).toBe(bare);
    for (const cut of [1, 4, 8, 20, 30, 31]) expect(bareConfig(descriptor.slice(0, cut))).toBeNull();
    expect(writeM4a({ sampleRate: 24000, channels: 1, config: descriptor.slice(0, 20), frames })).toEqual(file);
  });
});

describe('writeOgg', () => {
  const packets = [{ data: new Uint8Array(300).fill(7), end: 960 }, { data: new Uint8Array([1, 2]), end: 1920 }];
  const file = writeOgg({ channels: 1, preSkip: 312, inputRate: 24000, packets });

  /** Pages: [flags, granule, payload size]. */
  const pages = () => {
    const out: Array<[number, number, number]> = [];
    for (let at = 0; at < file.length;) {
      expect(text(file, at, 4)).toBe('OggS');
      const view = new DataView(file.buffer, file.byteOffset + at);
      const segs = file[at + 26];
      const size = Array.from(file.subarray(at + 27, at + 27 + segs)).reduce((a, b) => a + b, 0);
      const page = file.slice(at, at + 27 + segs + size);
      const crc = view.getUint32(22, true);
      page.fill(0, 22, 26);
      expect(oggCrc(page)).toBe(crc);
      out.push([file[at + 5], view.getUint32(6, true), size]);
      at += 27 + segs + size;
    }
    return out;
  };

  it('writes the Opus header pages, then audio with granule positions that include the pre-skip', () => {
    expect(pages()).toEqual([[2, 0, 19], [0, 0, 25], [4, 312 + 1920, 302]]);
  });

  it('records the channels, pre-skip and input rate in OpusHead', () => {
    const head = opusHead(1, 312, 24000);
    expect(text(head, 0, 8)).toBe('OpusHead');
    expect([head[8], head[9], head[10] | (head[11] << 8)]).toEqual([1, 1, 312]);
  });

  it('matches the Ogg CRC check value', () => {
    expect(oggCrc(new TextEncoder().encode('123456789'))).toBe(0x89a1897f);
  });
});
