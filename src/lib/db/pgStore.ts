/**
 * A Postgres-backed document store with the slice of the Firestore Admin API
 * this app uses (collections, documents, queries, batches, transactions).
 *
 * Every document is one row in app.docs: its full path, its parent collection
 * path, its id and its fields twice: JSONB for filtering, and JSON, which keeps
 * the fields in the order they were written, for reading. Timestamps are stored as
 * {"__ts": ISO string} and read back as firebase-admin Timestamps, so code that
 * calls `.toDate()` keeps working. FieldValue sentinels from firebase-admin
 * (increment, serverTimestamp, delete, arrayUnion, arrayRemove) are applied
 * here. Errors carry Firestore's numeric codes (5 NOT_FOUND, 6 ALREADY_EXISTS).
 */
import { randomBytes } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { FieldPath, FieldValue, Timestamp } from "firebase-admin/firestore";

type Data = Record<string, unknown>;
type Row = { path: string; id: string; data: Data; create_time: Date; update_time: Date };
type Op = "==" | "<" | "<=" | ">" | ">=" | "in" | "array-contains" | "array-contains-any" | "!=" | "not-in";
type Filter = { field: string[]; op: Op; value: unknown };
type Order = { field: string[]; dir: "asc" | "desc" };
type QueryState = { parent: string; filters: Filter[]; orders: Order[]; limit?: number; select?: string[][]; startAfter?: unknown[] };
type Runner = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export class StoreError extends Error {
  constructor(public code: number, status: string, detail: string) { super(`${code} ${status}: ${detail}`); }
}

const AUTO_ID = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
export function autoId() {
  const bytes = randomBytes(40);
  let id = "";
  for (let i = 0; id.length < 20; i++) if (bytes[i] < 248) id += AUTO_ID[bytes[i] % 62];
  return id;
}

/* ---------- value encoding ---------- */

const methodOf = (v: unknown) => (v instanceof FieldValue ? String((v as unknown as { methodName: string }).methodName) : "");

function encode(value: unknown, where: string): unknown {
  if (value === undefined) throw new Error(`Cannot use "undefined" as a Firestore value (found in field "${where}").`);
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`Unsupported number in field "${where}".`);
    return value;
  }
  if (value instanceof Timestamp) return { __ts: value.toDate().toISOString() };
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw new Error(`Invalid Date in field "${where}".`);
    return { __ts: value.toISOString() };
  }
  if (value instanceof DocRef) return { __ref: value.path };
  if (value instanceof Uint8Array) return { __bytes: Buffer.from(value).toString("base64") };
  if (value instanceof FieldValue) throw new Error(`${methodOf(value)}() is not allowed here (field "${where}").`);
  if (Array.isArray(value)) return value.map((item, i) => encode(item, `${where}[${i}]`));
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new Error(`Unsupported value type in field "${where}".`);
    const out: Data = {};
    for (const [k, v] of Object.entries(value as Data)) out[k] = encode(v, where ? `${where}.${k}` : k);
    return out;
  }
  throw new Error(`Unsupported value in field "${where}".`);
}

function decode(value: unknown, db: PgStore): unknown {
  if (Array.isArray(value)) return value.map((v) => decode(v, db));
  if (value && typeof value === "object") {
    const o = value as Data;
    const keys = Object.keys(o);
    if (keys.length === 1 && keys[0] === "__ts" && typeof o.__ts === "string") return Timestamp.fromDate(new Date(o.__ts));
    if (keys.length === 1 && keys[0] === "__ref" && typeof o.__ref === "string") return db.doc(o.__ref);
    if (keys.length === 1 && keys[0] === "__bytes" && typeof o.__bytes === "string") return Buffer.from(o.__bytes, "base64");
    const out: Data = {};
    for (const k of keys) out[k] = decode(o[k], db);
    return out;
  }
  return value;
}

/* ---------- field paths ---------- */

function splitPath(field: string | FieldPath): string[] {
  if (field instanceof FieldPath) return [...(field as unknown as { segments: string[] }).segments];
  if (field === "__name__") return ["__name__"];
  return String(field).split(".");
}

