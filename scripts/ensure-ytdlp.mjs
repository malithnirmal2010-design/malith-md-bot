// Postinstall helper: download the yt-dlp and ffmpeg helper binaries into ./bin/.
// Best-effort only — this script NEVER fails the install. If a download
// fails (no network, blocked host), the bot downloads the binary lazily
// on the first .song/.video use instead (see lib/youtube.js).
// Binaries live under ./bin/ (gitignored) and are never committed.
import { ensureYtDlp, ensureFfmpeg } from '../lib/youtube.js';

try {
  const bin = await ensureYtDlp();
  console.log('✅ yt-dlp ready at ' + bin);
} catch (e) {
  console.log('⚠️ yt-dlp download skipped (' + (e && e.message ? e.message : e) + ') — it will download on first use.');
}

try {
  const ff = await ensureFfmpeg();
  if (ff) console.log('✅ ffmpeg ready at ' + ff);
  else console.log('⚠️ ffmpeg not available — .song sends m4a and some .video downloads will fail honestly.');
} catch (e) {
  console.log('⚠️ ffmpeg download skipped (' + (e && e.message ? e.message : e) + ') — it will download on first use.');
}
