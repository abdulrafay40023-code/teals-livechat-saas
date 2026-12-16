import crypto from "node:crypto";

const DEFAULT_TURSO_URL = "libsql://teals-prod-jenny-q34.aws-us-east-1.turso.io";
const DEFAULT_TURSO_TOKEN =
  "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJhIjoicnciLCJpYXQiOjE3OTc0NTY0OTMsImlkIjoiMDFhMjgwYzAtNWYwMS03NGExLWFjMTQtMjUzNzE3Y2RmNGQ5Iiwia2lkIjoiOVJYQzJpWlhsN3dyOEJTVDVHMkhUazRuMzNjNy1IdWpycDRYalduZFlNRSIsInJpZCI6ImQ0MjZjNDBhLTY3N2ItNDczMS1hZjRmLWY3YzAzMzI0YTVhNiJ9.bH_MzOc9r2P6IS9x-NcNo_RxHymx9Qam67uDqGHOrAMsDsNjWel6q97GNKOQyvy15nmoAk2z5PZt8_t-cxgUBA";

const g = globalThis as unknown as {
  __tealsLcSchemaPromise?: Promise<void>;
  __tealsLcLastPrune?: number;
};

function getTursoConfig() {
  const rawUrl = (process.env.TURSO_DATABASE_URL || DEFAULT_TURSO_URL).trim();
  const httpUrl = rawUrl.replace(/^libsql:\/\//i, "https://").replace(/\/+$/, "") + "/v2/pipeline";
  const token = (process.env.TURSO_AUTH_TOKEN || DEFAULT_TURSO_TOKEN).trim();
  return { httpUrl, token };
}

function encodeArg(v: any): any {
  if (v === null || v === undefined) return { type: "null" };
  if (typeof v === "boolean") return { type: "integer", value: v ? "1" : "0" };
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return { type: "null" };
    return Number.isInteger(v) ? { type: "integer", value: String(v) } : { type: "float", value: v };
  }
  if (Buffer.isBuffer(v)) return { type: "blob", base64: v.toString("base64") };
  if (v instanceof Uint8Array) return { type: "blob", base64: Buffer.from(v).toString("base64") };
  if (v instanceof Date) return { type: "text", value: v.toISOString() };
  if (typeof v === "string") return { type: "text", value: v };
  return { type: "text", value: JSON.stringify(v) };
}

function decodeCell(cell: any): any {
  if (!cell || cell.type === "null") return null;
  if (cell.type === "integer") return Number(cell.value);
  if (cell.type === "float") return Number(cell.value);
  if (cell.type === "blob") return Buffer.from(cell.base64 || "", "base64");
  return cell.value ?? null;
}

export async function tursoQuery(sql: string, args: any[] = []): Promise<{ rows: any[]; affected: number }> {
  const { httpUrl, token } = getTursoConfig();
  const res = await fetch(httpUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      requests: [
        {
          type: "execute",
          stmt: {
            sql,
            ...(args.length > 0 ? { args: args.map(encodeArg) } : {}),
          },
        },
        { type: "close" },
      ],
    }),
    cache: "no-store",
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Turso HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }

  const json: any = await res.json();
  const first = json?.results?.[0];
  if (!first || first.type === "error") {
    throw new Error(first?.error?.message || "Turso SQL error");
  }
  const r = first.response?.result || {};
  const cols: string[] = (r.cols || []).map((c: any) => c.name);
  const rows = (r.rows || []).map((row: any[]) => {
    const obj: Record<string, any> = {};
    for (let i = 0; i < cols.length; i++) {
      obj[cols[i]] = decodeCell(row[i]);
    }
    return obj;
  });
  return { rows, affected: Number(r.affected_row_count || 0) };
}

async function tursoBatch(sqlList: string[]): Promise<void> {
  const { httpUrl, token } = getTursoConfig();
  const requests: any[] = sqlList.map((sql) => ({ type: "execute", stmt: { sql } }));
  requests.push({ type: "close" });

  const res = await fetch(httpUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ requests }),
    cache: "no-store",
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Turso schema HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }
  const json: any = await res.json();
  for (const item of json?.results || []) {
    if (item?.type === "error") {
      throw new Error(item?.error?.message || "Turso batch SQL error");
    }
  }
}

