export type Clock = "12" | "24";
export type Period = "am" | "pm";

/** Times are always stored as 24-hour HH:MM; only what the person sees and picks changes. */
export const isTime = (value: unknown): value is string => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value ?? ""));
const pad = (n: number) => String(n).padStart(2, "0");

export const periodOf = (time: string): Period => (Number(time.slice(0, 2)) >= 12 ? "pm" : "am");
export const hour12 = (time: string) => Number(time.slice(0, 2)) % 12 || 12;
export const from12 = (hour: number, minute: number, period: Period) =>
  `${pad((hour % 12) + (period === "pm" ? 12 : 0))}:${pad(minute)}`;

export function formatClock(time: string | undefined, clock: Clock) {
  if (!isTime(time)) return time || "";
  return clock === "24" ? time : `${hour12(time)}:${time.slice(3)} ${periodOf(time) === "am" ? "ص" : "م"}`;
}
