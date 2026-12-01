// Copy every Firestore document into the Postgres document store (app.docs) and verify the copy.
//
//   node scripts/firestore-to-postgres.cjs count    documents per collection (cheap: aggregation)
//   node scripts/firestore-to-postgres.cjs copy     copy everything, then verify
//   node scripts/firestore-to-postgres.cjs verify   compare Postgres with a fresh Firestore read
//
// Firestore: FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY(_BASE64),
// or FIRESTORE_EMULATOR_HOST. Postgres: DATABASE_URL (a direct or session connection).
// Each Firestore document costs one read; `copy` reads each document once.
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

const problems = [];
function encode(value, where) {
  if (value === null || ["string", "boolean"].includes(typeof value)) return value;
  if (typeof value === "number") { if (!Number.isFinite(value)) problems.push(`${where}: non-finite number`); return Number.isFinite(value) ? value : null; }
  if (value instanceof Timestamp) return { __ts: value.toDate().toISOString() };
  if (value instanceof Date) return { __ts: value.toISOString() };
  if (value instanceof DocumentReference) return { __ref: value.path };
  if (value instanceof GeoPoint || Buffer.isBuffer(value) || value instanceof Uint8Array) { problems.push(`${where}: unsupported type`); return null; }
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

(async () => {
  const mode = process.argv[2];
  if (!["count", "copy", "verify"].includes(mode)) throw new Error("mode: count | copy | verify");
  const db = firestore();
  if (mode === "count") {
    let total = 0;
    for (const col of await db.listCollections()) { const n = (await col.count().get()).data().count; total += n; console.log(col.id.padEnd(32), n); }
    console.log("TOTAL top-level documents:", total, "(+ subcollections:", Object.entries(SUBCOLLECTIONS).map(([c, s]) => `${c}/${s}`).join(", "), ")");
    return;
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || "") ? false : { rejectUnauthorized: false } });
  // The schema lives with the store; read it from there so the two never drift.
  const SCHEMA_SQL = /SCHEMA_SQL = `([\s\S]*?)`;/.exec(require("fs").readFileSync(path.join(__dirname, "..", "src/lib/db/pgStore.ts"), "utf8"))[1];
  await pool.query(SCHEMA_SQL);
  const counts = {};
  const seen = new Set();
  let n = 0, mismatched = 0;
  const pending = [];
  const flush = async () => {
    if (!pending.length) return;
    const rows = pending.splice(0);
    const v = [], p = [];
    rows.forEach((row, i) => { v.push(`($${i * 6 + 1}, $${i * 6 + 2}, $${i * 6 + 3}, $${i * 6 + 4}::jsonb, $${i * 6 + 4}::json, $${i * 6 + 5}, $${i * 6 + 6})`); p.push(...row); });
    await pool.query(`INSERT INTO app.docs (path, parent, id, data, doc, create_time, update_time) VALUES ${v.join(",")}
      ON CONFLICT (path) DO UPDATE SET data = EXCLUDED.data, doc = EXCLUDED.doc, create_time = EXCLUDED.create_time, update_time = EXCLUDED.update_time`, p);
  };
  for await (const d of everything(db)) {
    const parent = d.ref.parent.path;
    const top = d.ref.path.split("/")[0];
    counts[parent.includes("/") ? `${top}/*/${d.ref.parent.id}` : parent] = (counts[parent.includes("/") ? `${top}/*/${d.ref.parent.id}` : parent] || 0) + 1;
    seen.add(d.ref.path);
    const data = encode(d.data(), d.ref.path);
    n++;
    if (mode === "copy") {
      pending.push([d.ref.path, parent, d.id, JSON.stringify(data), d.createTime.toDate(), d.updateTime.toDate()]);
      if (pending.length >= 200) await flush();
    } else {
      const { rows } = await pool.query(`SELECT data FROM app.docs WHERE path = $1`, [d.ref.path]);
      if (!rows.length || stable(rows[0].data) !== stable(data)) { mismatched++; if (mismatched <= 20) console.log("MISMATCH", d.ref.path); }
    }
    if (n % 1000 === 0) console.log("…", n);
  }
  await flush();
  const { rows } = await pool.query(`SELECT path FROM app.docs`);
  const extra = rows.filter((x) => !seen.has(x.path)).map((x) => x.path);
  console.log(JSON.stringify(counts, null, 1));
  console.log(`documents read: ${n} | in postgres: ${rows.length} | only in postgres: ${extra.length}${extra.length ? " e.g. " + extra.slice(0, 5).join(", ") : ""} | mismatched: ${mismatched}`);
  if (problems.length) { console.log("VALUE PROBLEMS:", problems.length); problems.slice(0, 20).forEach((p) => console.log("  ", p)); }
  await pool.end();
  if (mismatched || problems.length) process.exitCode = 1;
})().catch((e) => { console.error("ERR", e.message); process.exit(1); });
