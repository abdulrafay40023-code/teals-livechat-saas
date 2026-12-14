import { NextRequest, NextResponse } from 'next/server';
import { granularStore, StoreVisitorSession, StoreMessage, isStaffOrAdmin, isStaffOrAdminAsync } from '@/lib/store';
import { lookupGeoAsync } from '@/lib/geo';
import { parseUserAgent } from '@/lib/device';
import { broadcastRealtimeEvent } from '@/lib/realtime-server';
import { dispatchWebPushForRealtimeEvent } from '@/lib/web-push';
import { detectWebsiteSlugFromUrl } from '@/lib/websites-config';

const serverArrivalBroadcastMap = new Map<string, number>();

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    },
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      sessionId,
      visitorToken,
      propertySlug = 'teals-crm',
      currentPage = '/',
      referrer = 'Direct',
      isNewPageView = false,
      isFirstVisit = false,
      visitorName,
      visitorEmail,
      visitorPhone
    } = body;

    // Allow all visitors and testing sessions to be tracked

    const refererHeader = req.headers.get('referer');
    let effectiveSlug = (propertySlug && propertySlug !== 'teals-crm' && propertySlug !== 'salesflow-ai-main')
      ? propertySlug
      : detectWebsiteSlugFromUrl(body.fullUrl || currentPage || refererHeader);

    // Strictly ignore Teals CRM internal browsing and non-client properties:
    // Only real client websites (amz-solutions-hub, amz-innovators, authors-breeze, pro-book-publishing, amz-writers-hub) or client demo pages are tracked.
    const isCrmDashboardRoute = (urlOrPath?: string | null): boolean => {
      if (!urlOrPath) return false;
      try {
        let pathname = urlOrPath;
        if (pathname.startsWith('http://') || pathname.startsWith('https://')) {
          pathname = new URL(pathname).pathname;
        }
        pathname = pathname.toLowerCase();
        return (
          pathname.startsWith('/dashboard') ||
          pathname.startsWith('/admin') ||
          pathname.startsWith('/livechat') ||
          pathname.startsWith('/login') ||
          pathname.startsWith('/agent') ||
          pathname.startsWith('/settings') ||
          pathname.startsWith('/analytics')
        );
      } catch {
        return false;
      }
    };

    if (isCrmDashboardRoute(currentPage) || propertySlug === 'salesflow-ai-main') {
      return NextResponse.json({
        success: true,
        tracked: false,
        message: 'Teals CRM internal traffic is not tracked'
      });
    }

    if (!effectiveSlug || effectiveSlug === 'teals-crm' || effectiveSlug === 'salesflow-ai-main') {
      effectiveSlug = 'amz-solutions-hub';
    }

    const sid = sessionId || ('tab_' + Math.random().toString(36).substring(2, 10));
    const token = visitorToken || sid;

    // 1. Resolve real client IP with full CDN / Proxy header priority
    let ip =
      req.headers.get('cf-connecting-ip') ||
      req.headers.get('x-real-ip') ||
      req.headers.get('x-client-ip') ||
      req.headers.get('x-forwarded-for') ||
      req.headers.get('fastly-client-ip') ||
      req.headers.get('true-client-ip') ||
      '';

    if (ip.includes(',')) {
      ip = ip.split(',')[0].trim();
    }
    ip = ip.trim();

    if (!ip || ip === '::1' || ip === '127.0.0.1') {
      const rawXForwarded = req.headers.get('x-forwarded-for') || '';
      ip = rawXForwarded.includes(',') ? rawXForwarded.split(',')[0].trim() : rawXForwarded.trim();
      if (ip === '::1' || ip === '127.0.0.1') ip = '';
    }

    // 2. Extract edge geolocation hints provided directly by Vercel Edge / Cloudflare
    const edgeCountryCode = req.headers.get('x-vercel-ip-country') || req.headers.get('cf-ipcountry') || undefined;
    const rawEdgeCity = req.headers.get('x-vercel-ip-city');
    const edgeCity = rawEdgeCity ? decodeURIComponent(rawEdgeCity) : undefined;
    const edgeRegion = req.headers.get('x-vercel-ip-country-region') || undefined;

    // 3. Multi-tier Geo IP lookup
    const geo = await lookupGeoAsync(ip, {
      countryCode: edgeCountryCode,
      city: edgeCity,
      region: edgeRegion
    });

    const userAgent = req.headers.get('user-agent') || '';
    const dev = parseUserAgent(userAgent);
    const nowIso = new Date().toISOString();

    // Preserve session created_at for this tab so page navigation and tab reactivation never reset duration.
    // When a user closes the site and opens a new tab, sid is brand new so a fresh visit starts from nowIso.
    const existingSession = await granularStore.getSession(sid);
    const createdAt = existingSession?.created_at || body.sessionStartTime || nowIso;

    const session: StoreVisitorSession = {
      id: sid,
      visitor_token: token,
      property_slug: effectiveSlug,
      ip_address: ip,
      country: geo.country,
      country_code: geo.countryCode,
      city: geo.city,
      flag: geo.flag,
      referrer: referrer || refererHeader || 'Direct',
      current_page: currentPage,
      page_title: body.pageTitle || existingSession?.page_title || '',
      browser: dev.browser,
      os: dev.os,
      device: dev.device,
      is_online: true,
      last_active_at: nowIso,
      created_at: createdAt
    };

    if (isNewPageView) {
      granularStore.incrementPageView();
    }

    // Save session in memory (cloud upload is backgrounded)
    await granularStore.saveSession(session);

    // Server-Side Strict Arrival Broadcast Throttling & Idempotency:
    // Only broadcast visitor_arrival for genuine new page arrivals, NEVER on widget opens, form submits, or pings
    const ipKey = (ip && ip !== '::1' && ip !== '127.0.0.1' && ip !== 'localhost') ? ip : (sid || token);
    const broadcastKey = `${effectiveSlug}___${ipKey}`;
    const lastBroadcastTime = serverArrivalBroadcastMap.get(broadcastKey) || 0;
    const nowMs = Date.now();

    if ((nowMs - lastBroadcastTime > 45000) && (isFirstVisit || isNewPageView || !existingSession)) {
      serverArrivalBroadcastMap.set(broadcastKey, nowMs);
      const arrivalPayload = {
        session,
        propertySlug: effectiveSlug,
        isNew: true,
        visitorToken: token,
        sessionId: sid,
        currentPage
      };
      await Promise.allSettled([
        broadcastRealtimeEvent('visitor_arrival', arrivalPayload),
        dispatchWebPushForRealtimeEvent('visitor_arrival', arrivalPayload),
      ]);
    }

    let conv = await granularStore.getConversation(token);
    if (conv) {
      let changed = false;
      if (visitorName && conv.visitor_name !== visitorName) {
        conv.visitor_name = visitorName;
        changed = true;
      }
      if (visitorEmail && conv.visitor_email !== visitorEmail) {
        conv.visitor_email = visitorEmail;
        changed = true;
      }
      if (visitorPhone && conv.visitor_phone !== visitorPhone) {
        conv.visitor_phone = visitorPhone;
        changed = true;
      }
      if ((!conv.property_slug || conv.property_slug === 'teals-crm') && effectiveSlug && effectiveSlug !== 'teals-crm') {
        conv.property_slug = effectiveSlug;
        changed = true;
      }
      if (ip && conv.visitor_ip !== ip) {
        conv.visitor_ip = ip;
        changed = true;
      }
      if (changed) {
        conv.updated_at = nowIso;
        await granularStore.saveConversation(conv).catch(() => {});
      }
    }

    return new NextResponse(JSON.stringify({
      success: true,
      session,
      conversation: conv
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      }
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