function getIn(data: Data | undefined, path: string[]): unknown {
  let cur: unknown = data;
  for (const key of path) {
    if (!cur || typeof cur !== "object" || Array.isArray(cur)) return undefined;
    cur = (cur as Data)[key];
  }
  return cur;
}

const isMap = (v: unknown): v is Data => !!v && typeof v === "object" && !Array.isArray(v) && !(v as Data).__ts && !(v as Data).__ref && !(v as Data).__bytes;
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Apply one field write (a value or a FieldValue sentinel) at `path` inside `target`. */
function applyAt(target: Data, path: string[], value: unknown, now: string) {
  let cur = target;
  for (const key of path.slice(0, -1)) {
    if (!isMap(cur[key])) cur[key] = {};
    cur = cur[key] as Data;
  }
  const last = path[path.length - 1];
  const where = path.join(".");
  const method = methodOf(value);
  if (!method) { cur[last] = encode(value, where); return; }
  const fv = value as unknown as { operand?: number; elements?: unknown[] };
  if (method === "FieldValue.delete") delete cur[last];
  else if (method === "FieldValue.serverTimestamp") cur[last] = { __ts: now };
  else if (method === "FieldValue.increment") {
    const prev = cur[last];
    cur[last] = (typeof prev === "number" ? prev : 0) + Number(fv.operand);
  } else if (method === "FieldValue.arrayUnion") {
    const prev = Array.isArray(cur[last]) ? [...(cur[last] as unknown[])] : [];
    for (const el of fv.elements || []) { const e = encode(el, where); if (!prev.some((p) => sameJson(p, e))) prev.push(e); }
    cur[last] = prev;
  } else if (method === "FieldValue.arrayRemove") {
    const drop = (fv.elements || []).map((el) => encode(el, where));
    cur[last] = (Array.isArray(cur[last]) ? (cur[last] as unknown[]) : []).filter((p) => !drop.some((d) => sameJson(p, d)));
  } else throw new Error(`Unsupported ${method}`);
}

/** Firestore set({merge:true}): nested maps merge, every other value replaces. */
function mergeInto(target: Data, patch: Data, prefix: string[], now: string) {
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) throw new Error(`Cannot use "undefined" as a Firestore value (found in field "${[...prefix, k].join(".")}").`);
    const plain = v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && !(v instanceof Timestamp) && !(v instanceof FieldValue) && !(v instanceof DocRef) && !(v instanceof Uint8Array);
    if (plain) {
      if (!isMap(target[k])) target[k] = {};
      mergeInto(target[k] as Data, v as Data, [...prefix, k], now);
    } else applyAt(target, [k], v, now);
  }
}

/** Firestore set() without merge: replace the document, still honouring sentinels. */
function buildFull(input: Data, now: string): Data {
  const out: Data = {};
  mergeInto(out, input, [], now);
  return out;
}

/** update(): accepts an object of dotted paths, or alternating (field, value) arguments. */
function updatePairs(args: unknown[]): [string[], unknown][] {
  if (args.length === 1 && args[0] && typeof args[0] === "object" && !(args[0] instanceof FieldPath)) {
    return Object.entries(args[0] as Data).map(([k, v]) => [splitPath(k), v]);
  }
  const pairs: [string[], unknown][] = [];
  for (let i = 0; i + 1 < args.length; i += 2) pairs.push([splitPath(args[i] as string | FieldPath), args[i + 1]]);
  return pairs;
}

/* ---------- SQL for queries ---------- */

function jsonPathLiteral(path: string[]) {
  return `'{${path.map((p) => `"${p.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",")}}'`;
}

function nest(path: string[], leaf: unknown): Data {
  return path.reduceRight<unknown>((acc, key) => ({ [key]: acc }), leaf) as Data;
}

function scalarKind(v: unknown): "number" | "string" | "ts" | "bool" | "null" | "other" {
  if (v === null) return "null";
  if (typeof v === "number") return "number";
  if (typeof v === "string") return "string";
  if (typeof v === "boolean") return "bool";
  if (v instanceof Timestamp || v instanceof Date) return "ts";
  return "other";
}

