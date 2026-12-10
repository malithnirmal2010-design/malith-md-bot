// TOOLS commands (1) — prefix #
// Only #vv (view-once recovery). There is NO automatic resend: reply
// to a view-once message with #vv and the media goes to the owner's
// private ("You") chat, never to the chat where #vv was typed.
import { resendQuotedViewOnce } from '../lib/antiguard.js';

export default {
  // #vv — reply to a view-once photo/video from someone else and the
  // media is sent to the owner's private chat. Own sent view-once
  // are refused.
  async vv(ctx) {
    await resendQuotedViewOnce(ctx);
  }
};
