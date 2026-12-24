/**
 * OD-TalkingBook: Table Read saved as an audio file or a talking-book EPUB,
 * under File → Export → Add-ons. Build it into OpenDraft with
 * OPENDRAFT_PLUGINS=<this folder>/src/register.ts.
 */
import { addPluginResources, i18next } from '@core/i18n';
import { pluginRegistry } from '@core/plugins/registry';
import { audioExporter, bookExporter, NS } from './exporters';
import { resources } from './locales';

addPluginResources(NS, resources);

pluginRegistry.register({
  id: NS,
  get name() { return i18next.t(`${NS}:name`) as string; },
  nameKey: `${NS}:name`,
  version: '0.1.0',
  get description() { return i18next.t(`${NS}:description`) as string; },
  descriptionKey: `${NS}:description`,
  optIn: true,
  // The add-on sends nothing anywhere itself; Table Read's own voice settings
  // decide where lines go, and the export dialog says so before recording.
  staysOnDevice: true,
  exporters: [audioExporter(), bookExporter()],
});
