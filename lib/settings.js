// Settings stored in settings.json (no database needed).
// Group settings live under settings.groups[<groupJid>].
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(__dirname, '..', 'settings.json');

const DEFAULTS = {
  botName: 'Malith-MD',
  ownerName: 'Malith Nirmal',
  prefix: '.',
  mode: 'public',
  welcome: true,
  antilink: 'off',          // off | wa | all
  antilinkAction: 'delete', // delete | warn
  antispam: false,
  autoToggle: false,
  groups: {}
};

const GROUP_DEFAULTS = {
  welcome: true,
  goodbye: true,
  welcomeText: '',
  goodbyeText: '',
  antilink: 'off',
  antilinkAction: 'delete',
  antispam: false
};

let cache = null;

function load() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    cache = { ...DEFAULTS };
  }
  cache = { ...DEFAULTS, ...cache };
  cache.groups = cache.groups || {};
  return cache;
}

function save() {
  fs.writeFileSync(FILE, JSON.stringify(load(), null, 2));
}

function get(key) { return load()[key]; }
function set(key, value) { load()[key] = value; save(); }

function groupSettings(jid) {
  const s = load();
  if (!s.groups[jid]) s.groups[jid] = { ...GROUP_DEFAULTS };
  return s.groups[jid];
}

function setGroup(jid, key, value) {
  groupSettings(jid)[key] = value;
  save();
}

export { load, save, get, set, groupSettings, setGroup, GROUP_DEFAULTS };
export default { load, save, get, set, groupSettings, setGroup, GROUP_DEFAULTS };
