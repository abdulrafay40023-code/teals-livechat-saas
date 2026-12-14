import { Pool } from "pg";

const DEFAULT_NEON_POOLED =
  "postgresql://neondb_owner:npg_R5SrzWvDI4Gw@ep-damp-river-aqixv8ul-pooler.c-8.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require";

const g = globalThis as unknown as {
  __tealsLcPool?: Pool;
  __tealsLcSchemaPromise?: Promise<void>;
  __tealsLcLastPrune?: number;
};

export function getLivechatPool(): Pool {
  if (!g.__tealsLcPool) {
    const connStr =
      process.env.DATABASE_URL_POOLED ||
      process.env.DATABASE_URL ||
      DEFAULT_NEON_POOLED;
    g.__tealsLcPool = new Pool({
      connectionString: connStr,
      max: 12,
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 10000,
      ssl: { rejectUnauthorized: false },
    });
  }
  return g.__tealsLcPool;
}

export async function ensureLivechatSchema(): Promise<void> {
  if (!g.__tealsLcSchemaPromise) {
    g.__tealsLcSchemaPromise = (async () => {
      const pool = getLivechatPool();
      await pool.query(`
        CREATE TABLE IF NOT EXISTS public.livechat_storage (
          bucket TEXT NOT NULL,
          path TEXT NOT NULL,
          content_type TEXT DEFAULT 'application/json',
          data BYTEA NOT NULL,
          updated_at TIMESTAMPTZ DEFAULT now() NOT NULL,
          PRIMARY KEY (bucket, path)
        );
        CREATE INDEX IF NOT EXISTS idx_livechat_storage_bucket_prefix
          ON public.livechat_storage (bucket, path text_pattern_ops);

        CREATE TABLE IF NOT EXISTS public.livechat_events (
          id BIGSERIAL PRIMARY KEY,
          channel TEXT NOT NULL,
          event TEXT NOT NULL,
          payload JSONB DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ DEFAULT now() NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_livechat_events_channel_id
          ON public.livechat_events (channel, id DESC);
        CREATE INDEX IF NOT EXISTS idx_livechat_events_created_at
          ON public.livechat_events (created_at);

        CREATE TABLE IF NOT EXISTS public.livechat_properties (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          slug TEXT UNIQUE NOT NULL,
          name TEXT NOT NULL,
          widget_color TEXT,
          greeting_message TEXT,
          config JSONB DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ DEFAULT now() NOT NULL
        );
      `);
    })();
  }
  return g.__tealsLcSchemaPromise;
}

export async function storageUpload(
  bucket: string,
  filePath: string,
  body: any,
  opts?: { contentType?: string; upsert?: boolean; cacheControl?: string }
): Promise<{ data: { path: string } | null; error: any }> {
  try {
    await ensureLivechatSchema();
    const pool = getLivechatPool();
    const cleanPath = filePath.replace(/^\/+/, "");
    let buf: Buffer;
    if (typeof body === "string") {
      buf = Buffer.from(body, "utf8");
    } else if (Buffer.isBuffer(body)) {
      buf = body;
    } else if (body instanceof Uint8Array) {
      buf = Buffer.from(body);
    } else if (typeof ArrayBuffer !== "undefined" && body instanceof ArrayBuffer) {
      buf = Buffer.from(new Uint8Array(body));
    } else if (typeof Blob !== "undefined" && body instanceof Blob) {
      buf = Buffer.from(new Uint8Array(await body.arrayBuffer()));
    } else {
      buf = Buffer.from(JSON.stringify(body ?? ""), "utf8");
    }
    const contentType = opts?.contentType || "application/json";
    await pool.query(
      `INSERT INTO public.livechat_storage (bucket, path, content_type, data, updated_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (bucket, path) DO UPDATE
       SET content_type = EXCLUDED.content_type,
           data = EXCLUDED.data,
           updated_at = now()`,
      [bucket, cleanPath, contentType, buf]
    );
    return { data: { path: cleanPath }, error: null };
  } catch (err: any) {
    return { data: null, error: { message: err?.message || "Storage upload failed" } };
  }
}