export async function ensureLivechatSchema(): Promise<void> {
  if (!g.__tealsLcSchemaPromise) {
    g.__tealsLcSchemaPromise = (async () => {
      await tursoBatch([
        `CREATE TABLE IF NOT EXISTS livechat_storage (
          bucket TEXT NOT NULL,
          path TEXT NOT NULL,
          content_type TEXT DEFAULT 'application/json',
          data BLOB NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (bucket, path)
        )`,
        `CREATE TABLE IF NOT EXISTS livechat_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          channel TEXT NOT NULL,
          event TEXT NOT NULL,
          payload TEXT DEFAULT '{}',
          created_at TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_livechat_events_channel_id
          ON livechat_events (channel, id DESC)`,
        `CREATE INDEX IF NOT EXISTS idx_livechat_events_created_at
          ON livechat_events (created_at)`,
        `CREATE TABLE IF NOT EXISTS livechat_properties (
          id TEXT PRIMARY KEY,
          slug TEXT UNIQUE NOT NULL,
          name TEXT NOT NULL,
          widget_color TEXT,
          greeting_message TEXT,
          config TEXT DEFAULT '{}',
          created_at TEXT NOT NULL
        )`,
      ]);
    })().catch((err) => {
      g.__tealsLcSchemaPromise = undefined;
      throw err;
    });
  }
  return g.__tealsLcSchemaPromise;
}

export function getLivechatPool() {
  return {
    query: (sql: string, args: any[] = []) => tursoQuery(sql, args),
  };
}

export async function storageUpload(
  bucket: string,
  filePath: string,
  body: string | Buffer | Uint8Array | ArrayBuffer | Blob | Record<string, any>,
  opts?: { contentType?: string; upsert?: boolean }
): Promise<{ data: { path: string } | null; error: any }> {
  try {
    await ensureLivechatSchema();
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
    const now = new Date().toISOString();
    await tursoQuery(
      `INSERT INTO livechat_storage (bucket, path, content_type, data, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (bucket, path) DO UPDATE
       SET content_type = EXCLUDED.content_type,
           data = EXCLUDED.data,
           updated_at = EXCLUDED.updated_at`,
      [bucket, cleanPath, contentType, buf, now]
    );
    return { data: { path: cleanPath }, error: null };
  } catch (err: any) {
    return { data: null, error: { message: err?.message || "Storage upload failed" } };
  }
}

export async function storageDownloadWithMeta(
  bucket: string,
  filePath: string
): Promise<{ data: { buffer: Buffer; contentType: string } | null; error: any }> {
  try {
    await ensureLivechatSchema();
    const cleanPath = filePath.replace(/^\/+/, "");
    const res = await tursoQuery(
      `SELECT content_type, data FROM livechat_storage WHERE bucket = ? AND path = ? LIMIT 1`,
      [bucket, cleanPath]
    );
    if (!res.rows.length) {
      return { data: null, error: { message: "Object not found" } };
    }
    const row = res.rows[0];
    const buf: Buffer = Buffer.isBuffer(row.data) ? row.data : Buffer.from(String(row.data || ""), "utf8");
    return {
      data: {
        buffer: buf,
        contentType: String(row.content_type || "application/octet-stream"),
      },
      error: null,
    };
  } catch (err: any) {
    return { data: null, error: { message: err?.message || "Storage download failed" } };
  }
}

export async function storageDownload(
  bucket: string,
  filePath: string
): Promise<{ data: { text: () => Promise<string>; arrayBuffer: () => Promise<ArrayBuffer> } | null; error: any }> {
  const res = await storageDownloadWithMeta(bucket, filePath);
  if (res.error || !res.data) {
    return { data: null, error: res.error || { message: "Object not found" } };
  }
  const buf = res.data.buffer;
  return {
    data: {
      text: async () => buf.toString("utf8"),
      arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
    },
    error: null,
  };
}