function compareSql(path: string[], op: string, value: unknown, params: unknown[]) {
  const p = jsonPathLiteral(path);
  const kind = scalarKind(value);
  if (kind === "number") { params.push(value); return `(jsonb_typeof(data #> ${p}) = 'number' AND (data #>> ${p})::numeric ${op} $${params.length}::numeric)`; }
  if (kind === "string") { params.push(value); return `(jsonb_typeof(data #> ${p}) = 'string' AND (data #>> ${p}) COLLATE "C" ${op} $${params.length})`; }
  if (kind === "ts") {
    params.push((value instanceof Timestamp ? value.toDate() : (value as Date)).toISOString());
    return `((data #> ${p}) ? '__ts' AND ((data #> ${p}) ->> '__ts') COLLATE "C" ${op} $${params.length})`;
  }
  throw new Error(`Unsupported range filter value for "${path.join(".")}"`);
}

function equalSql(path: string[], value: unknown, params: unknown[]) {
  if (path[0] === "__name__") { params.push(value instanceof DocRef ? value.id : String(value)); return `id = $${params.length}`; }
  const encoded = encode(value, path.join("."));
  if (encoded === null || typeof encoded !== "object" || (encoded as Data).__ts !== undefined || (encoded as Data).__ref !== undefined) {
    params.push(JSON.stringify(nest(path, encoded)));
    return `data @> $${params.length}::jsonb`;
  }
  params.push(JSON.stringify(encoded));
  return `(data #> ${jsonPathLiteral(path)}) = $${params.length}::jsonb`;
}

function filterSql(f: Filter, params: unknown[]): string {
  const { field, op, value } = f;
  if (op === "==") return equalSql(field, value, params);
  if (op === "in") {
    const values = value as unknown[];
    if (!values.length) return "false";
    return `(${values.map((v) => equalSql(field, v, params)).join(" OR ")})`;
  }
  if (op === "array-contains") {
    params.push(JSON.stringify(nest(field, [encode(value, field.join("."))])));
    return `(jsonb_typeof(data #> ${jsonPathLiteral(field)}) = 'array' AND data @> $${params.length}::jsonb)`;
  }
  if (op === "array-contains-any") {
    const values = value as unknown[];
    if (!values.length) return "false";
    return `(${values.map((v) => filterSql({ field, op: "array-contains", value: v }, params)).join(" OR ")})`;
  }
  if (op === "!=") return `(data #> ${jsonPathLiteral(field)} IS NOT NULL AND NOT ${equalSql(field, value, params)})`;
  if (op === "not-in") return `(data #> ${jsonPathLiteral(field)} IS NOT NULL AND NOT (${(value as unknown[]).map((v) => equalSql(field, v, params)).join(" OR ") || "false"}))`;
  return compareSql(field, op, value, params);
}

function orderSql(o: Order) {
  if (o.field[0] === "__name__") return `id COLLATE "C" ${o.dir.toUpperCase()}`;
  const p = jsonPathLiteral(o.field);
  const dir = o.dir.toUpperCase();
  // Firestore orders by type first (null, bool, number, timestamp, string, ...), then value.
  const rank = `CASE jsonb_typeof(data #> ${p}) WHEN 'null' THEN 0 WHEN 'boolean' THEN 1 WHEN 'number' THEN 2 WHEN 'string' THEN 4 WHEN 'array' THEN 7 ELSE (CASE WHEN (data #> ${p}) ? '__ts' THEN 3 ELSE 8 END) END`;
  return [
    `${rank} ${dir}`,
    `(CASE WHEN jsonb_typeof(data #> ${p}) = 'number' THEN (data #>> ${p})::numeric END) ${dir}`,
    `(CASE WHEN jsonb_typeof(data #> ${p}) = 'boolean' THEN (data #>> ${p})::boolean END) ${dir}`,
    `(CASE WHEN (data #> ${p}) ? '__ts' THEN (data #> ${p}) ->> '__ts' WHEN jsonb_typeof(data #> ${p}) = 'string' THEN data #>> ${p} END) COLLATE "C" ${dir}`,
  ].join(", ");
}

/* ---------- snapshots ---------- */

