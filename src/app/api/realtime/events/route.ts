import { NextRequest, NextResponse } from "next/server";
import { insertLivechatEvent, queryLivechatEvents } from "@/lib/neon-livechat-db";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey",
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const channel = searchParams.get("channel") || "teals-live-crm-stream";
    const afterParam = searchParams.get("after");
    const afterId = afterParam !== null && afterParam !== "" ? Number(afterParam) : null;
    const data = await queryLivechatEvents(afterId, channel);
    return NextResponse.json(data, { headers: CORS_HEADERS });
  } catch (err: any) {
    return NextResponse.json({ events: [], lastId: 0, error: err?.message }, { status: 500, headers: CORS_HEADERS });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const channel = body?.channel || "teals-live-crm-stream";
    const event = body?.event || "message";
    const payload = body?.payload ?? {};
    const id = await insertLivechatEvent(channel, event, payload);
    return NextResponse.json({ ok: true, id }, { headers: CORS_HEADERS });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || "Failed" }, { status: 500, headers: CORS_HEADERS });
  }
}
