// OWNER commands (10) — owner only. Prefix @
const { runtime, memory } = require('../lib/utils');
const settings = require('../lib/settings');

function needOwner(ctx) {
  if (!ctx.isOwner) { ctx.reply('⛔ Owner only command.'); return true; }
  return false;
}

module.exports = {
  // @privacy — toggle whether the bot answers in groups
  async privacy(ctx) {
    if (needOwner(ctx)) return;
    const s = settings.load();
    const v = s.privacy === 'private' ? 'public' : 'private';
    settings.set('privacy', v);
    await ctx.reply('🔒 Privacy: ' + v + (v === 'private' ? ' — bot eka groups wala answer karanne na.' : ' — bot eka groups walath answer karanawa.'));
  },

  // @block <number>
  async block(ctx) {
    if (needOwner(ctx)) return;
    const num = (ctx.args[0] || '').replace(/[^0-9]/g, '');
    if (!num) { await ctx.reply('Usage: @block <number>'); return; }
    await ctx.sock.updateBlockStatus(num + '@s.whatsapp.net', 'block');
    await ctx.reply('🚫 ' + num + ' block kala.');
  },

  // @unblock <number>
  async unblock(ctx) {
    if (needOwner(ctx)) return;
    const num = (ctx.args[0] || '').replace(/[^0-9]/g, '');
    if (!num) { await ctx.reply('Usage: @unblock <number>'); return; }
    await ctx.sock.updateBlockStatus(num + '@s.whatsapp.net', 'unblock');
    await ctx.reply('✅ ' + num + ' unblock kala.');
  },

  // @blocklist
  async blocklist(ctx) {
    if (needOwner(ctx)) return;
    try {
      const list = await ctx.sock.fetchBlocklist();
      if (!list.length) { await ctx.reply('🚫 Block karapu kenek na.'); return; }
      await ctx.reply('🚫 *Blocklist*\n\n' + list.map(j => '• ' + j.split('@')[0]).join('\n'));
    } catch (e) {
      await ctx.reply('❌ Blocklist ganna ba: ' + e.message);
    }
  },

  // @stats — bot stats
  async stats(ctx) {
    if (needOwner(ctx)) return;
    const s = settings.load();
    let groups = 0;
    try { groups = Object.keys(await ctx.sock.groupFetchAllParticipating()).length; } catch {}
    await ctx.reply(
      '📊 *Malith-MD Stats*\n\n' +
      '◆ Runtime: ' + runtime() + '\n' +
      '◆ Memory: ' + memory() + '\n' +
      '◆ Groups: ' + groups + '\n' +
      '◆ Paired users: ' + (ctx.sessions ? ctx.sessions.size : 0) + '\n' +
      '◆ Mode: ' + s.mode + ' | Prefix: ' + s.prefix
    );
  },

  // @chinfo <link> — WhatsApp channel info
  async chinfo(ctx) {
    if (needOwner(ctx)) return;
    const link = ctx.args[0];
    if (!link) { await ctx.reply('Usage: @chinfo <channel link>'); return; }
    try {
      const id = link.split('/').pop().split('?')[0];
      const meta = await ctx.sock.newsletterMetadata('invite', id);
      await ctx.reply(
        '📢 *Channel Info*\n\n' +
        '◆ Name: ' + (meta.name || '-') + '\n' +
        '◆ Followers: ' + (meta.subscribers || '-') + '\n' +
        '◆ ID: ' + (meta.id || id)
      );
    } catch {
      await ctx.reply('❌ Channel info ganna ba — link eka check karala balanna.');
    }
  },

  // @chpost <text> — post text to your saved channel
  async chpost(ctx) {
    if (needOwner(ctx)) return;
    const text = ctx.args.join(' ');
    const channelJid = settings.load().channelJid;
    if (!text) { await ctx.reply('Usage: @chpost <text>'); return; }
    if (!channelJid) { await ctx.reply('Channel ID ekak set karanna: @setcjid <channel id>'); return; }
    try {
      await ctx.sock.newsletterSendMessage(channelJid, { text });
      await ctx.reply('✅ Channel ekata post kala.');
    } catch (e) {
      await ctx.reply('❌ Post karanna ba: ' + e.message);
    }
  },

  // @sessions — paired users on the pairing site
  async sessions(ctx) {
    if (needOwner(ctx)) return;
    const list = ctx.sessions ? [...ctx.sessions] : [];
    if (!list.length) { await ctx.reply('👥 Sessions naha.'); return; }
    await ctx.reply('👥 *Sessions (' + list.length + ')*\n\n' + list.map(n => '• ' + n).join('\n'));
  },

  // @delsession <number|all>
  async delsession(ctx) {
    if (needOwner(ctx)) return;
    const arg = (ctx.args[0] || '').toLowerCase();
    if (!ctx.sessions) { await ctx.reply('Sessions list ekak naha.'); return; }
    if (arg === 'all') {
      ctx.sessions.clear();
      await ctx.reply('✅ Sessions okkoma delete kala.');
      return;
    }
    const num = arg.replace(/[^0-9]/g, '');
    if (!num || !ctx.sessions.delete(num)) {
      await ctx.reply('Usage: @delsession <number|all>');
      return;
    }
    await ctx.reply('✅ Session delete kala: ' + num);
  },

  // @broadcast <text> — send to all groups the bot is in
  async broadcast(ctx) {
    if (needOwner(ctx)) return;
    const text = ctx.args.join(' ');
    if (!text) { await ctx.reply('Usage: @broadcast <text>'); return; }
    let groups = {};
    try { groups = await ctx.sock.groupFetchAllParticipating(); } catch {}
    const ids = Object.keys(groups);
    let sent = 0;
    for (const id of ids) {
      try {
        await ctx.sock.sendMessage(id, { text: '📢 *Broadcast from Malith-MD*\n\n' + text });
        sent++;
      } catch {}
    }
    await ctx.reply('✅ Broadcast send kala: ' + sent + '/' + ids.length + ' groups.');
  }
};
