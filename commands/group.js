// GROUP commands (29) — prefix #
// Most need the bot to be a group admin. Warns are kept in settings.json.
// (settings come from ctx.settings — this bot's own store, never a singleton)

function needGroup(ctx) {
  if (!ctx.isGroup) { ctx.reply('❌ Me command eka group ekaka witharai wada karanne.'); return true; }
  return false;
}

function needAdmin(ctx) {
  if (needGroup(ctx)) return true;
  if (!ctx.isBotAdmin) { ctx.reply('❌ Bot eka group admin kenek karanna one.'); return true; }
  if (!ctx.senderIsAdmin && !ctx.isOwner) { ctx.reply('⛔ Group admin kenek witharai meka use karanna puluwan.'); return true; }
  return false;
}

// #antiedit / #antidelete work in groups (group admin, as before) and
// in private chats (owner only). Other group commands stay group-only.
function needGuardAdmin(ctx) {
  if (ctx.isGroup) return needAdmin(ctx);
  if (!ctx.isOwner) { ctx.reply('⛔ Owner witharai meka use karanna puluwan.'); return true; }
  return false;
}

function userJid(arg) {
  if (!arg) return null;
  const num = String(arg).replace(/[^0-9]/g, '');
  return num ? num + '@s.whatsapp.net' : null;
}

function getWarns(ctx, jid) {
  const g = ctx.settings.groupSettings(jid);
  g.warns = g.warns || {};
  return g.warns;
}

