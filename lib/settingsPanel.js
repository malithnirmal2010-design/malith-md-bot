// #settings panel — shows this chat's settings and lets the user change
// them by replying with a number (1-7) within 10 minutes, same pattern
// as the #menu numbered replies. Tracked separately from the menu: in
// index.js the panel sent last in a chat wins, so a settings reply can
// never fire a menu category and vice versa.
//
// Multi-session: createSettingsPanel(settings) builds one instance per
// bot. Each instance has its OWN pending-panel Map (so two bots in the
// same group chat never collide) and reads/writes through the passed
// settings instance. The module-level exports below are the MAIN bot
// instance (default settings singleton) and behave exactly as before.
import defaultSettings from './settings.js';
import config from '../config.js';

const WINDOW_MS = 10 * 60 * 1000;

// Numbered items. The prefix is shown as info only — it is a global
// text value, not something a number reply can toggle; #7 is Antilink
// Action instead. Antilink cycles off → wa → all → off on each reply.
const ITEMS = [
  { n: 1, key: 'antidelete', label: 'Antidelete' },
  { n: 2, key: 'antiedit', label: 'Antiedit' },
  { n: 3, key: 'antilink', label: 'Antilink' },
  { n: 4, key: 'antispam', label: 'Antispam' },
  { n: 5, key: 'welcome', label: 'Welcome' },
  { n: 6, key: 'goodbye', label: 'Goodbye' },
  { n: 7, key: 'antilinkAction', label: 'Antilink Action' }
];

function isGroupJid(jid) {
  return typeof jid === 'string' && jid.endsWith('@g.us');
}

// One settings-panel state per bot. `settings` is that bot's settings
// instance (load/groupSettings/antideleteEnabled/antieditEnabled/
// setAntidelete/setAntiedit/setGroup).
export function createSettingsPanel(settings) {
  const settingsShownAt = new Map();

  // Effective value shown in the panel. Antidelete/antiedit use the
  // enabled helpers so groups show off by default (group-off change).
  function valueOf(jid, key) {
    const g = settings.groupSettings(jid);
    switch (key) {
      case 'antidelete': return settings.antideleteEnabled(jid) ? 'on' : 'off';
      case 'antiedit': return settings.antieditEnabled(jid) ? 'on' : 'off';
      case 'antilink': return g.antilink || 'off';
      case 'antispam': return g.antispam ? 'on' : 'off';
      case 'welcome': return g.welcome ? 'on' : 'off';
      case 'goodbye': return g.goodbye ? 'on' : 'off';
      case 'antilinkAction': return g.antilinkAction || 'delete';
      default: return '';
    }
  }

  function settingsText(jid) {
    const s = settings.load();
    const prefix = s.prefix || config.prefix;
    const rows = ITEMS.map(it => it.n + '️⃣ ' + it.label + ': ' + valueOf(jid, it.key)).join('\n');
    return (
      '⚙️ *SETTINGS*\n\n' +
      '◆ Prefix: ' + prefix + '\n' +
      '◆ Chat: ' + (isGroupJid(jid) ? 'Group' : 'Private Chat') + '\n\n' +
      rows + '\n\n' +
      '👇 Number eka reply karanna — setting eka maru wenawa\n' +
      '⏳ Reply within 10 min\n' +
      '© Malith-MD'
    );
  }

  function noteSettingsSent(jid) { settingsShownAt.set(jid, Date.now()); }

  // When was the settings panel last shown in this chat (null if none / expired)?
  function settingsPendingAt(jid) {
    const at = settingsShownAt.get(jid);
    if (!at || Date.now() - at > WINDOW_MS) { settingsShownAt.delete(jid); return null; }
    return at;
  }

  // Permissions mirror the existing toggles: groups — group admin (and
  // the bot must be an admin); private chats — owner only.
  function canUseSettings(ctx) {
    if (ctx.isGroup) {
      if (!ctx.isBotAdmin) return '❌ Bot eka group admin kenek karanna one.';
      if (!ctx.senderIsAdmin && !ctx.isOwner) return '⛔ Group admin kenek witharai meka use karanna puluwan.';
      return null;
    }
    if (!ctx.isOwner) return '⛔ Owner witharai meka use karanna puluwan.';
    return null;
  }

  async function sendSettings(ctx) {
    noteSettingsSent(ctx.jid);
    await ctx.reply(settingsText(ctx.jid));
  }

  // Apply one numbered toggle; returns the confirmation text.
  function applyToggle(jid, key) {
    const g = settings.groupSettings(jid);
    switch (key) {
      case 'antidelete': {
        const next = !settings.antideleteEnabled(jid);
        settings.setAntidelete(jid, next);
        return '✅ Antidelete: ' + (next ? 'on' : 'off');
      }
      case 'antiedit': {
        const next = !settings.antieditEnabled(jid);
        settings.setAntiedit(jid, next);
        return '✅ Antiedit: ' + (next ? 'on' : 'off');
      }
      case 'antilink': {
        const order = ['off', 'wa', 'all'];
        const next = order[(order.indexOf(g.antilink) + 1) % order.length];
        settings.setGroup(jid, 'antilink', next);
        return '✅ Antilink: ' + next;
      }
      case 'antispam': {
        const next = !g.antispam;
        settings.setGroup(jid, 'antispam', next);
        return '✅ Antispam: ' + (next ? 'on' : 'off');
      }
      case 'welcome': {
        const next = !g.welcome;
        settings.setGroup(jid, 'welcome', next);
        return '✅ Welcome message: ' + (next ? 'on' : 'off');
      }
      case 'goodbye': {
        const next = !g.goodbye;
        settings.setGroup(jid, 'goodbye', next);
        return '✅ Goodbye message: ' + (next ? 'on' : 'off');
      }
      case 'antilinkAction': {
        const next = g.antilinkAction === 'delete' ? 'warn' : 'delete';
        settings.setGroup(jid, 'antilinkAction', next);
        return '✅ Antilink action: ' + next;
      }
      default: return null;
    }
  }

  // Handle a bare "1".."7" reply after #settings. Returns true when the
  // message was consumed (a toggle, or a refusal for a non-permitted
  // sender); false when it is not a settings number at all.
  async function handleSettingsNumber(ctx, text) {
    const m = /^\s*([1-7])\s*$/.exec(text || '');
    if (!m) return false;
    if (!settingsPendingAt(ctx.jid)) return false;
    const err = canUseSettings(ctx);
    if (err) { await ctx.reply(err); return true; }
    const item = ITEMS[Number(m[1]) - 1];
    const reply = applyToggle(ctx.jid, item.key);
    if (reply) await ctx.reply(reply);
    return true;
  }

  return { ITEMS, settingsText, noteSettingsSent, settingsPendingAt, canUseSettings, sendSettings, applyToggle, handleSettingsNumber };
}

// MAIN bot instance: default settings singleton. Identical behavior
// to the pre-factory module.
const main = createSettingsPanel(defaultSettings);

export const { settingsText, noteSettingsSent, settingsPendingAt, canUseSettings, sendSettings, applyToggle, handleSettingsNumber } = main;
export { ITEMS };
export default main;
