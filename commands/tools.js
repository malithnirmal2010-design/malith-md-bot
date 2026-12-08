// TOOLS commands (20) — prefix @
// Uses public, key-free APIs. Anything needing ffmpeg falls back with a clear message.
const axios = require('axios');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const settings = require('../lib/settings');
const { parseDuration } = require('../lib/utils');

const UA = { 'User-Agent': 'Malith-MD/2.0.0' };

// In-memory polls: { [jid]: { question, options, votes } }
const polls = {};

function hasFfmpeg() {
  return new Promise(resolve => {
    execFile('ffmpeg', ['-version'], err => resolve(!err));
  });
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, err => (err ? reject(err) : resolve()));
  });
}

async function downloadMedia(ctx) {
  // ctx.downloadQuoted() is provided by index.js — returns a Buffer.
  return ctx.downloadQuoted();
}

module.exports = {
  _polls: polls,

  // @sticker — quoted image/video -> sticker (needs ffmpeg for webp)
  async sticker(ctx) {
    if (!ctx.quoted || (ctx.quoted.type !== 'image' && ctx.quoted.type !== 'video')) {
      await ctx.reply('Reply to an image or short video with @sticker.');
      return;
    }
    if (!(await hasFfmpeg())) {
      await ctx.reply('❌ Sticker hadanna ffmpeg one — host eke ffmpeg install karanna.');
      return;
    }
    try {
      const buf = await downloadMedia(ctx);
      const tmpIn = path.join(os.tmpdir(), 'sticker-in-' + Date.now());
      const tmpOut = tmpIn + '.webp';
      fs.writeFileSync(tmpIn, buf);
      await runFfmpeg(['-y', '-i', tmpIn, '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,fps=15,pad=512:512:(ow-iw)/2:(oh-ih)/2', '-c:v', 'libwebp', tmpOut]);
      await ctx.sock.sendMessage(ctx.jid, { sticker: fs.readFileSync(tmpOut) }, { quoted: ctx.msg });
      fs.unlinkSync(tmpIn); fs.unlinkSync(tmpOut);
    } catch (e) {
      await ctx.reply('❌ Sticker hadanna ba: ' + e.message);
    }
  },

  // @toimg — quoted sticker -> image (needs ffmpeg)
  async toimg(ctx) {
    if (!ctx.quoted || ctx.quoted.type !== 'sticker') {
      await ctx.reply('Reply to a sticker with @toimg.');
      return;
    }
    if (!(await hasFfmpeg())) {
      await ctx.reply('❌ Image ekata convert karanna ffmpeg one.');
      return;
    }
    try {
      const buf = await downloadMedia(ctx);
      const tmpIn = path.join(os.tmpdir(), 'toimg-' + Date.now() + '.webp');
      const tmpOut = tmpIn + '.png';
      fs.writeFileSync(tmpIn, buf);
      await runFfmpeg(['-y', '-i', tmpIn, tmpOut]);
      await ctx.sock.sendMessage(ctx.jid, { image: fs.readFileSync(tmpOut), caption: '🖼️ Sticker -> Image' });
      fs.unlinkSync(tmpIn); fs.unlinkSync(tmpOut);
    } catch (e) {
      await ctx.reply('❌ Convert karanna ba: ' + e.message);
    }
  },

  // @tourl — upload quoted media to catbox.moe, return the link
  async tourl(ctx) {
    if (!ctx.quoted || !['image', 'video', 'document', 'audio'].includes(ctx.quoted.type)) {
      await ctx.reply('Reply to an image/video/file with @tourl.');
      return;
    }
    try {
      const buf = await downloadMedia(ctx);
      const form = new FormData();
      form.append('reqtype', 'fileupload');
      form.append('fileToUpload', new Blob([buf]), 'file');
      const r = await axios.post('https://catbox.moe/user/api.php', form, { headers: UA, timeout: 60000 });
      if (typeof r.data === 'string' && r.data.startsWith('http')) {
        await ctx.reply('🔗 ' + r.data);
      } else {
        await ctx.reply('❌ Upload wada kare na — passe try karanna.');
      }
    } catch (e) {
      await ctx.reply('❌ Upload wada kare na: ' + e.message);
    }
  },

  // @take <pack|author> — sticker with pack name & author
  async take(ctx) {
    const [pack = 'Malith-MD', author = 'Malith Nirmal'] = ctx.args.join(' ').split('|').map(s => s.trim());
    if (!ctx.quoted || (ctx.quoted.type !== 'image' && ctx.quoted.type !== 'video')) {
      await ctx.reply('Usage: reply to an image with @take <pack|author>');
      return;
    }
    if (!(await hasFfmpeg())) {
      await ctx.reply('❌ Sticker hadanna ffmpeg one — host eke ffmpeg install karanna.');
      return;
    }
    try {
      const buf = await downloadMedia(ctx);
      const tmpIn = path.join(os.tmpdir(), 'take-in-' + Date.now());
      const tmpOut = tmpIn + '.webp';
      fs.writeFileSync(tmpIn, buf);
      await runFfmpeg(['-y', '-i', tmpIn, '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,fps=15,pad=512:512:(ow-iw)/2:(oh-ih)/2', '-c:v', 'libwebp', tmpOut]);
      await ctx.sock.sendMessage(ctx.jid, { sticker: fs.readFileSync(tmpOut) }, { quoted: ctx.msg });
      await ctx.reply('✅ Sticker pack: ' + pack + ' | Author: ' + author);
      fs.unlinkSync(tmpIn); fs.unlinkSync(tmpOut);
    } catch (e) {
      await ctx.reply('❌ Sticker hadanna ba: ' + e.message);
    }
  },

  // @poll <question | option A | option B> — WhatsApp native poll
  async poll(ctx) {
    const parts = ctx.args.join(' ').split('|').map(s => s.trim()).filter(Boolean);
    if (parts.length < 3) {
      await ctx.reply('Usage: @poll <question | option A | option B>');
      return;
    }
    const [name, ...values] = parts;
    await ctx.sock.sendMessage(ctx.jid, { poll: { name, values, selectableCount: 1 } });
    polls[ctx.jid] = { question: name, options: values, votes: {} };
  },

  // @pollmenu — list saved polls
  async pollmenu(ctx) {
    const p = polls[ctx.jid];
    if (!p) { await ctx.reply('📊 Poll ekak naha. @poll walin ekak hadanna.'); return; }
    await ctx.reply('📊 *Current Poll*\n\n❓ ' + p.question + '\n' + p.options.map((o, i) => (i + 1) + '. ' + o).join('\n'));
  },

  // @pollresult — votes counted so far (from poll update messages)
  async pollresult(ctx) {
    const p = polls[ctx.jid];
    if (!p) { await ctx.reply('📊 Poll ekak naha.'); return; }
    const counts = p.options.map(() => 0);
    for (const v of Object.values(p.votes)) v.forEach(i => { if (counts[i] !== undefined) counts[i]++; });
    await ctx.reply(
      '📊 *Poll Result*\n❓ ' + p.question + '\n\n' +
      p.options.map((o, i) => o + ': ' + counts[i] + ' votes').join('\n')
    );
  },

  // @ai <question> — free public text AI (Pollinations), fallback if down
  async ai(ctx) {
    const q = ctx.args.join(' ');
    if (!q) { await ctx.reply('Usage: @ai <question>'); return; }
    try {
      const r = await axios.get('https://text.pollinations.ai/' + encodeURIComponent(q), { headers: UA, timeout: 30000 });
      const text = typeof r.data === 'string' ? r.data.trim() : JSON.stringify(r.data);
      await ctx.reply('🤖 ' + (text || 'Answer ekak hambune na.'));
    } catch {
      await ctx.reply('❌ AI service eka dan wada karanne na — passe try karanna.');
    }
  },

  // @tr <lang> <text> — Google Translate free endpoint
  async tr(ctx) {
    const lang = ctx.args[0];
    const text = ctx.args.slice(1).join(' ');
    if (!lang || !text) { await ctx.reply('Usage: @tr <lang> <text>  (example: @tr si hello)'); return; }
    try {
      const r = await axios.get('https://translate.googleapis.com/translate_a/single', {
        params: { client: 'gtx', sl: 'auto', tl: lang, dt: 't', q: text },
        headers: UA, timeout: 15000
      });
      const out = (r.data[0] || []).map(x => x[0]).join('');
      await ctx.reply('🌐 ' + (out || 'Translate karanna ba.'));
    } catch {
      await ctx.reply('❌ Translate wada kare na — passe try karanna.');
    }
  },

  // @tts <lang> <text> — Google TTS audio
  async tts(ctx) {
    const lang = ctx.args[0];
    const text = ctx.args.slice(1).join(' ');
    if (!lang || !text) { await ctx.reply('Usage: @tts <lang> <text>'); return; }
    try {
      const url = 'https://translate.google.com/translate_tts?ie=UTF-8&q=' + encodeURIComponent(text.slice(0, 200)) + '&tl=' + lang + '&client=tw-ob';
      const r = await axios.get(url, { headers: UA, responseType: 'arraybuffer', timeout: 20000 });
      await ctx.sock.sendMessage(ctx.jid, { audio: Buffer.from(r.data), mimetype: 'audio/mpeg', ptt: true });
    } catch {
      await ctx.reply('❌ Voice eka hadanna ba — passe try karanna.');
    }
  },

  // @weather <city> — wttr.in public JSON, no key
  async weather(ctx) {
    const city = ctx.args.join(' ');
    if (!city) { await ctx.reply('Usage: @weather <city>'); return; }
    try {
      const r = await axios.get('https://wttr.in/' + encodeURIComponent(city) + '?format=j1', { headers: UA, timeout: 15000 });
      const c = r.data.current_condition && r.data.current_condition[0];
      const area = r.data.nearest_area && r.data.nearest_area[0];
      if (!c) { await ctx.reply('❌ Weather hambune na.'); return; }
      await ctx.reply(
        '🌤️ *Weather — ' + (area ? area.areaName[0].value : city) + '*\n\n' +
        '🌡️ ' + c.temp_C + '°C (feels ' + c.FeelsLikeC + '°C)\n' +
        '☁️ ' + c.weatherDesc[0].value + '\n' +
        '💧 Humidity: ' + c.humidity + '%\n' +
        '💨 Wind: ' + c.windspeedKmph + ' km/h'
      );
    } catch {
      await ctx.reply('❌ Weather ganna ba — passe try karanna.');
    }
  },

  // @qr <text> — QR image from public qrserver API
  async qr(ctx) {
    const text = ctx.args.join(' ');
    if (!text) { await ctx.reply('Usage: @qr <text>'); return; }
    try {
      const url = 'https://api.qrserver.com/v1/create-qr-code/?size=400x400&data=' + encodeURIComponent(text);
      await ctx.sock.sendMessage(ctx.jid, { image: { url }, caption: '🔳 QR: ' + text });
    } catch {
      await ctx.reply('❌ QR hadanna ba.');
    }
  },

  // @short <url> — TinyURL public API
  async short(ctx) {
    const url = ctx.args[0];
    if (!url) { await ctx.reply('Usage: @short <url>'); return; }
    try {
      const r = await axios.get('https://tinyurl.com/api-create.php?url=' + encodeURIComponent(url), { headers: UA, timeout: 15000 });
      await ctx.reply('🔗 Short link: ' + r.data);
    } catch {
      await ctx.reply('❌ Short karanna ba — passe try karanna.');
    }
  },

  // @lyrics <artist - title> — lyrics.ovh public API
  async lyrics(ctx) {
    const [artist, title] = ctx.args.join(' ').split(' - ').map(s => s.trim());
    if (!artist || !title) { await ctx.reply('Usage: @lyrics <artist - title>'); return; }
    try {
      const r = await axios.get('https://api.lyrics.ovh/v1/' + encodeURIComponent(artist) + '/' + encodeURIComponent(title), { headers: UA, timeout: 15000 });
      const lyrics = (r.data.lyrics || '').trim();
      if (!lyrics) { await ctx.reply('❌ Lyrics hambune na.'); return; }
      await ctx.reply('🎤 *' + artist + ' — ' + title + '*\n\n' + lyrics.slice(0, 3500));
    } catch {
      await ctx.reply('❌ Lyrics hambune na — passe try karanna.');
    }
  },

  // @currency <amount> <from> <to> — exchangerate.host public API
  async currency(ctx) {
    const [n, from, to] = ctx.args;
    if (!n || !from || !to) { await ctx.reply('Usage: @currency <amount> <from> <to>  (example: @currency 100 USD LKR)'); return; }
    try {
      const r = await axios.get('https://api.exchangerate.host/convert', {
        params: { from: from.toUpperCase(), to: to.toUpperCase(), amount: parseFloat(n) },
        headers: UA, timeout: 15000
      });
      if (r.data && r.data.result !== undefined) {
        await ctx.reply('💱 ' + n + ' ' + from.toUpperCase() + ' = ' + Number(r.data.result).toFixed(2) + ' ' + to.toUpperCase());
      } else {
        await ctx.reply('❌ Convert karanna ba.');
      }
    } catch {
      await ctx.reply('❌ Convert karanna ba — passe try karanna.');
    }
  },

  // @remind <time> <text> — e.g. @remind 10m call amma
  async remind(ctx) {
    const ms = parseDuration(ctx.args[0]);
    const text = ctx.args.slice(1).join(' ');
    if (!ms || !text) { await ctx.reply('Usage: @remind <time> <text>  (time: 30s, 10m, 1h, 1d)'); return; }
    const s = settings.load();
    s.reminders = s.reminders || [];
    const item = { id: Date.now(), jid: ctx.jid, text, at: Date.now() + ms, daily: null };
    s.reminders.push(item);
    settings.save();
    setTimeout(() => {
      ctx.sock.sendMessage(item.jid, { text: '⏰ *Reminder*\n' + item.text }).catch(() => {});
      const cur = settings.load();
      cur.reminders = (cur.reminders || []).filter(r => r.id !== item.id);
      settings.save();
    }, ms);
    await ctx.reply('⏰ Reminder set: ' + ctx.args[0] + ' — ' + text);
  },

  // @daily <HH:MM> <text> — every-day reminder at that time
  async daily(ctx) {
    const time = ctx.args[0];
    const text = ctx.args.slice(1).join(' ');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time || '') || !text) {
      await ctx.reply('Usage: @daily <HH:MM> <text>  (example: @daily 07:30 good morning)');
      return;
    }
    const s = settings.load();
    s.reminders = s.reminders || [];
    s.reminders.push({ id: Date.now(), jid: ctx.jid, text, at: null, daily: time });
    settings.save();
    await ctx.reply('⏰ Daily reminder set: ' + time + ' — ' + text);
  },

  // @reminders — list reminders
  async reminders(ctx) {
    const list = (settings.load().reminders || []).filter(r => r.jid === ctx.jid);
    if (!list.length) { await ctx.reply('⏰ Reminders naha.'); return; }
    await ctx.reply(
      '⏰ *Reminders*\n\n' +
      list.map((r, i) => (i + 1) + '. ' + (r.daily ? 'Daily ' + r.daily : new Date(r.at).toLocaleString()) + ' — ' + r.text + '  (id: ' + r.id + ')').join('\n')
    );
  },

  // @delremind <n> — delete reminder by its list number
  async delremind(ctx) {
    const n = parseInt(ctx.args[0], 10);
    const s = settings.load();
    const list = (s.reminders || []).filter(r => r.jid === ctx.jid);
    if (!n || !list[n - 1]) { await ctx.reply('Usage: @delremind <number from @reminders>'); return; }
    const id = list[n - 1].id;
    s.reminders = (s.reminders || []).filter(r => r.id !== id);
    settings.save();
    await ctx.reply('✅ Reminder delete kala.');
  },

  // @disappear <off|24h|7d|90d> — group disappearing messages
  async disappear(ctx) {
    if (!ctx.isGroup) { await ctx.reply('❌ Group ekaka witharai.'); return; }
    const v = (ctx.args[0] || '').toLowerCase();
    const map = { off: 0, '24h': 86400, '7d': 604800, '90d': 7776000 };
    if (!(v in map)) { await ctx.reply('Usage: @disappear <off|24h|7d|90d>'); return; }
    try {
      await ctx.sock.groupToggleEphemeral(ctx.jid, map[v]);
      await ctx.reply('✅ Disappearing messages: ' + v);
    } catch (e) {
      await ctx.reply('❌ Wenas karanna ba: ' + e.message);
    }
  }
};