export default {
  async kick(ctx) {
    if (needAdmin(ctx)) return;
    const target = ctx.mentioned[0] || userJid(ctx.args[0]);
    if (!target) { await ctx.reply('Usage: #kick <@user>'); return; }
    await ctx.sock.groupParticipantsUpdate(ctx.jid, [target], 'remove');
    await ctx.reply('✅ ' + target.split('@')[0] + ' group eken remove kala.');
  },

  async add(ctx) {
    if (needAdmin(ctx)) return;
    const target = userJid(ctx.args[0]);
    if (!target) { await ctx.reply('Usage: #add <number with country code>'); return; }
    try {
      await ctx.sock.groupParticipantsUpdate(ctx.jid, [target], 'add');
      await ctx.reply('✅ ' + ctx.args[0] + ' group ekata add kala.');
    } catch (e) {
      await ctx.reply('❌ Add karanna ba: ' + e.message);
    }
  },

  async promote(ctx) {
    if (needAdmin(ctx)) return;
    const target = ctx.mentioned[0] || userJid(ctx.args[0]);
    if (!target) { await ctx.reply('Usage: #promote <@user>'); return; }
    await ctx.sock.groupParticipantsUpdate(ctx.jid, [target], 'promote');
    await ctx.reply('✅ ' + target.split('@')[0] + ' admin kala.');
  },

  async demote(ctx) {
    if (needAdmin(ctx)) return;
    const target = ctx.mentioned[0] || userJid(ctx.args[0]);
    if (!target) { await ctx.reply('Usage: #demote <@user>'); return; }
    await ctx.sock.groupParticipantsUpdate(ctx.jid, [target], 'demote');
    await ctx.reply('✅ ' + target.split('@')[0] + ' admin eken ain kala.');
  },

  async mute(ctx) {
    if (needAdmin(ctx)) return;
    await ctx.sock.groupSettingUpdate(ctx.jid, 'announcement');
    await ctx.reply('🔇 Group mute kala — admins witharai message danna puluwan.');
  },

  async unmute(ctx) {
    if (needAdmin(ctx)) return;
    await ctx.sock.groupSettingUpdate(ctx.jid, 'not_announcement');
    await ctx.reply('🔊 Group unmute kala.');
  },

  async lock(ctx) {
    if (needAdmin(ctx)) return;
    await ctx.sock.groupSettingUpdate(ctx.jid, 'locked');
    await ctx.reply('🔒 Group lock kala — admins witharai settings wenas karanna puluwan.');
  },

  async unlock(ctx) {
    if (needAdmin(ctx)) return;
    await ctx.sock.groupSettingUpdate(ctx.jid, 'unlocked');
    await ctx.reply('🔓 Group unlock kala.');
  },

  async setname(ctx) {
    if (needAdmin(ctx)) return;
    const name = ctx.args.join(' ');
    if (!name) { await ctx.reply('Usage: #setname <text>'); return; }
    await ctx.sock.groupUpdateSubject(ctx.jid, name);
    await ctx.reply('✅ Group name: ' + name);
  },

  async setdesc(ctx) {
    if (needAdmin(ctx)) return;
    const desc = ctx.args.join(' ');
    if (!desc) { await ctx.reply('Usage: #setdesc <text>'); return; }
    await ctx.sock.groupUpdateDescription(ctx.jid, desc);
    await ctx.reply('✅ Group description wenas kala.');
  },

  async link(ctx) {
    if (needGroup(ctx)) return;
    try {
      const code = await ctx.sock.groupInviteCode(ctx.jid);
      await ctx.reply('🔗 Group link:\nhttps://chat.whatsapp.com/' + code);
    } catch (e) {
      await ctx.reply('❌ Link ganna ba: ' + e.message);
    }
  },

  async revoke(ctx) {
    if (needAdmin(ctx)) return;
    await ctx.sock.groupRevokeInvite(ctx.jid);
    await ctx.reply('✅ Group link revoke kala — aluth link ekak haduna. @link walin ganna.');
  },

  async tagall(ctx) {
    if (needAdmin(ctx)) return;
    const meta = await ctx.sock.groupMetadata(ctx.jid);
    const members = meta.participants.map(p => p.id);
    const text = ctx.args.join(' ') || '📢 Tag All';
    await ctx.sock.sendMessage(ctx.jid, { text, mentions: members });
  },

  async hidetag(ctx) {
    if (needAdmin(ctx)) return;
    const meta = await ctx.sock.groupMetadata(ctx.jid);
    const members = meta.participants.map(p => p.id);
    const text = ctx.args.join(' ') || '📢';
    await ctx.sock.sendMessage(ctx.jid, { text, mentions: members });
  },

  async admins(ctx) {
    if (needGroup(ctx)) return;
    const meta = await ctx.sock.groupMetadata(ctx.jid);
    const admins = meta.participants.filter(p => p.admin).map(p => '• @' + p.id.split('@')[0]);
    await ctx.sock.sendMessage(ctx.jid, {
      text: '👑 *Group Admins*\n\n' + (admins.join('\n') || 'Admin kenek na.'),
      mentions: meta.participants.filter(p => p.admin).map(p => p.id)
    });
  },

  async groupinfo(ctx) {
    if (needGroup(ctx)) return;
    const meta = await ctx.sock.groupMetadata(ctx.jid);
    await ctx.reply(
      'ℹ️ *Group Info*\n\n' +
      '◆ Name: ' + meta.subject + '\n' +
      '◆ Members: ' + meta.participants.length + '\n' +
      '◆ Created: ' + new Date(meta.creation * 1000).toLocaleDateString() + '\n' +
      '◆ Description: ' + (meta.desc || '—')
    );
  },

  async requests(ctx) {
    if (needAdmin(ctx)) return;
    try {
      const req = await ctx.sock.groupRequestParticipantsList(ctx.jid);
      if (!req.length) { await ctx.reply('📥 Pending requests naha.'); return; }
      await ctx.reply('📥 *Pending Requests*\n\n' + req.map(r => '• ' + r.jid.split('@')[0]).join('\n'));
    } catch (e) {
      await ctx.reply('❌ Requests balanna ba: ' + e.message);
    }
  },

  async approve(ctx) {
    if (needAdmin(ctx)) return;
    const who = (ctx.args[0] || '').toLowerCase();
    if (who !== 'all') { await ctx.reply('Usage: #approve all'); return; }
    const req = await ctx.sock.groupRequestParticipantsList(ctx.jid);
    for (const r of req) {
      await ctx.sock.groupRequestParticipantsUpdate(ctx.jid, [r.jid], 'approve');
    }
    await ctx.reply('✅ Requests ' + req.length + 'k approve kala.');
  },

  async reject(ctx) {
    if (needAdmin(ctx)) return;
    const who = (ctx.args[0] || '').toLowerCase();
    if (who !== 'all') { await ctx.reply('Usage: #reject all'); return; }
    const req = await ctx.sock.groupRequestParticipantsList(ctx.jid);
    for (const r of req) {
      await ctx.sock.groupRequestParticipantsUpdate(ctx.jid, [r.jid], 'reject');
    }
    await ctx.reply('✅ Requests ' + req.length + 'k reject kala.');
  },

  async antilink(ctx) {
    if (needAdmin(ctx)) return;
    const v = (ctx.args[0] || '').toLowerCase();
    if (!['wa', 'all', 'off'].includes(v)) {
      await ctx.reply('Usage: #antilink <wa|all|off>');
      return;
    }
    ctx.settings.setGroup(ctx.jid, 'antilink', v);
    await ctx.reply('✅ Antilink: ' + v);
  },

  async antilinkact(ctx) {
    if (needAdmin(ctx)) return;
    const v = (ctx.args[0] || '').toLowerCase();
    if (!['delete', 'warn'].includes(v)) {
      await ctx.reply('Usage: #antilinkact <delete|warn>');
      return;
    }
    ctx.settings.setGroup(ctx.jid, 'antilinkAction', v);
    await ctx.reply('✅ Antilink action: ' + v);
  },

  async antispam(ctx) {
    if (needAdmin(ctx)) return;
    const v = (ctx.args[0] || '').toLowerCase();
    if (!['on', 'off'].includes(v)) {
      await ctx.reply('Usage: #antispam <on|off>');
      return;
    }
    ctx.settings.setGroup(ctx.jid, 'antispam', v === 'on');
    await ctx.reply('✅ Antispam: ' + v);
  },

  async warn(ctx) {
    if (needAdmin(ctx)) return;
    const target = ctx.mentioned[0] || userJid(ctx.args[0]);
    if (!target) { await ctx.reply('Usage: #warn <@user>'); return; }
    const warns = getWarns(ctx, ctx.jid);
    const num = target.split('@')[0];
    warns[num] = (warns[num] || 0) + 1;
    ctx.settings.save();
    await ctx.reply('⚠️ @' + num + ' — warns: ' + warns[num] + '/3');
    if (warns[num] >= 3) {
      await ctx.sock.groupParticipantsUpdate(ctx.jid, [target], 'remove');
      warns[num] = 0;
      ctx.settings.save();
      await ctx.reply('🚫 @' + num + ' warns 3k wadi nisa group eken remove kala.');
    }
  },

  async resetwarn(ctx) {
    if (needAdmin(ctx)) return;
    const target = ctx.mentioned[0] || userJid(ctx.args[0]);
    if (!target) { await ctx.reply('Usage: #resetwarn <@user>'); return; }
    const warns = getWarns(ctx, ctx.jid);
    warns[target.split('@')[0]] = 0;
    ctx.settings.save();
    await ctx.reply('✅ Warns reset kala.');
  },

  async warns(ctx) {
    if (needGroup(ctx)) return;
    const warns = getWarns(ctx, ctx.jid);
    const entries = Object.entries(warns).filter(([, n]) => n > 0);
    if (!entries.length) { await ctx.reply('⚠️ Warns thiyena kenek na.'); return; }
    await ctx.reply('⚠️ *Warns*\n\n' + entries.map(([n, c]) => '• @' + n + ': ' + c + '/3').join('\n'));
  },

  async welcome(ctx) {
    if (needAdmin(ctx)) return;
    const mode = (ctx.args[0] || '').toLowerCase();
    if (mode === 'on' || mode === 'off') {
      ctx.settings.setGroup(ctx.jid, 'welcome', mode === 'on');
      await ctx.reply('✅ Welcome message: ' + mode);
    } else if (mode === 'set') {
      const text = ctx.args.slice(1).join(' ');
      if (!text) { await ctx.reply('Usage: #welcome set <text>'); return; }
      ctx.settings.setGroup(ctx.jid, 'welcomeText', text);
      await ctx.reply('✅ Welcome text save kala.');
    } else {
      await ctx.reply('Usage: #welcome <on|off|set>');
    }
  },

  async goodbye(ctx) {
    if (needAdmin(ctx)) return;
    const mode = (ctx.args[0] || '').toLowerCase();
    if (mode === 'on' || mode === 'off') {
      ctx.settings.setGroup(ctx.jid, 'goodbye', mode === 'on');
      await ctx.reply('✅ Goodbye message: ' + mode);
    } else if (mode === 'set') {
      const text = ctx.args.slice(1).join(' ');
      if (!text) { await ctx.reply('Usage: #goodbye set <text>'); return; }
      ctx.settings.setGroup(ctx.jid, 'goodbyeText', text);
      await ctx.reply('✅ Goodbye text save kala.');
    } else {
      await ctx.reply('Usage: #goodbye <on|off|set>');
    }
  },

  async antiedit(ctx) {
    if (needGuardAdmin(ctx)) return;
    const v = (ctx.args[0] || '').toLowerCase();
    if (!['on', 'off'].includes(v)) {
      await ctx.reply('Usage: #antiedit <on|off>');
      return;
    }
    // Records the explicit choice, so the group-default migration never
    // turns this chat off again. Groups default off, private chats on.
    ctx.settings.setAntiedit(ctx.jid, v === 'on');
    await ctx.reply('✅ Antiedit: ' + v);
  },

  async antidelete(ctx) {
    if (needGuardAdmin(ctx)) return;
    const v = (ctx.args[0] || '').toLowerCase();
    if (!['on', 'off'].includes(v)) {
      await ctx.reply('Usage: #antidelete <on|off>');
      return;
    }
    // Records the explicit choice, so the group-default migration never
    // turns this chat off again. Groups default off, private chats on.
    ctx.settings.setAntidelete(ctx.jid, v === 'on');
    await ctx.reply('✅ Antidelete: ' + v);
  },

  async gsettings(ctx) {
    if (needGroup(ctx)) return;
    const g = ctx.settings.groupSettings(ctx.jid);
    await ctx.reply(
      '⚙️ *Group Settings*\n\n' +
      '◆ Welcome: ' + (g.welcome ? 'on' : 'off') + '\n' +
      '◆ Goodbye: ' + (g.goodbye ? 'on' : 'off') + '\n' +
      '◆ Antilink: ' + g.antilink + ' (' + g.antilinkAction + ')\n' +
      '◆ Antispam: ' + (g.antispam ? 'on' : 'off') + '\n' +
      '◆ Antiedit: ' + (ctx.settings.antieditEnabled(ctx.jid) ? 'on' : 'off') + '\n' +
      '◆ Antidelete: ' + (ctx.settings.antideleteEnabled(ctx.jid) ? 'on' : 'off')
    );
  },

  async leave(ctx) {
    if (needAdmin(ctx)) return;
    await ctx.reply('👋 Malith-MD group eken yanawa. Bye!');
    await ctx.sock.groupLeave(ctx.jid);
  }
};
