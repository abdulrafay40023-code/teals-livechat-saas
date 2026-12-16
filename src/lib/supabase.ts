// Browser-safe Neon Postgres Realtime Client (Zero Supabase)
const REALTIME_API_URL =
  typeof window !== "undefined"
    ? (() => {
        const host = window.location.hostname || "";
        // If embedded as <script src> / iframe / standalone on chatbot host, call same-origin;
        // if called from another host with explicit env, fallback cleanly.
        if (host.includes("teals-livechat-saas") || host === "localhost" || host === "127.0.0.1") {
          return "/api/realtime/events";
        }
        return (
          process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") ||
          "https://teals-livechat-saas-seven.vercel.app"
        ) + "/api/realtime/events";
      })()
    : (process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") ||
        "https://teals-livechat-saas-seven.vercel.app") + "/api/realtime/events";

type BroadcastCb = (payload: any) => void;

class NeonBroadcastChannel {
  name: string;
  private listeners = new Map<string, Set<BroadcastCb>>();
  private selfReceive: boolean;
  private active = false;

  constructor(name: string, opts?: { config?: { broadcast?: { self?: boolean } } }) {
    this.name = name;
    this.selfReceive = Boolean(opts?.config?.broadcast?.self);
  }

  on(_kind: string, filter: { event?: string }, cb: BroadcastCb) {
    const ev = filter?.event || "*";
    if (!this.listeners.has(ev)) this.listeners.set(ev, new Set());
    this.listeners.get(ev)!.add(cb);
    return this;
  }

  subscribe(statusCb?: (status: string) => void) {
    this.active = true;
    NeonEventBus.register(this);
    if (typeof statusCb === "function") {
      setTimeout(() => statusCb("SUBSCRIBED"), 10);
    }
    return this;
  }

  async send(msg: { type: string; event: string; payload?: any }) {
    if (this.selfReceive) {
      this.dispatch(msg.event, { event: msg.event, payload: msg.payload ?? {} });
    }
    NeonEventBus.emitLocal(this.name, msg.event, msg.payload ?? {});
    try {
      await fetch(REALTIME_API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel: this.name,
          event: msg.event,
          payload: msg.payload ?? {},
        }),
      });
      return "ok";
    } catch {
      return "error";
    }
  }

  dispatch(event: string, envelope: any) {
    if (!this.active) return;
    const exact = this.listeners.get(event);
    if (exact) {
      exact.forEach((cb) => {
        try {
          cb(envelope);
        } catch {}
      });
    }
    const wildcard = this.listeners.get("*");
    if (wildcard) {
      wildcard.forEach((cb) => {
        try {
          cb(envelope);
        } catch {}
      });
    }
  }

  unsubscribe() {
    this.active = false;
    NeonEventBus.unregister(this);
    return Promise.resolve("ok");
  }
}

class NeonEventBus {
  private static channels = new Set<NeonBroadcastChannel>();
  private static bc: BroadcastChannel | null = null;
  private static timer: ReturnType<typeof setTimeout> | null = null;
  private static lastId: number | null = null;
  private static inFlight = false;
  private static seenIds = new Set<number>();
  private static senderId = `lc_${Math.random().toString(36).slice(2, 10)}`;

  static register(ch: NeonBroadcastChannel) {
    this.channels.add(ch);
    this.ensureStarted();
  }

