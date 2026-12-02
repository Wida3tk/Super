// Copy every Firestore document into the Postgres document store (app.docs) and verify the copy.
//
//   node scripts/firestore-to-postgres.cjs count    documents per collection (cheap: aggregation)
//   node scripts/firestore-to-postgres.cjs copy     copy everything, then compare Postgres with what was read
//   node scripts/firestore-to-postgres.cjs verify   read Firestore again and compare with Postgres
//   node scripts/firestore-to-postgres.cjs auto     after a build: copy once when src/lib/db/store.json asks
//
// Firestore: FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY(_BASE64),
// or FIRESTORE_EMULATOR_HOST. Postgres: DATABASE_URL.
// Each Firestore document costs one read; `copy` reads each document once.
const fs = require("fs");
const path = require("path");
const r = (m) => require(require.resolve(m, { paths: [path.join(__dirname, "..")] }));
const { initializeApp, cert } = r("firebase-admin/app");
const { getFirestore, Timestamp, DocumentReference, GeoPoint } = r("firebase-admin/firestore");
const { Pool } = r("pg");

// Subcollections the app writes, by parent collection. Listing subcollections for
// every document would cost a read each, so only these are walked.
const SUBCOLLECTIONS = { competencyCandidates: ["history"], competencyAssessments: ["history"], conversations: ["messages"], priorSupervisionSources: ["parts"] };

function firestore() {
  if (process.env.FIRESTORE_EMULATOR_HOST) return getFirestore(initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID || "demo-super" }), process.env.FIRESTORE_DATABASE || "(default)");
  let key = process.env.FIREBASE_PRIVATE_KEY_BASE64 ? Buffer.from(process.env.FIREBASE_PRIVATE_KEY_BASE64, "base64").toString("utf8") : (process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
  if (!key.includes("BEGIN PRIVATE KEY")) { const b = key.replace(/^n(?=MII)/, "").replace(/\s+/g, ""); key = `-----BEGIN PRIVATE KEY-----\n${b.match(/.{1,64}/g).join("\n")}\n-----END PRIVATE KEY-----\n`; }
  const app = initializeApp({ credential: cert({ projectId: process.env.FIREBASE_PROJECT_ID, clientEmail: process.env.FIREBASE_CLIENT_EMAIL, privateKey: key }) });
  return getFirestore(app, process.env.FIRESTORE_DATABASE || "default");
}

const pgPool = () => new Pool({ connectionString: process.env.DATABASE_URL, ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || "") ? false : { rejectUnauthorized: false } });

const problems = [];
function encode(value, where) {
  if (value === null || ["string", "boolean"].includes(typeof value)) return value;
  if (typeof value === "number") { if (!Number.isFinite(value)) problems.push(`${where}: non-finite number`); return Number.isFinite(value) ? value : null; }
  if (value instanceof Timestamp) return { __ts: value.toDate().toISOString() };
  if (value instanceof Date) return { __ts: value.toISOString() };
  if (value instanceof DocumentReference) return { __ref: value.path };
  if (value instanceof Uint8Array) return { __bytes: Buffer.from(value).toString("base64") };
  if (value instanceof GeoPoint) { problems.push(`${where}: unsupported type`); return null; }
  if (Array.isArray(value)) return value.map((v, i) => encode(v, `${where}[${i}]`));
  if (typeof value === "object") {
    if ("__ts" in value || "__ref" in value) problems.push(`${where}: reserved key`);
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encode(v, `${where}.${k}`)]));
  }
  problems.push(`${where}: ${typeof value}`);
  return null;
}
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((y) => [y, x[y]])) : x));

async function* readCollection(col) {
  let last = null;
  for (;;) {
    let q = col.orderBy("__name__").limit(500);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    for (const d of snap.docs) yield d;
    if (snap.size < 500) return;
    last = snap.docs[snap.size - 1];
  }
}

async function* everything(db) {
  for (const col of await db.listCollections()) {
    for await (const d of readCollection(col)) {
      yield d;
      for (const sub of SUBCOLLECTIONS[col.id] || []) for await (const s of readCollection(d.ref.collection(sub))) yield s;
    }
  }
}

async function ensureSchema(pool) {
  // Production connects as a role that cannot own tables, so create them only when missing.
  const { rows } = await pool.query(`SELECT to_regclass('app.docs') AS docs, to_regclass('app.settings') AS settings`);
  if (rows[0].docs && rows[0].settings) return;
  const sql = /SCHEMA_SQL = `([\s\S]*?)`;/.exec(fs.readFileSync(path.join(__dirname, "..", "src/lib/db/pgStore.ts"), "utf8"))[1];
  await pool.query(sql);
}

async function count(db) {
  let total = 0;
  for (const col of await db.listCollections()) { const n = (await col.count().get()).data().count; total += n; console.log(col.id.padEnd(32), n); }
  console.log("TOTAL top-level documents:", total, "(+ subcollections", Object.entries(SUBCOLLECTIONS).map(([c, s]) => `${c}/${s}`).join(", "), ")");
}

