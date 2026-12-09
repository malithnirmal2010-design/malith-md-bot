// Postinstall helper: download the yt-dlp helper binary into ./bin/.
// Best-effort only — this script NEVER fails the install. If the
// download fails (no network, blocked host), the bot downloads the
// binary lazily on the first .song/.video use instead (see
// lib/youtube.js). The binary lives under ./bin/ (gitignored) and is
// never committed.
// Note: ffmpeg is NOT downloaded here. The host has system ffmpeg
// (resolved from PATH); only if a host had none would lib/youtube.js
// lazily fetch a static build into ./bin/ffmpeg on first use.
import { ensureYtDlp } from '../lib/youtube.js';

try {
  const bin = await ensureYtDlp();
  console.log('✅ yt-dlp ready at ' + bin);
} catch (e) {
  console.log('⚠️ yt-dlp download skipped (' + (e && e.message ? e.message : e) + ') — it will download on first use.');
}
