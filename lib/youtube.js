// lib/youtube.js — YouTube search + download for .song / .video (Malith-MD).
// Search: yt-search (no API key). Download: yt-dlp Python zipapp
// (executed via yt-dlp-wrap with system python3 — much lighter on memory
// than the standalone PyInstaller binary) + system ffmpeg preferred.
// No secrets, tokens, passwords or cookies are used anywhere here.
//
// How the helper binaries get there (bot-hosting keeps node_modules across
// pulls but overwrites repo files, so binaries cannot be committed):
//  - `npm install` runs scripts/ensure-ytdlp.mjs (postinstall, best-effort)
//    which downloads the yt-dlp zipapp into ./bin/yt-dlp.
//  - ffmpeg is resolved from the system PATH (the host has it). Only if
//    the system has none does the first .song/.video use lazily download
//    a static build into ./bin/ffmpeg (see resolveFfmpeg below).
// ffmpeg resolution: system ffmpeg on PATH -> bundled ./bin/ffmpeg ->
// none. With ffmpeg, audio is converted to real MP3 and video+audio are
// merged to MP4; without any ffmpeg the bot sends the best audio stream
// as-is (m4a) and says so honestly.
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import yts from 'yt-search';
import YTDlpWrapModule from 'yt-dlp-wrap';