export async function storageDownload(
  bucket: string,
  filePath: string
): Promise<{ data: { text: () => Promise<string>; arrayBuffer: () => Promise<ArrayBuffer> } | null; error: any }> {
  try {
    await ensureLivechatSchema();
    const pool = getLivechatPool();
    const cleanPath = filePath.replace(/^\/+/, "");
    const res = await pool.query(
      `SELECT data FROM public.livechat_storage WHERE bucket = $1 AND path = $2 LIMIT 1`,
      [bucket, cleanPath]
    );
    if (!res.rows.length) {
      return { data: null, error: { message: "Object not found" } };
    }
    const buf: Buffer = res.rows[0].data;
    return {
      data: {
        text: async () => buf.toString("utf8"),
        arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
      },
      error: null,
    };
  } catch (err: any) {
    return { data: null, error: { message: err?.message || "Storage download failed" } };
  }
}

export async function storageList(
  bucket: string,
  prefix = "",
  opts?: { limit?: number }
): Promise<{ data: Array<{ name: string; updated_at: string; created_at: string; id: string }>; error: any }> {
  try {
    await ensureLivechatSchema();
    const pool = getLivechatPool();
    const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
    const likePrefix = cleanPrefix ? `${cleanPrefix}/%` : "%";
    const limit = Math.max(1, Math.min(5000, opts?.limit || 1000));

    const res = await pool.query(
      `SELECT path, updated_at
       FROM public.livechat_storage
       WHERE bucket = $1 AND path LIKE $2
       ORDER BY updated_at DESC
       LIMIT $3`,
      [bucket, likePrefix, limit]
    );

    const items: Array<{ name: string; updated_at: string; created_at: string; id: string }> = [];
    const seen = new Set<string>();
    for (const row of res.rows) {
      const rel = cleanPrefix ? row.path.slice(cleanPrefix.length + 1) : row.path;
      const topSegment = rel.split("/")[0];
      if (!topSegment || seen.has(topSegment)) continue;
      seen.add(topSegment);
      const iso = row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString();
      items.push({
        name: topSegment,
        id: row.path,
        updated_at: iso,
        created_at: iso,
      });
    }
    return { data: items, error: null };
  } catch (err: any) {
    return { data: [], error: { message: err?.message || "Storage list failed" } };
  }
}

/** Batch load all JSON objects under a prefix in 1 single SQL query (zero N+1 latency) */
export async function storageListWithData(
  bucket: string,
  prefix = ""
): Promise<Array<{ name: string; path: string; text: string; updated_at: string }>> {
  try {
    await ensureLivechatSchema();
    const pool = getLivechatPool();
    const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
    const likePrefix = cleanPrefix ? `${cleanPrefix}/%` : "%";
    const res = await pool.query(
      `SELECT path, data, updated_at
       FROM public.livechat_storage
       WHERE bucket = $1 AND path LIKE $2
       ORDER BY updated_at DESC`,
      [bucket, likePrefix]
    );
    return res.rows.map((r: any) => {
      const rel = cleanPrefix ? r.path.slice(cleanPrefix.length + 1) : r.path;
      return {
        name: rel,
        path: r.path,
        text: Buffer.isBuffer(r.data) ? r.data.toString("utf8") : String(r.data || ""),
        updated_at: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
      };
    });
  } catch (err) {
    console.error("storageListWithData error:", err);
    return [];
  }
}

