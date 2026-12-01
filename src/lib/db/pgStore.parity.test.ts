/**
 * Parity check: the same operations against the Firestore emulator and the
 * Postgres store must give the same results. Runs only when both are available:
 *   FIRESTORE_EMULATOR_HOST=localhost:8080 PG_TEST_URL=postgres://... npx vitest run src/lib/db
 */
import { describe, expect, it, beforeAll } from "vitest";
import { initializeApp } from "firebase-admin/app";
import { FieldPath, FieldValue, Timestamp, getFirestore } from "firebase-admin/firestore";
import { Pool } from "pg";
import { PgStore, SCHEMA_SQL } from "./pgStore";

const enabled = !!process.env.FIRESTORE_EMULATOR_HOST && !!process.env.PG_TEST_URL;

type Store = any;
const norm = (v: unknown): unknown => {
  if (v instanceof Timestamp) return { ts: v.toDate().toISOString() };
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === "object") {
    if (typeof (v as { path?: unknown }).path === "string" && typeof (v as { id?: unknown }).id === "string" && "firestore" in (v as object)) return { ref: (v as { path: string }).path };
    return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, norm(x)]));
  }
  return v;
};
const docs = (snap: { docs: { id: string; data(): unknown }[] }) => snap.docs.map((d) => [d.id, norm(d.data())]);
const ids = (snap: { docs: { id: string }[] }) => snap.docs.map((d) => d.id);
const errCode = async (p: Promise<unknown> | (() => Promise<unknown>)) => {
  try { await (typeof p === "function" ? p() : p); return "ok"; } catch (e) { return (e as { code?: unknown }).code ?? "threw"; }
};