// yt-dlp-wrap is CJS with `exports.default = YTDlpWrap`, so the ESM
// default import is the exports object — unwrap to the class itself.
const YTDlpWrap = YTDlpWrapModule.default || YTDlpWrapModule;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_DIR = path.join(__dirname, '..', 'bin');
const BIN_PATH = path.join(BIN_DIR, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const PAIR_LINK = 'https://8v2e4u2dmi.apps.bot-hosting.cloud';

export const MAX_DURATION_SEC = 15 * 60; // 15 minutes — longer videos are refused
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB — bigger videos are not sent
export const PENDING_TTL_MS = 15 * 60 * 1000; // reply "1"/"2" within 15 minutes

// ---------- ffmpeg ----------
// Resolution order: system ffmpeg on PATH -> bundled static binary in
// ./bin/ffmpeg -> none (graceful fallback: m4a audio / honest failure).
// The bundled binary is a static ffmpeg 6.0 Linux x64 build from the
// ffmpeg-static GitHub Releases (~30 MB .gz download, ~80 MB on disk).
// It is fetched lazily on first use ONLY (never at install — the host
// has system ffmpeg); a host that cannot run it simply falls back.
const FFMPEG_BIN = path.join(BIN_DIR, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
const FFMPEG_GZ_URL = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-linux-x64.gz';

function hasSystemFfmpeg() {
  try {
    execSync('ffmpeg -version', { stdio: 'ignore', timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

function bundledFfmpegUsable() {
  try {
    fs.accessSync(FFMPEG_BIN, fs.constants.X_OK);
    execSync('"' + FFMPEG_BIN + '" -version', { stdio: 'ignore', timeout: 10000 });
    return true;
  } catch {
    return false;
  }
}

// Backwards-compatible sync check: is any ffmpeg usable right now
// (system, or an already-downloaded bundled binary)? Does NOT download.
export function hasFfmpeg() {
  return hasSystemFfmpeg() || bundledFfmpegUsable();
}

// Follow redirects (GitHub Releases redirects to the asset host).
function fetchFollow(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('too many redirects'));
    https.get(url, { headers: { 'User-Agent': 'malith-md-bot' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        resolve(fetchFollow(res.headers.location, redirects + 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error('HTTP ' + res.statusCode));
        return;
      }
      resolve(res);
    }).on('error', reject);
  });
}

// Download the static ffmpeg binary (gzipped single file) into ./bin/.
// Writes to a .tmp file and renames only on success, so a failed download
// never leaves a broken binary behind. Throws on failure; callers treat
// failure as "no ffmpeg", never fatal. Returns gzipped bytes downloaded.
async function downloadFfmpeg() {
  fs.mkdirSync(BIN_DIR, { recursive: true });
  const tmp = FFMPEG_BIN + '.tmp';
  const res = await fetchFollow(FFMPEG_GZ_URL);
  let bytes = 0;
  await new Promise((resolve, reject) => {
    const gunzip = zlib.createGunzip();
    const out = fs.createWriteStream(tmp, { mode: 0o755 });
    res.on('data', (c) => { bytes += c.length; });
    res.pipe(gunzip).pipe(out);
    out.on('finish', resolve);
    out.on('error', reject);
    gunzip.on('error', reject);
    res.on('error', reject);
  });
  fs.chmodSync(tmp, 0o755);
  fs.renameSync(tmp, FFMPEG_BIN);
  return bytes;
}

let ffmpegResolved = undefined; // undefined = not tried yet; string path or null
let ffmpegDownloadPromise = null;
let ffmpegFailedAt = 0;
const FFMPEG_RETRY_MS = 10 * 60 * 1000; // don't hammer GitHub after a failure

// Resolve a usable ffmpeg: 'ffmpeg' (system), bundled path, or null.
// Downloads the bundled binary lazily (linux x64 only) when needed.
export async function resolveFfmpeg() {
  if (ffmpegResolved !== undefined) return ffmpegResolved;
  if (hasSystemFfmpeg()) { ffmpegResolved = 'ffmpeg'; return ffmpegResolved; }
  if (bundledFfmpegUsable()) { ffmpegResolved = FFMPEG_BIN; return ffmpegResolved; }
  if (process.platform !== 'linux' || process.arch !== 'x64') { ffmpegResolved = null; return null; }
  if (Date.now() - ffmpegFailedAt < FFMPEG_RETRY_MS) return null;
  if (!ffmpegDownloadPromise) {
    ffmpegDownloadPromise = downloadFfmpeg()
      .then((bytes) => {
        console.log('✅ ffmpeg downloaded (' + (Math.round(bytes / 1024 / 1024 * 10) / 10) + ' MB) at ' + FFMPEG_BIN);
        return bundledFfmpegUsable() ? FFMPEG_BIN : null;
      })
      .catch((e) => {
        console.log('⚠️ ffmpeg download failed (' + (e && e.message ? e.message : e) + ') — continuing without it.');
        ffmpegFailedAt = Date.now();
        return null;
      })
      .finally(() => { ffmpegDownloadPromise = null; });
  }
  const p = await ffmpegDownloadPromise;
  if (p) ffmpegResolved = p; // only cache success; failures retry after 10 min
  return p;
}

// Best-effort ensure for postinstall: never throws.
export async function ensureFfmpeg() {
  try {
    return await resolveFfmpeg();
  } catch {
    return null;
  }
}

// ---------- yt-dlp binary (lazy download, deduped) ----------
// Python zipapp (the plain `yt-dlp` release file) fetched from
// yt-dlp's GitHub releases/latest/download redirect and run with
// system python3 (shebang `#!/usr/bin/env python3`). It uses far less memory than the
// standalone PyInstaller build (yt-dlp_linux) — the standalone peaked
// at ~100 MB RSS during a download, which pushed the 256 MB host over
// the cap and got the bot Killed. A stale standalone binary left in
// ./bin/ from an earlier install is detected (ELF/MZ, not a zipapp
// shebang) and replaced on the next ensure call, so the host upgrades
// automatically at the next npm install / first use.
// If python3 ever disappears from the host, the zipapp cannot run —
// ensureYtDlp's prove-it-runs check then fails and the bot reports
// the download failure honestly with the YouTube link.
// The zipapp starts with a `#!` shebang; the standalone PyInstaller
// build starts with ELF (`\x7fELF`) / `MZ` instead.
function isZipapp() {
  try {
    const fd = fs.openSync(BIN_PATH, 'r');
    const buf = Buffer.alloc(2);
    fs.readSync(fd, buf, 0, 2, 0);
    fs.closeSync(fd);
    return buf[0] === 0x23 && buf[1] === 0x21; // '#!'
  } catch {
    return false;
  }
}

// Download the Python zipapp into ./bin/. Downloads to a .tmp file and
// renames only on success, then proves the binary actually runs
// (a bad/partial download, or a host without python3, must not leave a
// broken binary behind). Uses the releases/latest/download redirect
// directly — NOT yt-dlp-wrap's downloadFromGithub(), which first calls
// api.github.com and rejects with the raw response object (no message)
// when that call is not HTTP 200.
const YTDLP_ZIPAPP_ASSET = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
const YTDLP_ZIPAPP_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/' + YTDLP_ZIPAPP_ASSET;

async function downloadYtDlpZipapp() {
  fs.mkdirSync(BIN_DIR, { recursive: true });
  const tmp = BIN_PATH + '.tmp';
  const res = await fetchFollow(YTDLP_ZIPAPP_URL);
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(tmp, { mode: 0o755 });
    res.pipe(out);
    out.on('finish', resolve);
    out.on('error', reject);
    res.on('error', reject);
  });
  fs.chmodSync(tmp, 0o755);
  fs.renameSync(tmp, BIN_PATH);
  // Prove it runs (the shebang invokes system python3).
  execSync('"' + BIN_PATH + '" --version', { stdio: 'ignore', timeout: 15000 });
  return BIN_PATH;
}

let downloadPromise = null;
let ytDlpFailedAt = 0;
const YTDLP_RETRY_MS = 10 * 60 * 1000; // don't hammer GitHub after a failure
export async function ensureYtDlp() {
  try {
    if (fs.existsSync(BIN_PATH)) {
      fs.accessSync(BIN_PATH, fs.constants.X_OK);
      if (isZipapp()) return BIN_PATH;
      // Stale standalone binary from an earlier install — replace it.
      try { fs.unlinkSync(BIN_PATH); } catch {}
    }
  } catch {}
  if (Date.now() - ytDlpFailedAt < YTDLP_RETRY_MS) {
    throw new Error('yt-dlp download failed recently — retry later');
  }
  if (!downloadPromise) {
    downloadPromise = downloadYtDlpZipapp()
      .catch((e) => {
        downloadPromise = null;
        ytDlpFailedAt = Date.now();
        try { fs.unlinkSync(BIN_PATH + '.tmp'); } catch {}
        throw e;
      });
  }
  return downloadPromise;
}

async function runYtDlp(args) {
  const bin = await ensureYtDlp();
  const yt = new YTDlpWrap(bin);
  return yt.execPromise(args);
}

// ---------- search ----------
const YT_ID_RE = /(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;
export function extractVideoId(text) {
  const m = YT_ID_RE.exec(text || '');
  return m ? m[1] : null;
}

export function formatDuration(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}

function trimNum(x) { return (Math.round(x * 10) / 10).toString(); }
export function formatViews(n) {
  if (!n || n <= 0) return '0 views';
  if (n >= 1e9) return trimNum(n / 1e9) + 'B views';
  if (n >= 1e6) return trimNum(n / 1e6) + 'M views';
  if (n >= 1e3) return trimNum(n / 1e3) + 'K views';
  return n + ' views';
}

// Search YouTube by name, or fetch details for a pasted YouTube link.
// Returns { videoId, title, author, seconds, duration, views, ago, url } or null.
export async function searchYouTube(query) {
  const q = (query || '').trim();
  if (!q) return null;
  let v = null;
  const id = extractVideoId(q);
  if (id) {
    try { v = await yts({ videoId: id }); } catch { v = null; }
    if (v && !v.videoId) v = null;
  }
  if (!v) {
    const r = await yts(q);
    v = (r.videos || [])[0] || null;
  }
  if (!v || !v.videoId) return null;
  return {
    videoId: v.videoId,
    title: v.title || 'Unknown title',
    author: (v.author && v.author.name) || 'Unknown',
    seconds: v.seconds || 0,
    duration: v.timestamp || formatDuration(v.seconds || 0),
    views: v.views || 0,
    ago: v.ago || '',
    url: v.url || ('https://youtube.com/watch?v=' + v.videoId)
  };
}

// ---------- downloads ----------
function safeFileName(title, ext) {
  const base = (title || 'download').replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'download';
  return base + '.' + ext;
}

function findDownloaded(dir) {
  const files = fs.readdirSync(dir).filter((f) => {
    try { return fs.statSync(path.join(dir, f)).isFile(); } catch { return false; }
  });
  if (!files.length) return null;
  files.sort((a, b) => fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs);
  return path.join(dir, files[0]);
}

export function cleanupDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

// Download best audio. With ffmpeg -> MP3; without ffmpeg -> best audio
// as-is (usually m4a). Returns { filePath, dir, ext, size, mimetype, converted }.
export async function downloadAudio(videoId) {
  const url = 'https://www.youtube.com/watch?v=' + videoId;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'malith-md-yt-'));
  try {
    const ff = await resolveFfmpeg();
    const useFfmpeg = !!ff;
    const args = useFfmpeg
      ? ['-f', 'bestaudio', '--extract-audio', '--audio-format', 'mp3', '--audio-quality', '192K']
      : ['-f', 'bestaudio[ext=m4a]/bestaudio'];
    // No `--js-runtimes node`: the external Node JS runtime spiked to
    // 318 MB RSS on a video download and OOM-killed the bot on the
    // 256 MB host. yt-dlp's built-in Python JS interpreter handles
    // format extraction for the tested videos; if a video ever needs
    // an external runtime, the download fails honestly with the link.
    if (useFfmpeg && ff !== 'ffmpeg') args.push('--ffmpeg-location', path.dirname(ff));
    args.push('--no-cache-dir', '--concurrent-fragments', '1');
    args.push('--no-playlist', '--no-warnings', '--socket-timeout', '30', '--retries', '2',
      '-o', path.join(dir, 'audio.%(ext)s'), url);
    await runYtDlp(args);
    const file = findDownloaded(dir);
    if (!file) throw new Error('yt-dlp produced no file');
    const ext = path.extname(file).slice(1).toLowerCase();
    return {
      filePath: file,
      dir,
      ext,
      size: fs.statSync(file).size,
      mimetype: ext === 'mp3' ? 'audio/mpeg' : 'audio/mp4',
      converted: useFfmpeg
    };
  } catch (e) {
    cleanupDir(dir);
    throw e;
  }
}

// Download a video (<= 720p, no re-encode).
//  - With ffmpeg: best video + best audio merged to MP4.
//  - Without ffmpeg: progressive MP4 if the video has one, else the best
//    combined file available (e.g. webm — sent as a document, not a video
//    message, because WhatsApp video messages need MP4).
// Returns { filePath, dir, ext, size, mimetype, tooLarge } — tooLarge when
// the file is over MAX_VIDEO_BYTES (caller sends the link instead).
export async function downloadVideo(videoId) {
  const url = 'https://www.youtube.com/watch?v=' + videoId;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'malith-md-yt-'));
  try {
    const ff = await resolveFfmpeg();
    const useFfmpeg = !!ff;
    const selectors = useFfmpeg
      ? ['bestvideo[ext=mp4][height<=720]+bestaudio[ext=m4a]/bestvideo[height<=720]+bestaudio/best[ext=mp4][height<=720]/best[ext=mp4]/best']
      : ['best[ext=mp4][height<=720]/best[ext=mp4]/best', 'best[height<=720]/best'];
    let lastErr = null;
    for (const fmt of selectors) {
      try {
        const args = ['-f', fmt, '--no-playlist', '--no-warnings',
          '--socket-timeout', '30', '--retries', '2',
          '--no-cache-dir', '--concurrent-fragments', '1'];
        if (useFfmpeg) args.push('--merge-output-format', 'mp4');
        if (useFfmpeg && ff !== 'ffmpeg') args.push('--ffmpeg-location', path.dirname(ff));
        args.push('-o', path.join(dir, 'video.%(ext)s'), url);
        await runYtDlp(args);
        const file = findDownloaded(dir);
        if (file) {
          const size = fs.statSync(file).size;
          if (size > MAX_VIDEO_BYTES) {
            cleanupDir(dir);
            return { tooLarge: true, size };
          }
          const ext = path.extname(file).slice(1).toLowerCase();
          return {
            filePath: file,
            dir,
            ext,
            size,
            mimetype: ext === 'mp4' ? 'video/mp4' : 'video/webm',
            tooLarge: false
          };
        }
      } catch (e) {
        lastErr = e;
        // Clear any partial file before the next selector is tried.
        for (const f of fs.readdirSync(dir)) {
          try { fs.unlinkSync(path.join(dir, f)); } catch {}
        }
      }
    }
    if (!useFfmpeg && lastErr) {
      // No combined format exists for this video and there is no ffmpeg
      // to merge the separate video/audio streams — report it plainly
      // instead of a generic "YouTube blocked it" message.
      const err = new Error('No combined video format and no ffmpeg to merge streams');
      err.code = 'NO_FFMPEG_MERGE';
      throw err;
    }
    throw lastErr || new Error('yt-dlp produced no file');
  } catch (e) {
    cleanupDir(dir);
    throw e;
  }
}

