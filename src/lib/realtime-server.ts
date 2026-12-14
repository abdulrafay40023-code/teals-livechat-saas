import { insertLivechatEvent } from "./neon-livechat-db";

export const REALTIME_CHANNEL = "teals-live-crm-stream";

export async function broadcastRealtimeEvent(event: string, payload: unknown): Promise<void> {
  try {
    await insertLivechatEvent(REALTIME_CHANNEL, event, payload ?? {});
  } catch (err) {
    console.error("Neon realtime broadcast error:", err);
  }
}
