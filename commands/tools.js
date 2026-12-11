// TOOLS commands (3) — prefix #
// #vv (view-once recovery), #tostatus (owner-only Status post) and
// #ai (AI chat via Google Gemini free tier).
// There is NO automatic resend: reply to a view-once message with #vv
// and the media goes to the owner's private ("You") chat, never to the
// chat where #vv was typed.
// ctx.antiguard is THIS bot's antiguard instance, so #vv on a guest
// bot sends to that guest owner's private chat only.
//
// #ai: the Gemini API key comes ONLY from process.env.GEMINI_API_KEY
// (a Secret env var on the host, like PAIR_PASSWORD). No key value is
// ever in code, files, the repo, logs or chat. Anyone can use #ai —
// there is no owner restriction, like #loveyou.

// Gemini generateContent REST endpoint (Google AI Studio / Gemini API).
// Model is overridable with GEMINI_MODEL because Google retires model
// names regularly — gemini-2.0-flash, for example, was shut down on
// 2026-06-01. Default is gemini-3.8-flash (Stable flash model on
// Google's official models page, 2026-12-11).
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';
const GEMINI_DEFAULT_MODEL = 'gemini-3.8-flash';

// Reply sent when GEMINI_API_KEY is not set on the host. It tells the
// owner how to create a free key himself — never ask for the key in chat.
const NO_KEY_REPLY =
  '🤖 AI key eka set karala na.\n' +
  'Google AI Studio (aistudio.google.com) eken free key ekak hadanna, ' +
  'bot-hosting eke Secret env var GEMINI_API_KEY widiyata set karanna, ' +
  'passe restart karanna.\n' +
  'Key eka chat eke ewanna epa.';

// Ask Gemini one question. Returns { ok: true, text } or
// { ok: false, error: 'no-key' | 'api' | 'empty', status? }.
// fetchImpl is injectable so tests can pass a mock fetch.
export async function askGemini(question, fetchImpl = fetch) {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) return { ok: false, error: 'no-key' };
  const model = (process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL).trim() || GEMINI_DEFAULT_MODEL;
  const url = GEMINI_URL + encodeURIComponent(model) + ':generateContent';
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: question }] }],
        generationConfig: { maxOutputTokens: 500 }
      })
    });
  } catch {
    return { ok: false, error: 'api' };
  }
  if (!res.ok) return { ok: false, error: 'api', status: res.status };
  let data;
  try { data = await res.json(); } catch { return { ok: false, error: 'api' }; }
  const text = (data && data.candidates && data.candidates[0] && data.candidates[0].content
    && Array.isArray(data.candidates[0].content.parts)
    ? data.candidates[0].content.parts.map(p => p.text || '').join('')
    : '').trim();
  if (!text) return { ok: false, error: 'empty' };
  return { ok: true, text };
}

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
  },

  // #ai — anyone can use it (no owner restriction, like #loveyou).
  // #ai <question> sends the question to Gemini and replies with the
  // answer in the same chat. One short friendly error on API failure —
  // no crash, no retry spam. Answers are capped at 500 output tokens.
  async ai(ctx) {
    const question = (ctx.args || []).join(' ').trim();
    if (!question) { await ctx.reply('❓ Usage: #ai <question>'); return; }
    if (!(process.env.GEMINI_API_KEY || '').trim()) { await ctx.reply(NO_KEY_REPLY); return; }
    try {
      const r = await askGemini(question);
      if (r.ok) { await ctx.reply(r.text); return; }
      if (r.error === 'no-key') { await ctx.reply(NO_KEY_REPLY); return; }
      await ctx.reply('❌ AI eken uththare ganna ba. Tikak passe try karanna.');
    } catch {
      await ctx.reply('❌ AI eken uththare ganna ba. Tikak passe try karanna.');
    }
  }
};