export class DocSnap {
  constructor(public ref: DocRef, private row: Row | null, private fields?: string[][]) {}
  get id() { return this.ref.id; }
  get exists() { return !!this.row; }
  get createTime() { return this.row ? Timestamp.fromDate(this.row.create_time) : undefined; }
  get updateTime() { return this.row ? Timestamp.fromDate(this.row.update_time) : undefined; }
  get readTime() { return Timestamp.now(); }
  data(): Data | undefined {
    if (!this.row) return undefined;
    let raw = this.row.data;
    if (this.fields) {
      const projected: Data = {};
      for (const f of this.fields) { const v = getIn(raw, f); if (v !== undefined) applyRaw(projected, f, v); }
      raw = projected;
    }
    return decode(raw, this.ref.firestore) as Data;
  }
  get(field: string | FieldPath) { return getIn(this.data(), splitPath(field)); }
  isEqual(other: DocSnap) { return other.ref.path === this.ref.path && sameJson(other.row?.data, this.row?.data); }
}

function applyRaw(target: Data, path: string[], value: unknown) {
  let cur = target;
  for (const key of path.slice(0, -1)) { if (!isMap(cur[key])) cur[key] = {}; cur = cur[key] as Data; }
  cur[path[path.length - 1]] = value;
}

export class QuerySnap {
  constructor(public query: Query, public docs: DocSnap[]) {}
  get size() { return this.docs.length; }
  get empty() { return this.docs.length === 0; }
  get readTime() { return Timestamp.now(); }
  forEach(fn: (doc: DocSnap) => void) { this.docs.forEach(fn); }
}

/* ---------- queries and references ---------- */

export class Query {
  constructor(public firestore: PgStore, protected state: QueryState) {}
  protected next(patch: Partial<QueryState>) { return new Query(this.firestore, { ...this.state, ...patch }); }
  where(field: string | FieldPath, op: Op, value: unknown) {
    if (value === undefined) throw new Error(`Function Query.where() called with invalid data. Unsupported field value: undefined`);
    return this.next({ filters: [...this.state.filters, { field: splitPath(field), op, value }] });
  }
  orderBy(field: string | FieldPath, dir: "asc" | "desc" = "asc") { return this.next({ orders: [...this.state.orders, { field: splitPath(field), dir }] }); }
  limit(n: number) { return this.next({ limit: n }); }
  select(...fields: (string | FieldPath)[]) { return this.next({ select: fields.map(splitPath) }); }
  startAfter(...values: unknown[]) {
    if (values.length === 1 && values[0] instanceof DocSnap) {
      const snap = values[0];
      values = this.state.orders.length ? this.state.orders.map((o) => (o.field[0] === "__name__" ? snap.id : snap.get(new FieldPath(...o.field)))) : [snap.id];
      if (!this.state.orders.some((o) => o.field[0] === "__name__")) values.push(snap.id);
    }
    return this.next({ startAfter: values });
  }
  count() { return { get: async () => { const n = await this.firestore._count(this.state); return { data: () => ({ count: n }) }; } }; }
  async get(): Promise<QuerySnap> { return this.firestore._query(this, this.state); }
  /** For transactions: run this query with a given connection. */
  _state() { return this.state; }
}

export class CollRef extends Query {
  constructor(firestore: PgStore, public path: string) { super(firestore, { parent: path, filters: [], orders: [] }); }
  get id() { return this.path.split("/").pop()!; }
  get parent() { const parts = this.path.split("/"); return parts.length > 1 ? new DocRef(this.firestore, parts.slice(0, -1).join("/")) : null; }
  doc(id?: string) { return new DocRef(this.firestore, `${this.path}/${id ?? autoId()}`); }
  async add(data: Data) { const ref = this.doc(); await ref.create(data); return ref; }
  async listDocuments() {
    const { rows } = await this.firestore._run.query(`SELECT id FROM app.docs WHERE parent = $1 ORDER BY id COLLATE "C"`, [this.path]);
    return rows.map((r) => this.doc(r.id));
  }
  isEqual(other: CollRef) { return other.path === this.path; }
}

