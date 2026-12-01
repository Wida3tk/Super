import "server-only";

/**
 * Lets a page cache Firestore query results with `unstable_cache`, which needs
 * plain JSON: `toPlain` flattens snapshots (Timestamps become ISO strings) and
 * `fromPlain` gives back objects with the same `.docs[].data()` /
 * `.data().count` shape, so page code reading them does not change.
 */
type PlainDocs = { docs: { id: string; data: Record<string, unknown> }[] };
type PlainCount = { count: number };
export type Plain = PlainDocs | PlainCount | null;

type DocsLike = { docs: { id: string; data(): Record<string, any> }[] };
type CountLike = { data(): { count: number } };

function clean(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  const maybe = value as { toDate?: () => Date };
  if (typeof maybe.toDate === "function") return maybe.toDate().toISOString();
  if (Array.isArray(value)) return value.map(clean);
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, clean(v)]));
}

export function toPlain(snap: DocsLike | CountLike | null): Plain {
  if (!snap) return null;
  if ("docs" in snap) return { docs: snap.docs.map((d) => ({ id: d.id, data: clean(d.data()) as Record<string, unknown> })) };
  return { count: Number(snap.data().count || 0) };
}

export function docsOf(plain: Plain) {
  const docs = plain && "docs" in plain ? plain.docs : [];
  return { docs: docs.map((d) => ({ id: d.id, data: () => d.data as Record<string, any> })), size: docs.length, empty: docs.length === 0 };
}

export function countOf(plain: Plain) {
  const count = plain && "count" in plain ? plain.count : 0;
  return { data: () => ({ count }) };
}
