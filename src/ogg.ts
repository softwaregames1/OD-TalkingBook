/**
 * Opus packets in an Ogg file (.opus, `audio/ogg; codecs=opus`, RFC 7845):
 * what the export falls back to where the platform has no AAC encoder.
 * EPUB 3.3 lists it as a core audio type.
 */

export interface OpusTrack {
  channels: number;
  /** Samples the decoder drops at the start, at 48 kHz. */
  preSkip: number;
  /** The rate the audio was recorded at, kept as information. */
  inputRate: number;
  /** Each packet with where it ends, in 48 kHz samples from the start. */
  packets: { data: Uint8Array; end: number }[];
  vendor?: string;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    table[i] = r >>> 0;
  }
  return table;
})();

export function oggCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ b) & 0xff]) >>> 0;
  return crc;
}

const enc = new TextEncoder();

function page(packets: Uint8Array[], granule: number, serial: number, sequence: number, flags: number): Uint8Array {
  const lacing: number[] = [];
  for (const p of packets) {
    for (let left = p.length; ; left -= 255) {
      lacing.push(Math.min(left, 255));
      if (left < 255) break;
    }
  }
  const size = packets.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(27 + lacing.length + size);
  const view = new DataView(out.buffer);
  out.set(enc.encode('OggS'), 0);
  out[4] = 0;
  out[5] = flags;
  view.setUint32(6, granule % 0x100000000, true);
  view.setUint32(10, Math.floor(granule / 0x100000000), true);
  view.setUint32(14, serial, true);
  view.setUint32(18, sequence, true);
  out[26] = lacing.length;
  out.set(lacing, 27);
  let at = 27 + lacing.length;
  for (const p of packets) { out.set(p, at); at += p.length; }
  view.setUint32(22, oggCrc(out), true);
  return out;
}

export function opusHead(channels: number, preSkip: number, inputRate: number): Uint8Array {
  const out = new Uint8Array(19);
  const view = new DataView(out.buffer);
  out.set(enc.encode('OpusHead'), 0);
  out[8] = 1;
  out[9] = channels;
  view.setUint16(10, preSkip, true);
  view.setUint32(12, inputRate, true);
  view.setInt16(16, 0, true);
  out[18] = 0;
  return out;
}

function opusTags(vendor: string): Uint8Array {
  const v = enc.encode(vendor);
  const out = new Uint8Array(8 + 4 + v.length + 4);
  const view = new DataView(out.buffer);
  out.set(enc.encode('OpusTags'), 0);
  view.setUint32(8, v.length, true);
  out.set(v, 12);
  view.setUint32(12 + v.length, 0, true);
  return out;
}

export function writeOgg(track: OpusTrack): Uint8Array {
  const serial = 0x0d7a1b00;
  const pages: Uint8Array[] = [
    page([opusHead(track.channels, track.preSkip, track.inputRate)], 0, serial, 0, 0x02),
    page([opusTags(track.vendor ?? 'OpenDraft')], 0, serial, 1, 0),
  ];
  // About a second of audio a page, and never past the 255 lacing values a page holds.
  let batch: OpusTrack['packets'] = [];
  let lacing = 0;
  const flush = (last: boolean) => {
    if (!batch.length && !last) return;
    const granule = track.preSkip + (batch.length ? batch[batch.length - 1].end : 0);
    pages.push(page(batch.map((p) => p.data), granule, serial, pages.length, last ? 0x04 : 0));
    batch = [];
    lacing = 0;
  };
  track.packets.forEach((p, i) => {
    const needed = Math.floor(p.data.length / 255) + 1;
    if (lacing + needed > 255 || batch.length >= 50) flush(false);
    batch.push(p);
    lacing += needed;
    if (i === track.packets.length - 1) flush(true);
  });
  if (!track.packets.length) flush(true);
  const out = new Uint8Array(pages.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pages) { out.set(p, at); at += p.length; }
  return out;
}