export class DocRef {
  constructor(public firestore: PgStore, public path: string) {
    const parts = path.split("/");
    if (parts.length % 2 !== 0 || parts.some((p) => !p)) throw new Error(`Invalid document path "${path}"`);
  }
  get id() { return this.path.split("/").pop()!; }
  get parent() { return new CollRef(this.firestore, this.path.split("/").slice(0, -1).join("/")); }
  collection(name: string) { return new CollRef(this.firestore, `${this.path}/${name}`); }
  async get() { return (await this.firestore.getAll(this))[0]; }
  async set(data: Data, options?: { merge?: boolean }) { await this.firestore._write([{ kind: "set", ref: this, data, merge: !!options?.merge }]); return writeResult(); }
  async create(data: Data) { await this.firestore._write([{ kind: "create", ref: this, data }]); return writeResult(); }
  async update(...args: unknown[]) { await this.firestore._write([{ kind: "update", ref: this, args }]); return writeResult(); }
  async delete() { await this.firestore._write([{ kind: "delete", ref: this }]); return writeResult(); }
  async listCollections() {
    const { rows } = await this.firestore._run.query(
      `SELECT DISTINCT split_part(substr(parent, $2), '/', 1) AS name FROM app.docs WHERE parent LIKE $1`,
      [`${this.path.replace(/[\\%_]/g, (c) => "\\" + c)}/%`, this.path.length + 2],
    );
    return rows.map((r) => this.collection(r.name));
  }
  isEqual(other: DocRef) { return other.path === this.path; }
}

const writeResult = () => ({ writeTime: Timestamp.now() });

/* ---------- writes ---------- */

type Write =
  | { kind: "set"; ref: DocRef; data: Data; merge: boolean }
  | { kind: "create"; ref: DocRef; data: Data }
  | { kind: "update"; ref: DocRef; args: unknown[] }
  | { kind: "delete"; ref: DocRef };

async function applyWrites(run: Runner, writes: Write[]) {
  if (!writes.length) return;
  const now = new Date().toISOString();
  const paths = [...new Set(writes.map((w) => w.ref.path))];
  const { rows } = await run.query(`SELECT path, coalesce(doc, data::json) AS data FROM app.docs WHERE path = ANY($1::text[]) FOR UPDATE`, [paths]);
  const current = new Map<string, Data | null>(paths.map((p) => [p, null]));
  for (const r of rows) current.set(r.path, r.data);
  const created = new Set<string>();
  for (const w of writes) {
    const before = current.get(w.ref.path) ?? null;
    if (w.kind === "delete") { current.set(w.ref.path, null); continue; }
    if (w.kind === "create") {
      if (before) throw new StoreError(6, "ALREADY_EXISTS", `Document already exists: ${w.ref.path}`);
      current.set(w.ref.path, buildFull(w.data, now));
      created.add(w.ref.path);
    } else if (w.kind === "set") {
      if (!before) created.add(w.ref.path);
      if (w.merge) { const next = structuredClone(before || {}); mergeInto(next, w.data, [], now); current.set(w.ref.path, next); }
      else current.set(w.ref.path, buildFull(w.data, now));
    } else {
      if (!before) throw new StoreError(5, "NOT_FOUND", `No document to update: ${w.ref.path}`);
      const next = structuredClone(before);
      for (const [path, value] of updatePairs(w.args)) applyAt(next, path, value, now);
      current.set(w.ref.path, next);
    }
  }
  for (const path of paths) {
    const data = current.get(path);
    const parts = path.split("/");
    if (data === null || data === undefined) await run.query(`DELETE FROM app.docs WHERE path = $1`, [path]);
    else await run.query(
      `INSERT INTO app.docs (path, parent, id, data, doc, create_time, update_time) VALUES ($1, $2, $3, $4::jsonb, $4::json, now(), now())
       ON CONFLICT (path) DO UPDATE SET data = EXCLUDED.data, doc = EXCLUDED.doc, update_time = now()${created.has(path) ? ", create_time = now()" : ""}`,
      [path, parts.slice(0, -1).join("/"), parts[parts.length - 1], JSON.stringify(data)],
    );
  }
}

export class WriteBatch {
  private writes: Write[] = [];
  constructor(private db: PgStore) {}
  set(ref: DocRef, data: Data, options?: { merge?: boolean }) { this.writes.push({ kind: "set", ref, data, merge: !!options?.merge }); return this; }
  create(ref: DocRef, data: Data) { this.writes.push({ kind: "create", ref, data }); return this; }
  update(ref: DocRef, ...args: unknown[]) { this.writes.push({ kind: "update", ref, args }); return this; }
  delete(ref: DocRef) { this.writes.push({ kind: "delete", ref }); return this; }
  async commit() { await this.db._write(this.writes); return this.writes.map(writeResult); }
}

