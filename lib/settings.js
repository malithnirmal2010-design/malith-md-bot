// Settings stored in settings.json, mirrored to MongoDB when connected
// (MONGODB_URI env var). MongoDB keeps a copy online so settings survive
// a redeploy or host move; the local file is still the live store.
// Group settings live under settings.groups[<groupJid>].
//
// Per-bot stores: createSettingsStore({ file, mongoId }) builds an
// independent store — its own file and its own MongoDB document
// (_id = mongoId), with its own cache, so the main bot and guest bots
// never share state. The module's default export (and all named
// exports) is the MAIN store: file settings.json, mongoId 'global'.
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
  // Antiedit and antidelete are OFF in groups unless a group admin
  // explicitly turns them on with #antiedit on / #antidelete on (see
  // antieditEnabled / antideleteEnabled and setAntiedit /
  // setAntidelete). Private chats stay ON by default.
  antiedit: false,
  antieditExplicit: false,
  antidelete: false,
  antideleteExplicit: false
};

function isGroupJid(jid) {
  return typeof jid === 'string' && jid.endsWith('@g.us');
}

// Build an independent settings store. `file` is the absolute path of
// this store's local settings file; `mongoId` is the _id of its
// MongoDB mirror document. Every piece of state (cache, mongoOk) lives
// in this closure — nothing is shared between stores.
export function createSettingsStore({ file, mongoId }) {
  let cache = null;
  let mongoOk = false;

  // Connect to MongoDB (if MONGODB_URI is set) and sync settings:
  // online copy wins on boot, EXCEPT the prefix: config.js is only
  // the default. A prefix the owner chose (e.g. with #setprefix) is
  // marked prefixExplicit and must NOT be overwritten here, or a
  // WhatsApp-chosen prefix would be wiped on every restart/deploy.
  // A stale online copy that was never explicitly chosen (e.g. an
  // old ".") still falls back to the config default. If there is no
  // online copy yet, the local settings are uploaded.
  // Never throws — the bot works on the local file.
  async function init() {
    try {
      mongoOk = await db.connect();
      if (!mongoOk) return false;
      const remote = await db.loadSettings(mongoId);
      if (remote && typeof remote === 'object') {
        cache = { ...DEFAULTS, ...remote };
        // Fresh groups object: { ...DEFAULTS } would alias the shared
        // DEFAULTS.groups, leaking group state between stores.
        cache.groups = { ...(cache.groups || {}) };
      } else {
        load();
      }
      // One-time migrations: groups that only carry the old seeded
      // defaults (antiedit/antidelete: true, never explicitly toggled)
      // go off. Runs before the corrected settings are written back below.
      migrateAntieditGroups();
      migrateAntideleteGroups();
      // Prefix: config.js is only the default for a fresh store. If
      // the owner ever chose a prefix (prefixExplicit, set by
      // #setprefix), the stored value wins and is kept as-is — the
      // corrected settings are written back below either way.
      if (!cache.prefixExplicit) {
        cache.prefix = config.prefix;
      }
      try { fs.writeFileSync(file, JSON.stringify(cache, null, 2)); } catch {}
      try { await db.saveSettings(mongoId, cache); } catch {}
      return true;
    } catch {
      mongoOk = false;
      return false;
    }
  }

  function mongoStatus() { return mongoOk && db.isConnected(); }

  function load() {
    if (cache) { migrateAntieditGroups(); migrateAntideleteGroups(); return cache; }
    try {
      cache = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      cache = { ...DEFAULTS };
    }
    cache = { ...DEFAULTS, ...cache };
    // Fresh groups object: { ...DEFAULTS } would alias the shared
    // DEFAULTS.groups, leaking group state between stores.
    cache.groups = { ...(cache.groups || {}) };
    migrateAntieditGroups();
    migrateAntideleteGroups();
    return cache;
  }

  // Effective antidelete state for a chat. Groups: OFF unless a group
  // admin explicitly turned it on with #antidelete on — the toggle
  // records antideleteExplicit (see setAntidelete), so a group that only
  // carries the old seeded default stays off. Private 1:1 chats: ON
  // unless explicitly turned off.
  function antideleteEnabled(jid) {
    const g = groupSettings(jid);
    if (isGroupJid(jid)) return g.antidelete === true && g.antideleteExplicit === true;
    return g.antidelete !== false;
  }

  // The #antidelete toggle. Records that the value was explicitly chosen,
  // so the group-default migration never turns this chat off again.
  function setAntidelete(jid, on) {
    const g = groupSettings(jid);
    g.antidelete = !!on;
    g.antideleteExplicit = true;
    save();
  }

  // Effective antiedit state for a chat. Groups: OFF unless a group
  // admin explicitly turned it on with #antiedit on — the toggle
  // records antieditExplicit (see setAntiedit), so a group that only
  // carries the old seeded default stays off. Private 1:1 chats: ON
  // unless explicitly turned off.
  function antieditEnabled(jid) {
    const g = groupSettings(jid);
    if (isGroupJid(jid)) return g.antiedit === true && g.antieditExplicit === true;
    return g.antiedit !== false;
  }

  // The #antiedit toggle. Records that the value was explicitly chosen,
  // so the group-default migration never turns this chat off again.
  function setAntiedit(jid, on) {
    const g = groupSettings(jid);
    g.antiedit = !!on;
    g.antieditExplicit = true;
    save();
  }

  // One-time boot migration for the group antidelete default change.
  // Old group entries were seeded with antidelete: true by GROUP_DEFAULTS
  // the first time any setting was touched, so a stored `true` does NOT
  // prove anyone turned it on — it is indistinguishable from the default.
  // Turn those groups off; only groups with antideleteExplicit (set by
  // the #antidelete toggle) keep their value. Idempotent: the flag is
  // persisted in settings, and after the first run no un-marked `true`
  // group entries remain. Operates on `cache` directly (never via load,
  // which calls this).
  function migrateAntideleteGroups() {
    if (!cache || cache.antideleteGroupMigrated) return;
    cache.antideleteGroupMigrated = true;
    let changed = false;
    for (const [jid, g] of Object.entries(cache.groups || {})) {
      if (!isGroupJid(jid) || !g || typeof g !== 'object') continue;
      if (g.antidelete === true && g.antideleteExplicit !== true) {
        g.antidelete = false;
        changed = true;
      }
    }
    if (changed) save();
  }

  // One-time boot migration for the group antiedit default change.
  // Old group entries were seeded with antiedit: true by GROUP_DEFAULTS
  // the first time any setting was touched, so a stored `true` does NOT
  // prove anyone turned it on — it is indistinguishable from the default.
  // Turn those groups off; only groups with antieditExplicit (set by
  // the #antiedit toggle) keep their value. Idempotent: the flag is
  // persisted in settings, and after the first run no un-marked `true`
  // group entries remain. Operates on `cache` directly (never via load,
  // which calls this).
  function migrateAntieditGroups() {
    if (!cache || cache.antieditGroupMigrated) return;
    cache.antieditGroupMigrated = true;
    let changed = false;
    for (const [jid, g] of Object.entries(cache.groups || {})) {
      if (!isGroupJid(jid) || !g || typeof g !== 'object') continue;
      if (g.antiedit === true && g.antieditExplicit !== true) {
        g.antiedit = false;
        changed = true;
      }
    }
    if (changed) save();
  }

  function save() {
    fs.writeFileSync(file, JSON.stringify(load(), null, 2));
    // Mirror to MongoDB in the background; a failed mirror never breaks the bot.
    if (mongoOk) db.saveSettings(mongoId, load()).catch(() => {});
  }

  function get(key) { return load()[key]; }
  function set(key, value) { load()[key] = value; save(); }

  function groupSettings(jid) {
    const s = load();
    if (!s.groups[jid]) {
      s.groups[jid] = { ...GROUP_DEFAULTS };
      // Antiedit/antidelete defaults differ by chat type: groups stay OFF
      // unless explicitly turned on, private 1:1 chats stay ON.
      // GROUP_DEFAULTS carries the group values (false); private chats
      // get true here.
      if (!isGroupJid(jid)) { s.groups[jid].antiedit = true; s.groups[jid].antidelete = true; }
    }
    return s.groups[jid];
  }

  function setGroup(jid, key, value) {
    groupSettings(jid)[key] = value;
    save();
  }

  return { load, save, get, set, groupSettings, setGroup, GROUP_DEFAULTS, init, mongoStatus, antideleteEnabled, setAntidelete, migrateAntideleteGroups, antieditEnabled, setAntiedit, migrateAntieditGroups };
}

// The MAIN store: file settings.json, MongoDB doc _id 'global'.
// Existing callers use this (default export / named exports) unchanged.
const mainStore = createSettingsStore({ file: FILE, mongoId: 'global' });

export const load = mainStore.load;
export const save = mainStore.save;
export const get = mainStore.get;
export const set = mainStore.set;
export const groupSettings = mainStore.groupSettings;
export const setGroup = mainStore.setGroup;
export const init = mainStore.init;
export const mongoStatus = mainStore.mongoStatus;
export const antideleteEnabled = mainStore.antideleteEnabled;
export const setAntidelete = mainStore.setAntidelete;
export const migrateAntideleteGroups = mainStore.migrateAntideleteGroups;
export const antieditEnabled = mainStore.antieditEnabled;
export const setAntiedit = mainStore.setAntiedit;
export const migrateAntieditGroups = mainStore.migrateAntieditGroups;
// GROUP_DEFAULTS is the same object for every store; export it directly.
export { GROUP_DEFAULTS };
export default mainStore;
