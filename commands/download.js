// DOWNLOAD commands (12) — prefix .
// These use public, key-free APIs. When a source has no public API the bot
// says so honestly and gives the search link instead of faking a file.
import axios from 'axios';
import { searchYouTube, downloadPanel, setPending, MAX_DURATION_SEC } from '../lib/youtube.js';

const UA = { 'User-Agent': 'Malith-MD/2.0.0' };
const FALLBACK = '❌ Download nathi — link eka check karala balanna.';

async function getJson(url, timeout = 15000) {
  const r = await axios.get(url, { headers: UA, timeout });
  return r.data;
}

// Movie/subtitle sites have no stable public API: give an honest search link.
function siteSearch(site, query, label) {
  if (!query) return 'Usage: ' + label;
  const q = encodeURIComponent(query);
  return (
    '🔎 *' + label + '*\n\n' +
    'Search: ' + site + q + '\n' +
    'Site eken download link eka ganna — bot eken direct file eka denna ba.'
  );
}

// .song / .video — YouTube search, then a DILA-style panel. The user
// replies bare "1"/"2" in the same chat within 15 min to download
// (routing lives in index.js via the lib/youtube.js pending choices).
async function ytCommand(ctx, kind) {
  const q = ctx.args.join(' ');
  if (!q) { await ctx.reply('Usage: ' + (kind === 'song' ? '.song' : '.video') + ' <name|link>'); return; }
  const label = kind === 'song' ? 'Song eka' : 'Video eka';
  try {
    const video = await searchYouTube(q);
    if (!video) { await ctx.reply('❌ ' + label + ' hoyaganna ba — name eka check karala ayeth try karanna.'); return; }
    if (video.seconds > MAX_DURATION_SEC) {
      await ctx.reply(
        '❌ *' + video.title + '*\n' +
        '⏱️ Duration: ' + video.duration + ' — 15 min walata wadi videos download karanna ba.\n' +
        '🔗 ' + video.url);
      return;
    }
    setPending(ctx.jid, { kind, videoId: video.videoId, title: video.title, url: video.url });
    await ctx.reply(downloadPanel(video, kind));
  } catch {
    await ctx.reply('❌ YouTube search eka wada kare na — passe ayeth try karanna.');
  }
}

export default {
  async cinesub(ctx) {
    await ctx.reply(siteSearch('https://cinesubz.co/?s=', ctx.args.join(' '), '@cinesub <name> — CineSubz search'));
  },
  async cinesub2(ctx) {
    await ctx.reply(siteSearch('https://cinesubz.co/?s=', ctx.args.join(' '), '@cinesub2 <name> — CineSubz search 2'));
  },
  async cinetv(ctx) {
    await ctx.reply(siteSearch('https://cinetv.to/?s=', ctx.args.join(' '), '@cinetv <name> — CineTV search'));
  },
  async cinetv2(ctx) {
    await ctx.reply(siteSearch('https://cinetv.to/?s=', ctx.args.join(' '), '@cinetv2 <name> — CineTV search 2'));
  },
  async sinhalasub(ctx) {
    await ctx.reply(siteSearch('https://sinhalasub.net/?s=', ctx.args.join(' '), '@sinhalasub <name> — SinhalaSub search'));
  },
  async subz(ctx) {
    await ctx.reply(siteSearch('https://subz.ws/?s=', ctx.args.join(' '), '@subz <name> — SubZ search'));
  },
  async cineverse(ctx) {
    await ctx.reply(siteSearch('https://cineverse.to/?s=', ctx.args.join(' '), '@cineverse <name> — CineVerse search'));
  },

  // .song — YouTube song search + download panel (reply 1 = audio, 2 = audio document)
  async song(ctx) {
    await ytCommand(ctx, 'song');
  },

  // .video — YouTube video search + download panel (reply 1 = video, 2 = video document)
  async video(ctx) {
    await ytCommand(ctx, 'video');
  },

  // @tt — TikTok video via the public tikwm API (no key).
  async tt(ctx) {
    const link = ctx.args[0];
    if (!link || !link.includes('tiktok.com')) {
      await ctx.reply('Usage: @tt <tiktok link>');
      return;
    }
    try {
      const data = await getJson('https://www.tikwm.com/api/?url=' + encodeURIComponent(link));
      if (!data || data.code !== 0 || !data.data) { await ctx.reply(FALLBACK); return; }
      const d = data.data;
      await ctx.reply(
        '🎵 *TikTok*\n' +
        '👤 @' + (d.author && d.author.unique_id ? d.author.unique_id : '?') + '\n' +
        '❤️ ' + (d.digg_count || 0) + '  💬 ' + (d.comment_count || 0) + '\n' +
        '📝 ' + (d.title || '') + '\n' +
        '🔗 Video: ' + (d.play || d.wmplay || '')
      );
    } catch {
      await ctx.reply(FALLBACK);
    }
  },

  // @fb — Facebook has no public download API: honest fallback.
  async fb(ctx) {
    const link = ctx.args[0];
    if (!link) { await ctx.reply('Usage: @fb <facebook link>'); return; }
    await ctx.reply(
      '📘 *Facebook video*\n\n' +
      'Facebook eken direct download API ekak naha — link eka browser eken open karala download karanna.\n🔗 ' + link
    );
  },

  // @ig — Instagram has no public download API: honest fallback.
  async ig(ctx) {
    const link = ctx.args[0];
    if (!link) { await ctx.reply('Usage: @ig <instagram link>'); return; }
    await ctx.reply(
      '📸 *Instagram*\n\n' +
      'Instagram eken direct download API ekak naha — link eka browser eken open karala balanna.\n🔗 ' + link
    );
  }
};