export class Transaction {
  writes: Write[] = [];
  constructor(private db: PgStore, private client: PoolClient) {}
  async get(target: DocRef | Query) {
    if (target instanceof DocRef) return (await this.getAll(target))[0];
    return this.db._query(target, target._state(), this.client);
  }
  async getAll(...refs: unknown[]) { return this.db._getAll(refs.filter((r): r is DocRef => r instanceof DocRef), this.client); }
  set(ref: DocRef, data: Data, options?: { merge?: boolean }) { this.writes.push({ kind: "set", ref, data, merge: !!options?.merge }); return this; }
  create(ref: DocRef, data: Data) { this.writes.push({ kind: "create", ref, data }); return this; }
  update(ref: DocRef, ...args: unknown[]) { this.writes.push({ kind: "update", ref, args }); return this; }
  delete(ref: DocRef) { this.writes.push({ kind: "delete", ref }); return this; }
}

/* ---------- the store ---------- */

export class PgStore {
  constructor(private pool: Pool) {}
  get _run(): Runner { return this.pool; }
  collection(path: string) {
    if (path.split("/").length % 2 !== 1) throw new Error(`Invalid collection path "${path}"`);
    return new CollRef(this, path);
  }
  doc(path: string) { return new DocRef(this, path); }
  batch() { return new WriteBatch(this); }
  async listCollections() {
    const { rows } = await this.pool.query(`SELECT DISTINCT parent FROM app.docs WHERE position('/' in parent) = 0 ORDER BY parent`);
    return rows.map((r) => this.collection(r.parent));
  }
  async getAll(...refs: unknown[]) { return this._getAll(refs.filter((r): r is DocRef => r instanceof DocRef)); }

  async _getAll(refs: DocRef[], run: Runner = this.pool) {
    if (!refs.length) return [];
    const { rows } = await run.query(`SELECT path, id, coalesce(doc, data::json) AS data, create_time, update_time FROM app.docs WHERE path = ANY($1::text[])`, [refs.map((r) => r.path)]);
    const byPath = new Map<string, Row>(rows.map((r: Row) => [r.path, r]));
    return refs.map((ref) => new DocSnap(ref, byPath.get(ref.path) || null));
  }

  private plan(state: QueryState, params: unknown[]) {
    params.push(state.parent);
    const where = [`parent = $1`, ...state.filters.map((f) => filterSql(f, params))];
    const orders = [...state.orders];
    // Firestore orders by an inequality field first when no explicit order is given.
    const inequality = state.filters.find((f) => ["<", "<=", ">", ">=", "!=", "not-in"].includes(f.op));
    if (inequality && !orders.length) orders.push({ field: inequality.field, dir: "asc" });
    // A field used in orderBy must exist on the document.
    for (const o of orders) if (o.field[0] !== "__name__") where.push(`data #> ${jsonPathLiteral(o.field)} IS NOT NULL`);
    if (!orders.some((o) => o.field[0] === "__name__")) orders.push({ field: ["__name__"], dir: orders.length ? orders[orders.length - 1].dir : "asc" });
    if (state.startAfter?.length) {
      // Keyset pagination over (order fields..., id), evaluated in the app for simplicity of typed comparison.
      return { where, orders, after: state.startAfter };
    }
    return { where, orders, after: undefined as unknown[] | undefined };
  }

  async _query(query: Query, state: QueryState, run: Runner = this.pool): Promise<QuerySnap> {
    const params: unknown[] = [];
    const { where, orders, after } = this.plan(state, params);
    let sql = `SELECT path, id, coalesce(doc, data::json) AS data, create_time, update_time FROM app.docs WHERE ${where.join(" AND ")} ORDER BY ${orders.map(orderSql).join(", ")}`;
    if (state.limit !== undefined && !after) { params.push(state.limit); sql += ` LIMIT $${params.length}`; }
    let { rows } = await run.query(sql, params);
    if (after) {
      const idx = rows.findIndex((r: Row) => compareKeys(orders, r, after) > 0);
      rows = idx < 0 ? [] : rows.slice(idx);
      if (state.limit !== undefined) rows = rows.slice(0, state.limit);
    }
    return new QuerySnap(query, rows.map((r: Row) => new DocSnap(new DocRef(this, r.path), r, state.select)));
  }

