// Build src/lucide.svg: an SVG sprite of real Lucide icons, read from an installed lucide-react. Usage: node icons.mjs <path to lucide-react/dist/esm/icons>
// The id is what the mock uses (#i-<id>); the value is the Lucide name builders import.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2];
if (!dir) throw new Error('path to lucide-react/dist/esm/icons required');
export const ICONS = {
  'chevron-left': 'chevron-left', 'chevron-right': 'chevron-right', 'chevron-down': 'chevron-down', 'chevrons-up-down': 'chevrons-up-down',
  plus: 'plus', 'arrow-up': 'arrow-up', 'arrow-down': 'arrow-down', 'arrow-up-right': 'arrow-up-right', search: 'search', x: 'x', check: 'check',
  play: 'play', pause: 'pause', copy: 'copy', more: 'ellipsis', filter: 'list-filter', mic: 'mic', paperclip: 'paperclip',
  sun: 'sun', chat: 'message-circle', grid: 'layout-grid', at: 'at-sign', settings: 'settings',
  file: 'file', 'file-text': 'file-text', 'file-code': 'file-code', sheet: 'file-spreadsheet', image: 'image', audio: 'audio-lines', video: 'video',
  table: 'table', link: 'link', note: 'sticky-note', page: 'app-window', braces: 'braces', task: 'list-checks', board: 'square-kanban', map: 'network', list: 'list',
  shield: 'shield-check', reply: 'reply', react: 'smile-plus', pin: 'pin', download: 'download', share: 'share', pencil: 'pencil', trash: 'trash-2',
  refresh: 'refresh-cw', offline: 'wifi-off', alert: 'circle-alert', external: 'external-link', clock: 'clock', history: 'history',
  'panel-left': 'panel-left', 'panel-right': 'panel-right', command: 'command', calendar: 'calendar', 'user-plus': 'user-plus', plug: 'plug', key: 'key-round',
  doctor: 'activity', sliders: 'sliders-horizontal', 'circle-check': 'circle-check', 'circle-pause': 'circle-pause', 'circle-dashed': 'circle-dashed',
  hourglass: 'hourglass', 'new-room': 'square-pen', laptop: 'laptop', quote: 'quote', maximize: 'maximize-2', undo: 'undo-2', grip: 'grip-vertical', archive: 'archive',
  keep: 'bookmark', unclear: 'circle-help', make: 'file-plus', hide: 'eye-off',
};
const attrs = o => Object.entries(o).filter(([k]) => k !== 'key').map(([k, v]) => `${k}="${v}"`).join(' ');
let out = '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>\n';
for (const [id, name] of Object.entries(ICONS)) {
  let file = path.join(dir, name + '.mjs'), alias;
  while ((alias = readFileSync(file, 'utf8').match(/^export \{ default \} from '\.\/(.+?)';/m))) file = path.join(dir, alias[1]); // deprecated names re-export the current one
  const { __iconData } = await import(pathToFileURL(file).href);
  if (!__iconData) throw new Error('no icon data for ' + name);
  out += `<symbol id="i-${id}" viewBox="0 0 24 24">${__iconData.node.map(([tag, a]) => `<${tag} ${attrs(a)}/>`).join('')}</symbol>\n`;
}
out += '</defs></svg>\n';
writeFileSync(path.join(here, 'src', 'lucide.svg'), out);
console.log('icons', Object.keys(ICONS).length);