export async function storageRemove(bucket: string, paths: string[]): Promise<{ data: any; error: any }> {
  try {
    if (!paths || paths.length === 0) return { data: [], error: null };
    await ensureLivechatSchema();
    const pool = getLivechatPool();
    const cleaned = paths.map((p) => p.replace(/^\/+/, ""));
    await pool.query(
      `DELETE FROM public.livechat_storage WHERE bucket = $1 AND path = ANY($2)`,
      [bucket, cleaned]
    );
    return { data: cleaned, error: null };
  } catch (err: any) {
    return { data: null, error: { message: err?.message || "Storage remove failed" } };
  }
}

export async function insertLivechatEvent(channel: string, event: string, payload: any): Promise<number | null> {
  try {
    await ensureLivechatSchema();
    const pool = getLivechatPool();
    const res = await pool.query(
      `INSERT INTO public.livechat_events (channel, event, payload)
       VALUES ($1, $2, $3::jsonb)
       RETURNING id`,
      [channel || "teals-live-crm-stream", event, JSON.stringify(payload ?? {})]
    );
    const now = Date.now();
    if (!g.__tealsLcLastPrune || now - g.__tealsLcLastPrune > 60000) {
      g.__tealsLcLastPrune = now;
      pool
        .query(`DELETE FROM public.livechat_events WHERE created_at < now() - interval '20 minutes'`)
        .catch(() => {});
    }
    return res.rows[0]?.id ? Number(res.rows[0].id) : null;
  } catch (err) {
    console.error("insertLivechatEvent error:", err);
    return null;
  }
}

export async function queryLivechatEvents(afterId?: number | null, channel = "teals-live-crm-stream") {
  await ensureLivechatSchema();
  const pool = getLivechatPool();

  if (afterId === undefined || afterId === null || Number.isNaN(Number(afterId))) {
    const latest = await pool.query(
      `SELECT COALESCE(MAX(id), 0)::bigint AS last_id FROM public.livechat_events WHERE channel = $1`,
      [channel]
    );
    return { events: [], lastId: Number(latest.rows[0]?.last_id || 0) };
  }

  const res = await pool.query(
    `SELECT id::bigint AS id, channel, event, payload, created_at
     FROM public.livechat_events
     WHERE channel = $1 AND id > $2
     ORDER BY id ASC
     LIMIT 200`,
    [channel, Number(afterId)]
  );
  const events = res.rows.map((r: any) => ({
    id: Number(r.id),
    channel: r.channel,
    event: r.event,
    payload: r.payload,
    created_at: r.created_at,
  }));
  const lastId = events.length > 0 ? events[events.length - 1].id : Number(afterId);
  return { events, lastId };
}

export async function getPropertyBySlug(slug: string) {
  try {
    await ensureLivechatSchema();
    const pool = getLivechatPool();
    const res = await pool.query(`SELECT * FROM public.livechat_properties WHERE slug = $1 LIMIT 1`, [slug]);
    return res.rows[0] || null;
  } catch {
    return null;
  }
}

export const supabaseAdmin = {
  storage: {
    from(bucket: string) {
      return {
        upload(filePath: string, body: any, opts?: any) {
          return storageUpload(bucket, filePath, body, opts);
        },
        download(filePath: string) {
          return storageDownload(bucket, filePath);
        },
        list(prefix = "", opts?: { limit?: number }) {
          return storageList(bucket, prefix, opts);
        },
        remove(paths: string[]) {
          return storageRemove(bucket, paths);
        },
      };
    },
  },
  from(table: string) {
    return {
      select(_cols = "*") {
        let eqCol = "";
        let eqVal: any = null;
        const q: any = {
          eq(c: string, v: any) {
            eqCol = c;
            eqVal = v;
            return q;
          },
          async maybeSingle() {
            if (table === "properties" && eqCol === "slug") {
              return { data: await getPropertyBySlug(String(eqVal || "")), error: null };
            }
            return { data: null, error: null };
          },
          async single() {
            return { data: null, error: null };
          },
        };
        return q;
      },
      delete() {
        return {
          eq: async (_col?: string, _val?: any) => ({ data: null, error: null }),
        };
      },
    };
  },
};