/** Copy (or, for `verify`, only read) everything, then compare every Postgres row with what Firestore returned. */
async function transfer(db, pool, write) {
  await ensureSchema(pool);
  const counts = {};
  const read = new Map();
  const pending = [];
  const flush = async () => {
    if (!pending.length) return;
    const rows = pending.splice(0);
    const values = [], params = [];
    rows.forEach((row, i) => {
      const b = i * 6;
      values.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}::jsonb, $${b + 4}::json, $${b + 5}, $${b + 6})`);
      params.push(...row);
    });
    await pool.query(`INSERT INTO app.docs (path, parent, id, data, doc, create_time, update_time) VALUES ${values.join(",")}
      ON CONFLICT (path) DO UPDATE SET data = EXCLUDED.data, doc = EXCLUDED.doc, create_time = EXCLUDED.create_time, update_time = EXCLUDED.update_time`, params);
  };
  for await (const d of everything(db)) {
    const parent = d.ref.parent.path;
    const key = parent.includes("/") ? `${parent.split("/")[0]}/*/${d.ref.parent.id}` : parent;
    counts[key] = (counts[key] || 0) + 1;
    const data = encode(d.data(), d.ref.path);
    read.set(d.ref.path, stable(data));
    if (write) {
      pending.push([d.ref.path, parent, d.id, JSON.stringify(data), d.createTime.toDate(), d.updateTime.toDate()]);
      if (pending.length >= 200) await flush();
    }
    if (read.size % 1000 === 0) console.log("…", read.size);
  }
  await flush();
  const { rows } = await pool.query(`SELECT path, data FROM app.docs`);
  const inPg = new Map(rows.map((row) => [row.path, stable(row.data)]));
  let mismatched = 0;
  const mismatchedPaths = [];
  for (const [p, json] of read) if (inPg.get(p) !== json) { mismatched++; if (mismatchedPaths.length < 20) mismatchedPaths.push(p); }
  const onlyInPostgres = rows.filter((row) => !read.has(row.path)).map((row) => row.path);
  return { read: read.size, inPostgres: rows.length, onlyInPostgres: onlyInPostgres.length, onlyInPostgresSample: onlyInPostgres.slice(0, 20), mismatched, mismatchedPaths, problems: problems.slice(0, 50), counts };
}

function report(result) {
  console.log(JSON.stringify(result.counts, null, 1));
  console.log(`documents read: ${result.read} | in postgres: ${result.inPostgres} | only in postgres: ${result.onlyInPostgres} | mismatched: ${result.mismatched}`);
  result.mismatchedPaths.forEach((p) => console.log("MISMATCH", p));
  if (result.problems.length) { console.log("VALUE PROBLEMS:", result.problems.length); result.problems.forEach((p) => console.log("  ", p)); }
}

// `auto` runs after `next build`: it copies once when store.json's migrateOnBuild holds a
// token not yet recorded as done, writes the result to app.settings, and never fails the build.
async function auto() {
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "src/lib/db/store.json"), "utf8"));
  const token = config.migrateOnBuild;
  // Any build that has DATABASE_URL may run it: Vercel can promote a preview build to
  // production without building again. The token makes it happen once.
  if (!process.env.DATABASE_URL) { console.log("[db-move] skipped: no DATABASE_URL"); return; }
  const pool = pgPool();
  let migrated = false;
  try {
    await ensureSchema(pool);
    // Record that this build reached the database, so the connection can be checked from Supabase.
    await pool.query(`INSERT INTO app.settings (key, value, updated_at) VALUES ('lastBuildConnection', $1::jsonb, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify({ at: new Date().toISOString(), commit: process.env.VERCEL_GIT_COMMIT_SHA || null, env: process.env.VERCEL_ENV || null })]);
    if (!token) { console.log("[db-move] connection ok; no copy requested"); return; }
    const done = await pool.query(`SELECT value FROM app.settings WHERE key = 'migration'`);
    if (done.rows[0] && done.rows[0].value.token === token && done.rows[0].value.ok) { migrated = true; console.log("[db-move] already done for", token); return; }
    const started = new Date().toISOString();
    let result;
    try {
      const r = await transfer(firestore(), pool, true);
      result = { token, ok: r.read > 0 && !r.mismatched && !r.problems.length, started, finished: new Date().toISOString(), ...r };
      report(r);
    } catch (e) {
      result = { token, ok: false, started, finished: new Date().toISOString(), error: String((e && e.message) || e) };
    }
    await pool.query(`INSERT INTO app.settings (key, value, updated_at) VALUES ('migration', $1::jsonb, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(result)]);
    migrated = result.ok;
    console.log("[db-move]", result.ok ? "OK" : "FAILED", JSON.stringify({ read: result.read, mismatched: result.mismatched, error: result.error }));
  } catch (e) {
    // Show which host and user were tried (never the password) to make a wrong URL obvious.
    let target = "";
    try { const u = new URL(process.env.DATABASE_URL); target = ` (user ${decodeURIComponent(u.username)}, host ${u.hostname}:${u.port || 5432})`; } catch { target = " (DATABASE_URL is not a valid URL)"; }
    console.log("[db-move] could not run:", e.message + target);
  } finally {
    await pool.end().catch(() => {});
    // Never ship a deployment that serves Postgres before the data is there:
    // failing the build keeps the previous deployment live.
    if (config.active === "postgres" && !migrated) {
      console.error("[db-move] store.json says postgres but the copy is not complete: failing the build");
      process.exitCode = 1;
    }
  }
}

(async () => {
  const mode = process.argv[2];
  if (mode === "auto") return auto();
  if (!["count", "copy", "verify"].includes(mode)) throw new Error("mode: count | copy | verify | auto");
  const db = firestore();
  if (mode === "count") return count(db);
  const pool = pgPool();
  try {
    const result = await transfer(db, pool, mode === "copy");
    report(result);
    if (result.mismatched || result.problems.length) process.exitCode = 1;
  } finally { await pool.end(); }
})().catch((e) => { console.error("ERR", e.message); process.exit(process.argv[2] === "auto" ? 0 : 1); });
