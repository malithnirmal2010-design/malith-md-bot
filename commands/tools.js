// TOOLS commands (1) — prefix #
// Only #vv (view-once recovery). The automatic resend happens in
// lib/antiguard.js when a view-once message arrives; #vv is the
// manual fallback: reply to a view-once message with #vv.
import { resendQuotedViewOnce } from '../lib/antiguard.js';

export default {
  // #vv — reply to a view-once photo/video to see it again as a
  // normal message. (If the bot was online when it arrived, it
  // already resent it automatically.)
  async vv(ctx) {
    await resendQuotedViewOnce(ctx);
  }
};
