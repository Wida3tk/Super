import { expect, it } from "vitest";
import { newWork } from "./newWork";

const row = (n: number, date: string, startTime: string, endTime: string, duration: number, activityType = "direct") => ({ n, date, startTime, endTime, duration, activityType });
const id = (r: { n: number }) => `row_${r.n}`;
const a = row(1, "2026-12-01", "07:00", "13:00", 6);
const saved = (r: ReturnType<typeof row>, rowId = "platform") => ({ ...r, id: rowId });
const reasons = (plan: ReturnType<typeof newWork>) => plan.skipped.map((item) => item.reason);

it("adds a new session and leaves a known one", () => {
  expect(newWork([a, row(2, "2026-12-02", "07:00", "13:00", 6)], [saved(a, id(a))], id)).toMatchObject({ add: [{ n: 2 }], recorded: 1, hours: 6, skipped: [] });
});
it("does not add a session again when its type changed in the file", () => {
  const plan = newWork([a], [saved({ ...a, activityType: "indirect" })], id);
  expect(plan.add).toEqual([]);
  expect(reasons(plan)).toEqual(["type"]);
});
it("does not add a session again when its time changed, or it was typed on the platform", () => {
  expect(reasons(newWork([{ ...a, endTime: "12:00", duration: 5 }], [saved(a)], id))).toEqual(["overlap"]);
  expect(newWork([a], [saved(a)], id)).toMatchObject({ add: [], recorded: 1, skipped: [] });
});
it("adds a session written twice once, and two separate sessions on one day", () => {
  const twice = newWork([a, { ...a, n: 2 }], [], id);
  expect(twice.add).toHaveLength(1);
  expect(reasons(twice)).toEqual(["repeat"]);
  expect(newWork([a, row(2, a.date, "13:00", "15:00", 2)], [], id).add).toHaveLength(2);
});
it("matches sessions without times by date and duration", () => {
  expect(newWork([{ ...a, startTime: "", endTime: "" }], [saved(a)], id).recorded).toBe(1);
  expect(newWork([row(2, a.date, "", "", 2)], [saved(a)], id).add).toHaveLength(1);
});
it("ignores supervision on both sides", () => {
  const supervision = { ...a, activityType: "supervision_direct" };
  expect(newWork([supervision], [], id).add).toEqual([]);
  expect(newWork([a], [saved(supervision)], id).add).toHaveLength(1);
});
