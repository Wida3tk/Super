import { describe, expect, it } from "vitest";
import { addDays, buildCalendarEvents, calendarWindow, monthGrid, weekStart } from "./supervisorCalendar";

const src = {
  bookings: [
    { id: "b1", date: "2026-12-14", time: "10:00", studentName: "ريم", status: "confirmed", meetingStatus: "pending", meetLink: "https://meet" },
    { id: "b2", date: "2026-12-14", time: "11:00", studentName: "سارة", status: "confirmed", bookingType: "consultation" },
    { id: "b3", date: "2026-12-15", time: "11:00", studentName: "نورة", status: "cancelled" },
    { id: "b4", date: "2026-12-16", time: "09:00", studentName: "هند", status: "confirmed", meetingStatus: "missed" },
    { id: "out", date: "2027-02-01", time: "09:00", studentName: "خارج", status: "confirmed" },
  ],
  availability: [
    { id: "a1", date: "2026-12-14", time: "12:00", isBooked: false },
    { id: "a2", date: "2026-12-14", time: "10:00", isBooked: true },
    { id: "bad", date: "14-12-2026", time: "12:00", isBooked: false },
  ],
  appointments: [
    { id: "s1", date: "2026-12-14", time: "16:00", duration: 1.5, traineeName: "ريم أحمد", status: "scheduled" },
    { id: "s2", date: "2026-12-13", time: "16:00", duration: 1, traineeName: "فهد", status: "completed" },
  ],
  sessionSlots: [
    { id: "o1", date: "2026-12-14", time: "18:00", duration: 1, status: "open" },
    { id: "o2", date: "2026-12-14", time: "19:00", duration: 1, status: "booked" },
  ],
};

describe("buildCalendarEvents", () => {
  const events = buildCalendarEvents(src, "2026-12-13", "2026-12-19");
  it("merges every source in time order and drops what is out of range or malformed", () => {
    expect(events.map((e) => e.id)).toEqual(["s2", "b1", "b2", "a1", "s1", "o1", "b3", "b4"]);
  });
  it("labels kinds and states", () => {
    const by = Object.fromEntries(events.map((e) => [e.id, e]));
    expect(by.b1).toMatchObject({ kind: "interview", state: "upcoming", duration: 0.5, meetLink: "https://meet" });
    expect(by.b2.kind).toBe("consultation");
    expect(by.b3.state).toBe("cancelled");
    expect(by.b4.state).toBe("missed");
    expect(by.a1).toMatchObject({ kind: "interview_slot", state: "open" });
    expect(by.s1).toMatchObject({ kind: "session", state: "upcoming", duration: 1.5, title: "ريم أحمد" });
    expect(by.s2.state).toBe("completed");
    expect(by.o1.kind).toBe("session_slot");
  });
  it("hides booked slots, since their booking or session is shown instead", () => {
    expect(events.some((e) => e.id === "a2" || e.id === "o2")).toBe(false);
  });
});

describe("calendar dates", () => {
  it("validates the window", () => {
    expect(calendarWindow("2026-12-01", "2026-12-31")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(calendarWindow("2026-12-31", "2026-12-01")).toBeNull();
    expect(calendarWindow("2026-01-01", "2026-06-01")).toBeNull();
    expect(calendarWindow("x", "2026-12-01")).toBeNull();
  });
  it("starts weeks on Sunday and builds a six-week month grid", () => {
    expect(weekStart("2026-12-17")).toBe("2026-12-13");
    expect(weekStart("2026-12-13")).toBe("2026-12-13");
    const grid = monthGrid("2026-12-17");
    expect(grid).toHaveLength(42);
    expect(grid[0]).toBe("2026-11-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});
