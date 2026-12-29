import { describe, expect, it } from "vitest";
import { addDays, arabicDate, arabicTime, CERTIFICATE_TEMPLATE, certificateNumber, englishDate, englishText, firstWednesday, meetingStarted, parseMeetingPatch, pendingCertificates, plannedMeetings, riyadhToday } from "./model";

describe("meetings", () => {
  it("finds the first Wednesday", () => {
    expect(firstWednesday(2026, 12)).toBe("2026-12-02");
    expect(firstWednesday(2027, 1)).toBe("2027-01-06");
    expect(firstWednesday(2027, 9)).toBe("2027-09-01");
  });
  it("plans only meetings still ahead, across the year end", () => {
    expect(plannedMeetings("2026-12-15")).toEqual([{ id: "m_2027-01", date: "2027-01-06", title: "اللقاء الشهري للمشرفين | يناير 2027" }]);
    expect(plannedMeetings("2026-12-01").map((m) => m.id)).toEqual(["m_2026-12", "m_2027-01"]);
  });
  it("uses Riyadh time", () => {
    expect(riyadhToday(new Date("2026-12-15T21:30:00Z"))).toBe("2026-12-16");
    expect(meetingStarted({ date: "2026-12-16", time: "20:00" }, new Date("2026-12-16T16:59:00Z"))).toBe(false);
    expect(meetingStarted({ date: "2026-12-16", time: "20:00" }, new Date("2026-12-16T17:00:00Z"))).toBe(true);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("formats in Arabic and numbers certificates", () => {
    expect(arabicDate("2026-12-16")).toBe("الأربعاء، 16 ديسمبر 2026");
    expect(arabicTime("20:00")).toBe("8:00 مساءً");
    expect(certificateNumber("2026-12-16", 7)).toBe("SLK-MC-2026-12-007");
  });
  it("validates the admin form", () => {
    expect(parseMeetingPatch({ title: " لقاء ", date: "2026-12-16", time: "20:00" })).toEqual({ title: "لقاء", date: "2026-12-16", time: "20:00" });
    expect(parseMeetingPatch({ title: "x", date: "2026-02-30", time: "20:00" })).toBeNull();
    expect(parseMeetingPatch({ title: "x", date: "2026-12-16", time: "25:00" })).toBeNull();
    expect(parseMeetingPatch({ title: "", date: "2026-12-16", time: "20:00" })).toBeNull();
  });
  it("writes the certificate date and text in English only", () => {
    expect(englishDate("2026-07-08")).toBe("08 July 2026");
    expect(englishText("  Lama   Zarah ", 60)).toBe("Lama Zarah");
    expect(englishText("لمى زرعة", 60)).toBeNull();
    expect(englishText("Lama زرعة", 60)).toBeNull();
    expect(englishText("x".repeat(61), 60)).toBeNull();
  });
  it("finds the certificates still to be sent", () => {
    const m = { attendees: ["a", "b", "c", "gone"], presenterId: "b", certificateTitle: "Topic", date: "2026-12-16" };
    const names = new Map([["a", "A One"], ["b", "B Two"], ["c", "C Three"]]);
    const sent = (name: string, kind = "attendee") => ({ status: "issued", template: CERTIFICATE_TEMPLATE, kind, name, title: "Topic", date: "2026-12-16", emailedAt: "x" });
    expect(pendingCertificates(m, names, {})).toEqual(["a", "b", "c"]);
    const all = { a: sent("A One"), b: sent("B Two", "presenter"), c: sent("C Three") };
    expect(pendingCertificates(m, names, all)).toEqual([]);
    expect(pendingCertificates({ ...m, presenterId: "" }, names, all)).toEqual(["b"]);
    expect(pendingCertificates({ ...m, certificateTitle: "Other" }, names, all)).toEqual(["a", "b", "c"]);
    expect(pendingCertificates(m, names, { ...all, a: { ...sent("A One"), template: undefined } })).toEqual(["a"]); // earlier design
    expect(pendingCertificates(m, names, { ...all, c: { ...sent("C Three"), emailedAt: undefined } })).toEqual(["c"]); // email failed
    expect(pendingCertificates(m, names, { ...all, a: { ...sent("A One"), status: "revoked" } })).toEqual(["a"]);
  });
});