  static unregister(ch: NeonBroadcastChannel) {
    this.channels.delete(ch);
    if (this.channels.size === 0 && this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  static emitLocal(channel: string, event: string, payload: any) {
    if (this.bc) {
      try {
        this.bc.postMessage({ channel, event, payload, senderId: this.senderId });
      } catch {}
    }
  }

  private static ensureStarted() {
    if (typeof window === "undefined") return;
    if (!this.bc && typeof BroadcastChannel !== "undefined") {
      try {
        this.bc = new BroadcastChannel("teals-livechat-neon-rt");
        this.bc.onmessage = (ev) => {
          const d = ev.data;
          if (!d || d.senderId === this.senderId) return;
          for (const ch of Array.from(this.channels)) {
            if (ch.name === d.channel) {
              ch.dispatch(d.event, { event: d.event, payload: d.payload });
            }
          }
        };
      } catch {}
    }
    if (!this.timer) {
      this.scheduleNext(50);
    }
  }

  private static scheduleNext(delayMs: number) {
    if (this.timer) clearTimeout(this.timer);
    if (this.channels.size === 0) return;
    this.timer = setTimeout(() => {
      this.pollOnce();
    }, delayMs);
  }

  private static async pollOnce() {
    if (this.channels.size === 0) return;
    const isVisible = typeof document === "undefined" || document.visibilityState === "visible";
    if (!isVisible) {
      // Pause polling when tab is hidden and resume immediately when visible again
      if (typeof document !== "undefined") {
        const onVis = () => {
          if (document.visibilityState === "visible") {
            document.removeEventListener("visibilitychange", onVis);
            if (this.channels.size > 0) this.scheduleNext(100);
          }
        };
        document.addEventListener("visibilitychange", onVis);
      }
      return;
    }

    let nextDelay = 6000;

    if (this.inFlight) {
      this.scheduleNext(nextDelay);
      return;
    }

    this.inFlight = true;
    try {
      const channelNames = Array.from(new Set(Array.from(this.channels).map((c) => c.name)));
      const primaryChannel = channelNames[0] || "teals-live-crm-stream";
      const qs = new URLSearchParams({ channel: primaryChannel });
      if (this.lastId !== null) qs.set("after", String(this.lastId));

      const res = await fetch(`${REALTIME_API_URL}?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        if (typeof json.lastId === "number") {
          this.lastId = Math.max(this.lastId ?? 0, json.lastId);
        }
        if (Array.isArray(json.events)) {
          for (const ev of json.events) {
            if (typeof ev.id === "number") {
              if (this.seenIds.has(ev.id)) continue;
              this.seenIds.add(ev.id);
              if (this.seenIds.size > 500) {
                const first = this.seenIds.values().next().value;
                if (first !== undefined) this.seenIds.delete(first);
              }
            }
            for (const ch of Array.from(this.channels)) {
              if (ch.name === ev.channel) {
                ch.dispatch(ev.event, { event: ev.event, payload: ev.payload });
              }
            }
          }
        }
      } else if (res.status >= 500 || res.status === 429) {
        nextDelay = 30000;
      }
    } catch {
      nextDelay = 20000;
    }
    this.inFlight = false;
    this.scheduleNext(nextDelay);
  }
}

const CRM_AUTH_BASE = "https://salesflow-ai-main-seven.vercel.app";

export const supabase = {
  channel(name: string, opts?: any) {
    return new NeonBroadcastChannel(name, opts);
  },
  removeChannel(ch: any) {
    if (ch && typeof ch.unsubscribe === "function") ch.unsubscribe();
    return Promise.resolve("ok");
  },
  auth: {
    async getSession() {
      if (typeof window === "undefined") return { data: { session: null }, error: null };
      try {
        const params = new URLSearchParams(window.location.search);
        const urlToken = params.get("auth_token");
        if (urlToken) {
          const res = await fetch(`${CRM_AUTH_BASE}/api/auth/session?token=${encodeURIComponent(urlToken)}`, {
            cache: "no-store",
          });
          if (res.ok) {
            const json = await res.json();
            if (json?.session?.user?.email) {
              const u = json.session.user;
              const agentObj = {
                id: u.id || `agent_${u.email.toLowerCase().replace(/[^a-z0-9]/g, "_")}`,
                email: u.email.toLowerCase(),
                full_name: u.user_metadata?.full_name || u.email.split("@")[0],
                role: "agent",
                status: "approved",
              };
              window.localStorage.setItem("teals_agent_session", JSON.stringify(agentObj));
              params.delete("auth_token");
              const qs = params.toString();
              window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash);
              return { data: { session: json.session }, error: null };
            }
          }
        }
        const raw = window.localStorage.getItem("teals_agent_session");
        if (raw) {
          const u = JSON.parse(raw);
          if (u?.email) {
            return { data: { session: { user: { id: u.id, email: u.email, user_metadata: u } } }, error: null };
          }
        }
      } catch {}
      return { data: { session: null }, error: null };
    },
    async getUser() {
      const { data } = await this.getSession();
      return { data: { user: data?.session?.user || null }, error: null };
    },
    async signInWithOAuth({ options }: { provider?: string; options?: { redirectTo?: string } }) {
      try {
        const res = await fetch(`${CRM_AUTH_BASE}/api/auth/google-status`, { cache: "no-store" });
        const status = await res.json();
        if (!status?.configured) {
          return {
            data: null,
            error: new Error("Google OAuth credentials are not configured yet. Please sign in via Teals CRM or Company Email."),
          };
        }
        const redirectTo = options?.redirectTo || `${window.location.origin}/auth/callback`;
        const url = `${CRM_AUTH_BASE}/api/auth/google?redirectTo=${encodeURIComponent(redirectTo)}`;
        if (typeof window !== "undefined") window.location.href = url;
        return { data: { url }, error: null };
      } catch (err: any) {
        return { data: null, error: err instanceof Error ? err : new Error("OAuth error") };
      }
    },
    async signOut() {
      if (typeof window !== "undefined") {
        try {
          window.localStorage.removeItem("teals_agent_session");
        } catch {}
      }
      return { error: null };
    },
  },
};

export const supabaseAdmin = supabase;