export async function storageList(
  bucket: string,
  prefix = "",
  opts?: { limit?: number }
): Promise<{ data: Array<{ name: string; updated_at: string; created_at: string; id: string }>; error: any }> {
  try {
    await ensureLivechatSchema();
    const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
    const limit = Math.max(1, Math.min(5000, opts?.limit || 1000));

    let res;
    if (cleanPrefix) {
      const start = `${cleanPrefix}/`;
      const end = `${cleanPrefix}0`; // ASCII '/' (47) + 1 = '0' (48) -> uses PRIMARY KEY (bucket, path) index!
      res = await tursoQuery(
        `SELECT path, updated_at
         FROM livechat_storage
         WHERE bucket = ? AND path >= ? AND path < ?
         ORDER BY updated_at DESC
         LIMIT ?`,
        [bucket, start, end, limit]
      );
    } else {
      res = await tursoQuery(
        `SELECT path, updated_at
         FROM livechat_storage
         WHERE bucket = ?
         ORDER BY updated_at DESC
         LIMIT ?`,
        [bucket, limit]
      );
    }

    const items: Array<{ name: string; updated_at: string; created_at: string; id: string }> = [];
    const seen = new Set<string>();
    for (const row of res.rows) {
      const rel = cleanPrefix ? String(row.path).slice(cleanPrefix.length + 1) : String(row.path);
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

/** Batch load all JSON objects under a prefix in 1 single indexed SQL query (zero N+1 latency) */
export async function storageListWithData(
  bucket: string,
  prefix = ""
): Promise<Array<{ name: string; path: string; text: string; updated_at: string }>> {
  try {
    await ensureLivechatSchema();
    const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
    let res;
    if (cleanPrefix) {
      const start = `${cleanPrefix}/`;
      const end = `${cleanPrefix}0`;
      res = await tursoQuery(
        `SELECT path, data, updated_at
         FROM livechat_storage
         WHERE bucket = ? AND path >= ? AND path < ?
         ORDER BY updated_at DESC`,
        [bucket, start, end]
      );
    } else {
      res = await tursoQuery(
        `SELECT path, data, updated_at
         FROM livechat_storage
         WHERE bucket = ?
         ORDER BY updated_at DESC`,
        [bucket]
      );
    }

    return res.rows.map((r: any) => {
      const rel = cleanPrefix ? String(r.path).slice(cleanPrefix.length + 1) : String(r.path);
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
    const cleaned = paths.map((p) => p.replace(/^\/+/, ""));
    const placeholders = cleaned.map(() => "?").join(", ");
    await tursoQuery(
      `DELETE FROM livechat_storage WHERE bucket = ? AND path IN (${placeholders})`,
      [bucket, ...cleaned]
    );
    return { data: cleaned, error: null };
  } catch (err: any) {
    return { data: null, error: { message: err?.message || "Storage remove failed" } };
  }
}

export async function insertLivechatEvent(channel: string, event: string, payload: any): Promise<number | null> {
  try {
    await ensureLivechatSchema();
    const nowIso = new Date().toISOString();
    const res = await tursoQuery(
      `INSERT INTO livechat_events (channel, event, payload, created_at)
       VALUES (?, ?, ?, ?)
       RETURNING id`,
      [channel || "teals-live-crm-stream", event, JSON.stringify(payload ?? {}), nowIso]
    );
    const now = Date.now();
    if (!g.__tealsLcLastPrune || now - g.__tealsLcLastPrune > 60000) {
      g.__tealsLcLastPrune = now;
      const cutoff = new Date(now - 20 * 60 * 1000).toISOString();
      tursoQuery(`DELETE FROM livechat_events WHERE created_at < ?`, [cutoff]).catch(() => {});
    }
    return res.rows[0]?.id ? Number(res.rows[0].id) : null;
  } catch (err) {
    console.error("insertLivechatEvent error:", err);
    return null;
  }
}

export async function queryLivechatEvents(afterId?: number | null, channel = "teals-live-crm-stream") {
  await ensureLivechatSchema();

  if (afterId === undefined || afterId === null || Number.isNaN(Number(afterId))) {
    const latest = await tursoQuery(
      `SELECT COALESCE(MAX(id), 0) AS last_id FROM livechat_events WHERE channel = ?`,
      [channel]
    );
    return { events: [], lastId: Number(latest.rows[0]?.last_id || 0) };
  }

  const res = await tursoQuery(
    `SELECT id, channel, event, payload, created_at
     FROM livechat_events
     WHERE channel = ? AND id > ?
     ORDER BY id ASC
     LIMIT 200`,
    [channel, Number(afterId)]
  );
  const events = res.rows.map((r: any) => {
    let parsedPayload = r.payload;
    if (typeof parsedPayload === "string") {
      try {
        parsedPayload = JSON.parse(parsedPayload);
      } catch {}
    }
    return {
      id: Number(r.id),
      channel: r.channel,
      event: r.event,
      payload: parsedPayload ?? {},
      created_at: r.created_at,
    };
  });
  const lastId = events.length > 0 ? events[events.length - 1].id : Number(afterId);
  return { events, lastId };
}

export async function getPropertyBySlug(slug: string) {
  try {
    await ensureLivechatSchema();
    const res = await tursoQuery(`SELECT * FROM livechat_properties WHERE slug = ? LIMIT 1`, [slug]);
    const row = res.rows[0] || null;
    if (row && typeof row.config === "string") {
      try {
        row.config = JSON.parse(row.config);
      } catch {}
    }
    return row;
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

export function createUuid() {
  return crypto.randomUUID();
}