  async _count(state: QueryState) {
    const params: unknown[] = [];
    const { where } = this.plan({ ...state, orders: state.orders }, params);
    let sql = `SELECT count(*)::int AS n FROM (SELECT 1 FROM app.docs WHERE ${where.join(" AND ")}`;
    if (state.limit !== undefined) { params.push(state.limit); sql += ` LIMIT $${params.length}`; }
    const { rows } = await this.pool.query(sql + `) q`, params);
    return Number(rows[0].n);
  }

  async _write(writes: Write[]) {
    if (!writes.length) return;
    await this.inTransaction((client) => applyWrites(client, writes));
  }

  private async inTransaction<T>(fn: (client: PoolClient) => Promise<T>, attempts = 5): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
        const result = await fn(client);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        const code = (error as { code?: string }).code;
        if ((code === "40001" || code === "40P01") && attempt < attempts) { await new Promise((r) => setTimeout(r, 20 * attempt + Math.random() * 30)); continue; }
        throw error;
      } finally { client.release(); }
    }
  }

  async runTransaction<T>(fn: (tx: Transaction) => Promise<T>, options?: { maxAttempts?: number }): Promise<T> {
    return this.inTransaction(async (client) => {
      const tx = new Transaction(this, client);
      const result = await fn(tx);
      await applyWrites(client, tx.writes);
      return result;
    }, options?.maxAttempts ?? 5);
  }
}

/** Compare a row's order key against startAfter cursor values (positive: row is after the cursor). */
function compareKeys(orders: Order[], row: Row, cursor: unknown[]) {
  for (let i = 0; i < Math.min(orders.length, cursor.length); i++) {
    const o = orders[i];
    const a = o.field[0] === "__name__" ? row.id : getIn(row.data, o.field);
    const c = cursor[i] instanceof Timestamp ? { __ts: (cursor[i] as Timestamp).toDate().toISOString() } : cursor[i] instanceof Date ? { __ts: (cursor[i] as Date).toISOString() } : cursor[i];
    const cmp = compareValues(a, c);
    if (cmp !== 0) return o.dir === "desc" ? -cmp : cmp;
  }
  return 0;
}

function rankOf(v: unknown) {
  if (v === null || v === undefined) return 0;
  if (typeof v === "boolean") return 1;
  if (typeof v === "number") return 2;
  if (v && typeof v === "object" && "__ts" in (v as Data)) return 3;
  if (typeof v === "string") return 4;
  if (Array.isArray(v)) return 7;
  return 8;
}

function compareValues(a: unknown, b: unknown): number {
  const ra = rankOf(a), rb = rankOf(b);
  if (ra !== rb) return ra - rb;
  if (ra === 2 || ra === 1) return Number(a) - Number(b);
  const sa = ra === 3 ? String((a as Data).__ts) : String(a);
  const sb = ra === 3 ? String((b as Data).__ts) : String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

export const SCHEMA_SQL = `
CREATE SCHEMA IF NOT EXISTS app;
CREATE TABLE IF NOT EXISTS app.docs (
  path text PRIMARY KEY,
  parent text NOT NULL,
  id text NOT NULL,
  data jsonb NOT NULL,
  doc json,
  create_time timestamptz NOT NULL DEFAULT now(),
  update_time timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app.docs ADD COLUMN IF NOT EXISTS doc json;
CREATE INDEX IF NOT EXISTS docs_parent_id ON app.docs (parent, id COLLATE "C");
CREATE INDEX IF NOT EXISTS docs_data ON app.docs USING gin (data jsonb_path_ops);
ALTER TABLE app.docs ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS app.settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE app.settings ENABLE ROW LEVEL SECURITY;
`;

let shared: PgStore | null = null;
export function pgStore(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  if (!shared) {
    const pool = new Pool({
      connectionString,
      max: Number(process.env.DATABASE_POOL_MAX || 5),
      idleTimeoutMillis: 10000,
      ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? false : { rejectUnauthorized: false },
    });
    shared = new PgStore(pool);
  }
  return shared;
}
