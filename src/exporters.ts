/**
 * File → Export → Add-ons → Table Read Audio and Talking Book (EPUB): Table
 * Read recorded through core's `recordTableRead`, encoded with the
 * platform's own AAC encoder, or Opus where there is none.
 */
import { i18next } from '@core/i18n';
import type { PluginDocumentContext, PluginExporter, PluginExportPlan } from '@core/plugins/registry';
import type { AudioStream, Codec } from './codec';

export const NS = 'talking-book';
const t = (key: string, opts?: Record<string, unknown>) => i18next.t(`${NS}:${key}`, opts ?? {}) as string;

/** Per-part encoders, opened as core starts each part, kept only as compressed files. */
function encodingSink(codec: Codec, open: (codec: Codec, rate: number) => AudioStream) {
  const files: Uint8Array[] = [];
  let stream: AudioStream | null = null;
  return {
    files,
    sink: {
      startPart: (_scene: number, sampleRate: number) => { stream = open(codec, sampleRate); },
      samples: (chunk: Float32Array, signal: AbortSignal) => stream!.push(chunk, signal),
      endPart: async () => { files.push(await stream!.finish()); stream = null; },
    },
  };
}

export interface Codecs {
  chooseCodec(): Promise<Codec | null>;
  openStream(codec: Codec, rate: number): AudioStream;
}

/** Loaded when the export dialog opens, so the add-on adds next to nothing to the app's first load. */
const loadCodecs = async (): Promise<Codecs> => {
  const m = await import('./codec');
  return { chooseCodec: () => m.chooseCodec(), openStream: (c, r) => m.openStream(c, r) };
};

async function plan(kind: 'audio' | 'book', codecs: () => Promise<Codecs>): Promise<PluginExportPlan> {
  const codec = await (await codecs()).chooseCodec();
  if (!codec) return { unavailable: t('unavailable') };
  const note = t(`format.${codec.id}${kind === 'audio' ? 'Audio' : 'Book'}`);
  return kind === 'audio' ? { note, extension: codec.extension, filterName: codec.id === 'aac' ? 'AAC audio' : 'Opus audio' } : { note }; // i18n-ignore: format names
}

function need(ctx: PluginDocumentContext) {
  if (!ctx.recordTableRead || !ctx.progress) throw new Error('This version of OpenDraft cannot record Table Read for add-ons.');
  return { record: ctx.recordTableRead, progress: ctx.progress };
}

export function audioExporter(codecs: () => Promise<Codecs> = loadCodecs): PluginExporter {
  return {
    id: 'table-read-audio',
    get label() { return t('audio.label'); },
    labelKey: `${NS}:audio.label`,
    get description() { return t('audio.description'); },
    descriptionKey: `${NS}:audio.description`,
    extension: 'm4a',
    usesTableRead: true,
    prepare: () => plan('audio', codecs),
    async export(ctx) {
      const { record, progress } = need(ctx);
      const d = await codecs();
      const codec = await d.chooseCodec();
      if (!codec) throw new Error(t('unavailable'));
      const { files, sink } = encodingSink(codec, d.openStream);
      await record({ split: 'read', sink });
      progress(null, t('saving'));
      return files[0];
    },
  };
}

export function bookExporter(codecs: () => Promise<Codecs> = loadCodecs): PluginExporter {
  return {
    id: 'talking-book-epub',
    get label() { return t('book.label'); },
    labelKey: `${NS}:book.label`,
    get description() { return t('book.description'); },
    descriptionKey: `${NS}:book.description`,
    extension: 'epub',
    filterName: 'EPUB', // i18n-ignore: format name
    usesTableRead: true,
    prepare: () => plan('book', codecs),
    async export(ctx) {
      const { record, progress } = need(ctx);
      const d = await codecs();
      const codec = await d.chooseCodec();
      if (!codec) throw new Error(t('unavailable'));
      const { files, sink } = encodingSink(codec, d.openStream);
      const rec = await record({ split: 'scenes', sink });
      progress(null, t('packing'));
      ctx.signal?.throwIfAborted();
      const { buildTalkingBook } = await import('./talkingBookEpub');
      return buildTalkingBook(rec.parts.map((part, i) => ({
        title: part.sceneIndex < 0 ? ctx.title : part.title.trim() || t('sceneN', { n: part.sceneIndex + 1 }),
        audio: files[i],
        duration: part.duration,
        lines: part.lines,
      })), {
        title: ctx.title,
        language: rec.language ?? i18next.language ?? 'en',
        direction: rec.direction,
        contentsLabel: t('contents'),
        summary: t('summary'),
        audio: { extension: codec.extension, mediaType: codec.mediaType },
      });
    },
  };
}