describe.skipIf(!enabled)("pgStore matches Firestore", () => {
  let fs: Store, pg: Store;
  const run = async <T>(fn: (db: Store, ns: string) => Promise<T>) => {
    const ns = `t${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const [a, b] = await Promise.all([fn(fs, ns), fn(pg, ns)]);
    return [a, b] as const;
  };

  beforeAll(async () => {
    fs = getFirestore(initializeApp({ projectId: "demo-super" }, "parity"));
    const pool = new Pool({ connectionString: process.env.PG_TEST_URL });
    await pool.query(SCHEMA_SQL);
    pg = new PgStore(pool);
  });

  it("writes: set, merge, update paths, sentinels, create/update errors", async () => {
    const [a, b] = await run(async (db, ns) => {
      const ref = db.collection(ns).doc("x");
      const out: unknown[] = [];
      await ref.set({ a: 1, m: { p: 1, q: { r: 1 } }, arr: [1, 2], keep: "k", when: Timestamp.fromDate(new Date("2026-01-02T03:04:05.006Z")), d: new Date("2025-05-05T00:00:00Z") });
      await ref.set({ m: { q: { s: 2 } }, b: true }, { merge: true });
      out.push(norm((await ref.get()).data()));
      await ref.update({ "m.p": 5, a: FieldValue.increment(2), arr: FieldValue.arrayUnion(2, 3), keep: FieldValue.delete(), newMap: { z: 1 } });
      await ref.update(new FieldPath("odd.key"), "v", "n", FieldValue.increment(1.5));
      out.push(norm((await ref.get()).data()));
      await ref.update({ arr: FieldValue.arrayRemove(1) });
      await ref.set({ replaced: true });
      out.push(norm((await ref.get()).data()));
      out.push(await errCode(ref.create({ x: 1 })));
      out.push(await errCode(db.collection(ns).doc("missing").update({ x: 1 })));
      out.push(await errCode(db.collection(ns).doc("missing").delete()));
      await ref.update({ stamp: FieldValue.serverTimestamp() });
      out.push((await ref.get()).data().stamp instanceof Timestamp);
      out.push(await errCode(() => ref.set({ bad: undefined })));
      return out;
    });
    expect(b).toEqual(a);
  });

  it("queries: filters, ordering, limits, projection, counts, cursors", async () => {
    const [a, b] = await run(async (db, ns) => {
      const col = db.collection(ns);
      const rows: Record<string, unknown>[] = [
        { n: 3, s: "b", tag: ["x", "y"], st: "active", u: { sup: 2 }, at: "2026-01-03T00:00:00.000Z", ts: Timestamp.fromDate(new Date("2026-01-03T00:00:00Z")), f: true },
        { n: 1, s: "a", tag: ["y"], st: "completed", u: { sup: 0 }, at: "2026-01-01T00:00:00.000Z", ts: Timestamp.fromDate(new Date("2026-01-01T00:00:00Z")), f: false },
        { n: 2.5, s: "B", tag: [], st: "active", u: { sup: 5 }, at: "2026-01-02T00:00:00.000Z", nul: null },
        { n: "7", s: "c", st: "paused" },
        { s: "ب", st: "active", tag: ["x"], u: { sup: 1 } },
        { n: 10, s: "a", st: "active", obj: { k: [1, 2] } },
      ];
      await Promise.all(rows.map((r, i) => col.doc(`d${i}`).set(r)));
      await col.doc("d0").collection("sub").doc("s1").set({ v: 1 });
      const q = async (query: { get(): Promise<any> }) => docs(await query.get());
      const out: unknown[] = [];
      out.push(await q(col));
      out.push(ids(await col.where("st", "==", "active").get()));
      out.push(ids(await col.where("st", "in", ["paused", "completed"]).get()));
      out.push(ids(await col.where("tag", "array-contains", "x").get()));
      out.push(ids(await col.where("n", ">", 1).get()));
      out.push(ids(await col.where("n", ">=", 2.5).where("n", "<=", 10).get()));
      out.push(ids(await col.where("s", "<", "b").get()));
      out.push(ids(await col.where("u.sup", ">", 0).get()));
      out.push(ids(await col.where("at", ">", "2026-01-01T00:00:00.000Z").orderBy("at", "desc").limit(1).get()));
      out.push(ids(await col.where("ts", ">=", Timestamp.fromDate(new Date("2026-01-02T00:00:00Z"))).get()));
      out.push(ids(await col.where("f", "==", false).get()));
      out.push(ids(await col.where("nul", "==", null).get()));
      out.push(ids(await col.where("obj", "==", { k: [1, 2] }).get()));
      out.push(ids(await col.where("tag", "==", ["y"]).get()));
      out.push(ids(await col.orderBy("n").get()));
      out.push(ids(await col.orderBy("n", "desc").limit(3).get()));
      out.push(ids(await col.orderBy("s").get()));
      out.push(ids(await col.where("st", "==", "active").orderBy("n", "desc").get()));
      out.push(await q(col.where("st", "==", "active").select("s", "u.sup")));
      out.push((await col.where("st", "==", "active").count().get()).data().count);
      out.push((await col.count().get()).data().count);
      const first = await col.orderBy("n").limit(2).get();
      out.push(ids(await col.orderBy("n").startAfter(first.docs[1]).limit(2).get()));
      out.push(ids(await col.limit(2).get()));
      out.push(await q(col.doc("d0").collection("sub")));
      const all = await db.getAll(col.doc("d1"), col.doc("nope"), col.doc("d0"));
      out.push(all.map((s: { id: string; exists: boolean }) => [s.id, s.exists]));
      const one = await col.doc("d0").get();
      out.push([one.exists, one.id, one.ref.path === `${ns}/d0`, norm(one.get("u.sup")), one.ref.parent.id === ns]);
      return out;
    });
    expect(b).toEqual(a);
  });

  it("batches and transactions", async () => {
    const [a, b] = await run(async (db, ns) => {
      const col = db.collection(ns);
      const batch = db.batch();
      batch.set(col.doc("c"), { n: 0 });
      batch.create(col.doc("e"), { v: 1 });
      batch.update(col.doc("c"), { n: FieldValue.increment(1) });
      await batch.commit();
      const failed = db.batch();
      failed.set(col.doc("f"), { v: 1 });
      failed.create(col.doc("e"), { v: 2 });
      const failCode = await errCode(failed.commit());
      const fExists = (await col.doc("f").get()).exists;
      await Promise.all(Array.from({ length: 8 }, () => db.runTransaction(async (tx: any) => {
        const snap = await tx.get(col.doc("c"));
        tx.update(col.doc("c"), { n: snap.data().n + 1 });
      })));
      const result = await db.runTransaction(async (tx: any) => {
        const q = await tx.get(col.where("v", "==", 1));
        tx.set(col.doc("g"), { seen: q.size });
        return "done";
      });
      const thrown = await errCode(db.runTransaction(async (tx: any) => { tx.set(col.doc("h"), { v: 1 }); throw Object.assign(new Error("x"), { code: "MINE" }); }));
      return [failCode, fExists, (await col.doc("c").get()).data(), result, (await col.doc("g").get()).data(), thrown, (await col.doc("h").get()).exists];
    });
    expect(b).toEqual(a);
  }, 60000);
});
