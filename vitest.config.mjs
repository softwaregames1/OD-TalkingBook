// Tests run against an OpenDraft checkout, the way core builds the add-on in:
// `@core/…` is core's frontend/src, and packages resolve from core first.
// OPENDRAFT_CORE points at the checkout (default: ../OpenDraft).
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const core = path.resolve(process.env.OPENDRAFT_CORE ?? path.join(here, '../OpenDraft'), 'frontend');
const coreImporter = path.join(core, 'src/main.tsx');

export default {
  plugins: [{
    name: 'resolve-from-core',
    enforce: 'pre',
    async resolveId(id, importer) {
      if (!importer || !importer.startsWith(here) || id.startsWith('.') || id.startsWith('/') || id.startsWith('\0') || id.startsWith('@core/')) return null;
      return this.resolve(id, coreImporter, { skipSelf: true });
    },
  }],
  resolve: { alias: [{ find: /^@core\//, replacement: `${path.join(core, 'src')}/` }] },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: [path.join(core, 'src/test/setup.ts')],
    server: { deps: { inline: [/.*/] } },
  },
};
