// TOOLS commands (2) — prefix #
// #vv (view-once recovery) and #tostatus (owner-only Status post).
// There is NO automatic resend: reply to a view-once message with #vv
// and the media goes to the owner's private ("You") chat, never to the
// chat where #vv was typed.
// ctx.antiguard is THIS bot's antiguard instance, so #vv on a guest
// bot sends to that guest owner's private chat only.
export default {
  // #vv — reply to a view-once photo/video from someone else and the
  // media is sent to the owner's private chat. Own sent view-once
  // are refused.
  async vv(ctx) {
    await ctx.antiguard.resendQuotedViewOnce(ctx);
  },

  // #tostatus — OWNER-ONLY. Reply to a photo or video with #tostatus
  // and the bot posts that media to the owner's WhatsApp Status
  // (status@broadcast), original file as-is, no watermark, no extra
  // text. Only the owner may trigger it — a status post must never
  // come from another user. WhatsApp compresses status media itself,
  // so no zero-quality-loss promise is made anywhere.
  async tostatus(ctx) {
    if (!ctx.isOwner) { await ctx.reply('❌ #tostatus is owner-only.'); return; }
    const q = ctx.quoted;
    if (!q || (q.type !== 'image' && q.type !== 'video')) {
      await ctx.reply('❌ Reply to a photo or video with #tostatus.');
      return;
    }
    try {
      const media = await ctx.downloadQuoted();
      const inner = q.message[q.rawType] || {};
      const content = q.type === 'image'
        ? { image: media, caption: inner.caption || '' }
        : { video: media, caption: inner.caption || '' };
      if (inner.mimetype) content.mimetype = inner.mimetype;
      await ctx.sock.sendMessage('status@broadcast', content);
      await ctx.reply('✅ Status posted.');
    } catch {
      await ctx.reply('❌ Status post karanna ba.');
    }
  }
};
