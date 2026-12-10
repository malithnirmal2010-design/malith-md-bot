// Settings stored in settings.json, mirrored to MongoDB when connected
// (MONGODB_URI env var). MongoDB keeps a copy online so settings survive
// a redeploy or host move; the local file is still the live store.
// Group settings live under settings.groups[<groupJid>].
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import db from './db.js';
import config from '../config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(__dirname, '..', 'settings.json');

const DEFAULTS = {
  botName: 'Malith-MD',
  ownerName: 'Malith Nirmal',
  prefix: '#',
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
  antispam: false,
  antiedit: true,
  antidelete: true
};

let cache = null;
let mongoOk = false;

// Connect to MongoDB (if MONGODB_URI is set) and sync settings:
// online copy wins on boot, EXCEPT the prefix: the prefix in
// config.js is the source of truth, so a stale online copy (e.g. an
// old ".") must not override it. The corrected prefix is forced here
// and mirrored back up to MongoDB so the online copy is fixed too.
// If there is no online copy yet, the local settings are uploaded.
// Never throws — the bot works on the local file.
async function init() {
  try {
    mongoOk = await db.connect();
    if (!mongoOk) return false;
    const remote = await db.loadSettings();
    if (remote && typeof remote === 'object') {
      cache = { ...DEFAULTS, ...remote };
      cache.groups = cache.groups || {};
    } else {
      load();
    }
    // Prefix from config wins over both the online and local copies.
    cache.prefix = config.prefix;
    try { fs.writeFileSync(FILE, JSON.stringify(cache, null, 2)); } catch {}
    try { await db.saveSettings(cache); } catch {}
    return true;
  } catch {
    mongoOk = false;
    return false;
  }
}

function mongoStatus() { return mongoOk && db.isConnected(); }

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
  // Mirror to MongoDB in the background; a failed mirror never breaks the bot.
  if (mongoOk) db.saveSettings(load()).catch(() => {});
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

export { load, save, get, set, groupSettings, setGroup, GROUP_DEFAULTS, init, mongoStatus };
export default { load, save, get, set, groupSettings, setGroup, GROUP_DEFAULTS, init, mongoStatus };
