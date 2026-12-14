// Connects Chatbot / LiveChat Console directly to the permanent Neon Postgres CRM backend
const CRM_API_BASE = (
  process.env.NEXT_PUBLIC_CRM_API_URL || "https://salesflow-ai-main-seven.vercel.app"
).replace(/\/+$/, "");

type FilterClause = {
  type: "eq" | "neq" | "ilike" | "like" | "in" | "is" | "gt" | "gte" | "lt" | "lte" | "not" | "or";
  col?: string;
  op?: string;
  val: any;
};

type OrderClause = { col: string; ascending: boolean };

async function callCrmDb(payload: {
  table: string;
  op: "select" | "insert" | "update" | "upsert" | "delete";
  columns?: string;
  filters?: FilterClause[];
  values?: any;
  onConflict?: string;
  order?: OrderClause[];
  limitCount?: number | null;
  singleMode?: "single" | "maybeSingle" | null;
  returning?: string | null;
}): Promise<{ data: any; error: any }> {
  try {
    const res = await fetch(`${CRM_API_BASE}/api/db`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      return { data: null, error: { message: `Invalid CRM JSON (${res.status}): ${text.slice(0, 200)}` } };
    }
  } catch (err: any) {
    return { data: null, error: { message: err?.message || "CRM DB request failed" } };
  }
}

class CrmQueryBuilder {
  private table: string;
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private columns = "*";
  private filters: FilterClause[] = [];
  private values: any = undefined;
  private onConflict: string | undefined = undefined;
  private orderList: OrderClause[] = [];
  private limitCount: number | null = null;
  private singleMode: "single" | "maybeSingle" | null = null;
  private returningCols: string | null = null;
  private executedPromise: Promise<{ data: any; error: any }> | null = null;

  constructor(table: string) {
    this.table = table;
  }

  select(columns = "*") {
    if (this.op === "insert" || this.op === "update" || this.op === "upsert") {
      this.returningCols = columns;
    } else {
      this.op = "select";
      this.columns = columns;
    }
    return this;
  }

  insert(values: any) {
    this.op = "insert";
    this.values = values;
    return this;
  }

  update(values: any) {
    this.op = "update";
    this.values = values;
    return this;
  }

  upsert(values: any, opts?: { onConflict?: string }) {
    this.op = "upsert";
    this.values = values;
    this.onConflict = opts?.onConflict;
    return this;
  }

  delete() {
    this.op = "delete";
    return this;
  }

  eq(col: string, val: any) {
    this.filters.push({ type: "eq", col, val });
    return this;
  }

  neq(col: string, val: any) {
    this.filters.push({ type: "neq", col, val });
    return this;
  }

  ilike(col: string, val: any) {
    this.filters.push({ type: "ilike", col, val });
    return this;
  }

  like(col: string, val: any) {
    this.filters.push({ type: "like", col, val });
    return this;
  }

  in(col: string, val: any[]) {
    this.filters.push({ type: "in", col, val });
    return this;
  }

  is(col: string, val: any) {
    this.filters.push({ type: "is", col, val });
    return this;
  }

  gt(col: string, val: any) {
    this.filters.push({ type: "gt", col, val });
    return this;
  }

  gte(col: string, val: any) {
    this.filters.push({ type: "gte", col, val });
    return this;
  }

  lt(col: string, val: any) {
    this.filters.push({ type: "lt", col, val });
    return this;
  }

  lte(col: string, val: any) {
    this.filters.push({ type: "lte", col, val });
    return this;
  }

  not(col: string, op: string, val: any) {
    this.filters.push({ type: "not", col, op, val });
    return this;
  }

  or(expr: string) {
    this.filters.push({ type: "or", val: expr });
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.orderList.push({ col, ascending: opts?.ascending !== false });
    return this;
  }

  limit(n: number) {
    this.limitCount = n;
    return this;
  }

  single() {
    this.singleMode = "single";
    return this;
  }

  maybeSingle() {
    this.singleMode = "maybeSingle";
    return this;
  }

  private exec(): Promise<{ data: any; error: any }> {
    if (!this.executedPromise) {
      this.executedPromise = callCrmDb({
        table: this.table,
        op: this.op,
        columns: this.columns,
        filters: this.filters,
        values: this.values,
        onConflict: this.onConflict,
        order: this.orderList,
        limitCount: this.limitCount,
        singleMode: this.singleMode,
        returning: this.returningCols,
      });
    }
    return this.executedPromise;
  }

  then<TResult1 = { data: any; error: any }, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: any }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.exec().then(onfulfilled, onrejected);
  }
}

class CrmChannelStub {
  name: string;
  private listeners: Array<{ kind: string; filter: any; cb: (payload: any) => void }> = [];
  private bc: BroadcastChannel | null = null;

  constructor(name: string, _opts?: any) {
    this.name = name;
  }

  on(kind: string, filter: any, cb: (payload: any) => void) {
    this.listeners.push({ kind, filter, cb });
    return this;
  }

  subscribe(cb?: (status: string) => void) {
    if (typeof window !== "undefined" && typeof BroadcastChannel !== "undefined" && !this.bc) {
      try {
        this.bc = new BroadcastChannel("teals-neon-realtime");
        this.bc.onmessage = (ev) => {
          const msg = ev.data;
          if (!msg || msg.channel !== this.name) return;
          for (const l of this.listeners) {
            if (l.kind === "broadcast" && (!l.filter?.event || l.filter.event === msg.event)) {
              try {
                l.cb({ event: msg.event, payload: msg.payload });
              } catch {}
            } else if (l.kind === "postgres_changes" && (!l.filter?.table || l.filter.table === msg.table)) {
              try {
                l.cb({ table: msg.table, eventType: msg.event, new: msg.new, old: msg.old });
              } catch {}
            }
          }
        };
      } catch {}
    }
    cb?.("SUBSCRIBED");
    return this;
  }

  unsubscribe() {
    try {
      this.bc?.close();
    } catch {}
    this.bc = null;
    this.listeners = [];
    return Promise.resolve("ok");
  }
}

export const crmSupabase = {
  from(table: string) {
    return new CrmQueryBuilder(table);
  },
  channel(name: string, opts?: any) {
    return new CrmChannelStub(name, opts);
  },
  removeChannel(ch: any) {
    if (ch && typeof ch.unsubscribe === "function") ch.unsubscribe();
    return Promise.resolve("ok");
  },
};