// ---------- pending "1"/"2" choices (per chat, 15 min) ----------
const pendings = new Map(); // jid -> { kind, videoId, title, url, createdAt, expiresAt }
export function setPending(jid, pending) {
  pendings.set(jid, { ...pending, createdAt: Date.now(), expiresAt: Date.now() + PENDING_TTL_MS });
}
export function peekPending(jid) {
  const p = pendings.get(jid);
  if (!p) return null;
  if (Date.now() > p.expiresAt) { pendings.delete(jid); return null; }
  return p;
}
export function clearPending(jid) { pendings.delete(jid); }

// ---------- DILA-style panel ----------
export function downloadPanel(video, kind) {
  const isSong = kind === 'song';
  const title = isSong ? '𝗦𝗢𝗡𝗚 𝗗𝗢𝗪𝗡𝗟𝗢𝗔𝗗𝗘𝗥' : '𝗩𝗜𝗗𝗘𝗢 𝗗𝗢𝗪𝗡𝗟𝗢𝗔𝗗𝗘𝗥';
  const icon = isSong ? '🎧' : '🎬';
  const opt1 = isSong ? 'Audio (MP3)' : 'Video (MP4)';
  const opt2 = isSong ? 'Audio document' : 'Video document';
  const info = video.author + ' · ' + video.duration + ' · ' + formatViews(video.views) + (video.ago ? ' · ' + video.ago : '');
  return (
    icon + '⃝⃘̉̉̉━⋆─⋆──❂\n' +
    '*┃* `' + title + '`\n' +
    '*┗━━━━━━━━━━━━━❂*\n\n' +
    '*┏━ ⌬ 𝗗𝗘𝗧𝗔𝗜𝗟𝗦 ━━━━*\n' +
    '*┃  Title  ›  ' + video.title + '\n' +
    '*┃  Info  ›  ' + info + '\n' +
    '*┗━━━━━━━━━━━━━❥❥❥*\n\n' +
    '*┏━「 𝚁𝚎𝙿𝙻𝚈 𝙽𝚄𝙼𝙱𝚎𝚁  ⤵️ 」*\n' +
    '*┃* 1️⃣ `' + opt1 + '`\n' +
    '*┃* 2️⃣ `' + opt2 + '`\n' +
    '*┗━━━━━━━━━━❥❥❥*\n\n' +
    '_⏳ Reply within 15 min_\n\n' +
    '*<\\> ' + PAIR_LINK + '*\n' +
    '*© 𝙼𝚊𝚕𝚒𝚝𝚑-𝙼𝙳*'
  );
}

