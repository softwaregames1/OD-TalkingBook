import { beforeAll, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { addPluginResources, i18next } from '@core/i18n';
import type { HostRecordOptions, HostRecording } from '@core/plugins/host';
import type { PluginDocumentContext } from '@core/plugins/registry';
import { audioExporter, bookExporter, NS } from './exporters';
import { resources } from './locales';
import type { AudioStream, Codec } from './codec';

const AAC: Codec = { id: 'aac', extension: 'm4a', mediaType: 'audio/mp4', sampleRate: 24000 };
const OPUS: Codec = { id: 'opus', extension: 'opus', mediaType: 'audio/ogg; codecs=opus', sampleRate: 48000 };

/** Encodes nothing: each part's file holds how many samples it was given. */
const counting = (_c: Codec, rate: number): AudioStream => {
  let n = 0;
  return { push: async (s) => { n += s.length; }, finish: async () => new TextEncoder().encode(`${rate}:${n}`) };
};
const deps = (codec: Codec | null) => async () => ({ chooseCodec: async () => codec, openStream: counting });

const recording: HostRecording = {
  sampleRate: 24000,
  language: 'en',
  direction: 'ltr',
  parts: [
    { sceneIndex: -1, title: '', duration: 1, lines: [{ kind: 'action', text: 'Black.', cue: null, begin: 0, end: 1 }] },
    { sceneIndex: 0, title: '', duration: 2, lines: [{ kind: 'dialogue', text: 'Hello.', cue: 'ANNA', begin: 0, end: 2 }] },
  ],
};

function ctx(log: string[] = []): PluginDocumentContext {
  return {
    editor: null, doc: { type: 'doc' }, title: 'Harbour Lights',
    signal: new AbortController().signal,
    progress: (_f, label) => { log.push(`progress ${label}`); },
    recordTableRead: async (opts: Pick<HostRecordOptions, 'split' | 'sink'>) => {
      log.push(`record ${opts.split}`);
      const parts = opts.split === 'read' ? [{ ...recording.parts[0], duration: 3 }] : recording.parts;
      for (const part of parts) {
        await opts.sink.startPart(part.sceneIndex, 24000);
        await opts.sink.samples(new Float32Array(24000 * part.duration), new AbortController().signal);
        await opts.sink.endPart();
      }
      return { ...recording, parts };
    },
  };
}

beforeAll(async () => {
  addPluginResources(NS, resources);
  if (!i18next.isInitialized) await i18next.init({ lng: 'en', resources: {} });
  for (const [lng, words] of Object.entries(resources)) i18next.addResourceBundle(lng, NS, words, true, true);
  await i18next.changeLanguage('en');
});

describe('prepare', () => {
  it('says which format the writer gets before anything is recorded', async () => {
    expect(await audioExporter(deps(AAC)).prepare!(ctx())).toMatchObject({ extension: 'm4a', note: resources.en.format.aacAudio });
    expect(await audioExporter(deps(OPUS)).prepare!(ctx())).toMatchObject({ extension: 'opus', note: resources.en.format.opusAudio });
    expect(await bookExporter(deps(OPUS)).prepare!(ctx())).toEqual({ note: resources.en.format.opusBook });
  });

  it('refuses to start where there is no encoder at all', async () => {
    expect(await bookExporter(deps(null)).prepare!(ctx())).toEqual({ unavailable: resources.en.unavailable });
  });
});

describe('export', () => {
  it('records the whole read into one audio file', async () => {
    const log: string[] = [];
    const out = await audioExporter(deps(AAC)).export(ctx(log));
    expect(new TextDecoder().decode(out as Uint8Array)).toBe('24000:72000');
    expect(log).toEqual(['record read', `progress ${resources.en.saving}`]);
  });

  it('records a chapter per scene and packs them as a talking book in the chosen format', async () => {
    const log: string[] = [];
    const zip = await JSZip.loadAsync(await bookExporter(deps(OPUS)).export(ctx(log)) as Uint8Array);
    expect(log).toEqual(['record scenes', `progress ${resources.en.packing}`]);
    expect(await zip.file('OEBPS/audio/chapter-2.opus')!.async('string')).toBe('24000:48000');
    const nav = await zip.file('OEBPS/nav.xhtml')!.async('string');
    expect(nav).toContain('Harbour Lights');
    expect(nav).toContain('Scene 1');
  });

  it('every language has every string English has', () => {
    const keys = (o: object, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`])).sort();
    for (const [lng, words] of Object.entries(resources)) expect([lng, keys(words)]).toEqual([lng, keys(resources.en)]);
  });
});