// ---------- handle a "1"/"2" reply to a pending song/video panel ----------
// Downloads, sends, then deletes the temp file. Any failure is reported
// honestly with the YouTube link instead of a fake file.
export async function handleDownloadChoice(sock, jid, msg, pending, choice) {
  clearPending(jid);
  const isSong = pending.kind === 'song';
  const label = choice === '1'
    ? (isSong ? 'Audio' : 'Video')
    : (isSong ? 'Audio document' : 'Video document');
  try {
    await sock.sendMessage(jid,
      { text: '⏳ *' + label + '* download karanawa...\n`' + pending.title + '`' },
      { quoted: msg });
    if (isSong) {
      const dl = await downloadAudio(pending.videoId);
      const buf = fs.readFileSync(dl.filePath);
      const fileName = safeFileName(pending.title, dl.ext);
      try {
        if (choice === '1') {
          await sock.sendMessage(jid, { audio: buf, mimetype: dl.mimetype, fileName }, { quoted: msg });
        } else {
          await sock.sendMessage(jid, { document: buf, fileName, mimetype: dl.mimetype, caption: '🎧 ' + pending.title }, { quoted: msg });
        }
        if (!dl.converted) {
          await sock.sendMessage(jid,
            { text: 'ℹ️ Host eke ffmpeg naha — MP3 walata convert karanna ba, m4a audio eka ewwe. Phone eke play wenawa.' },
            { quoted: msg });
        }
      } finally {
        cleanupDir(dl.dir);
      }
    } else {
      const dl = await downloadVideo(pending.videoId);
      if (dl.tooLarge) {
        await sock.sendMessage(jid,
          { text: '❌ Video eka loku wadi (' + Math.round(dl.size / 1024 / 1024) + ' MB) — WhatsApp eken yavanna ba.\n🔗 ' + pending.url },
          { quoted: msg });
        return;
      }
      const buf = fs.readFileSync(dl.filePath);
      const fileName = safeFileName(pending.title, dl.ext);
      try {
        if (choice === '1' && dl.ext === 'mp4') {
          await sock.sendMessage(jid, { video: buf, mimetype: 'video/mp4', fileName, caption: '🎬 ' + pending.title }, { quoted: msg });
        } else {
          // Choice 2, or a non-MP4 file (e.g. webm — WhatsApp video
          // messages need MP4, so it goes as a document instead).
          await sock.sendMessage(jid, { document: buf, fileName, mimetype: dl.mimetype, caption: '🎬 ' + pending.title }, { quoted: msg });
          if (dl.ext !== 'mp4') {
            await sock.sendMessage(jid,
              { text: 'ℹ️ MP4 format eka naha — ' + dl.ext + ' video eka document ekak widiyata ewwe.' },
              { quoted: msg });
          }
        }
      } finally {
        cleanupDir(dl.dir);
      }
    }
  } catch (e) {
    console.error('Download choice failed:', e.message);
    const msg = e && e.code === 'NO_FFMPEG_MERGE'
      ? '❌ Video eka download karanna ba — host eke ffmpeg naha, video + audio merge karanna ba.\n🔗 Link eka: ' + pending.url
      : '❌ Download karanna ba — YouTube eken block wela / error ekak awa.\n🔗 Link eka: ' + pending.url;
    try {
      await sock.sendMessage(jid,
        { text: msg },
        { quoted: msg });
    } catch {}
  }
}

export default {
  searchYouTube, extractVideoId, formatDuration, formatViews,
  hasFfmpeg, resolveFfmpeg, ensureFfmpeg, ensureYtDlp, downloadAudio, downloadVideo, cleanupDir,
  setPending, peekPending, clearPending, downloadPanel, handleDownloadChoice,
  MAX_DURATION_SEC, MAX_VIDEO_BYTES, PENDING_TTL_MS
};
