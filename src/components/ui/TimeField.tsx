"use client";

import { useEffect, useState } from "react";
import { from12, hour12, isTime, periodOf, type Clock, type Period } from "@/lib/time/clock";

const KEY = "sulukera-clock";
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const pad = (n: number) => String(n).padStart(2, "0");

/** The person's choice of 12 or 24 hours, remembered in this browser. */
export function useClock(): [Clock, (clock: Clock) => void] {
  const [clock, setClock] = useState<Clock>("12");
  useEffect(() => {
    try { if (localStorage.getItem(KEY) === "24") setClock("24"); } catch { /* storage blocked */ }
  }, []);
  return [clock, (next) => {
    setClock(next);
    try { localStorage.setItem(KEY, next); } catch { /* storage blocked */ }
  }];
}

export function ClockToggle({ clock, onChange }: { clock: Clock; onChange: (clock: Clock) => void }) {
  return (
    <div role="group" aria-label="نظام الوقت" style={{ display: "inline-flex", border: "1px solid #d8dfeb", borderRadius: 9, overflow: "hidden" }}>
      {(["12", "24"] as const).map((value) => (
        <button key={value} type="button" aria-pressed={clock === value} onClick={() => onChange(value)}
          style={{ border: 0, padding: "8px 14px", font: "inherit", fontSize: 12, cursor: "pointer", background: clock === value ? "#0d40fc" : "#fff", color: clock === value ? "#fff" : "#475569" }}>
          {value} ساعة
        </button>
      ))}
    </div>
  );
}

/** Hour and minute lists (plus صباحًا / مساءً in 12-hour mode). Reads and returns HH:MM. */
export function TimeField({ label, value, onChange, clock }: { label: string; value: string; onChange: (value: string) => void; clock: Clock }) {
  // Kept so that choosing صباحًا or مساءً before the hour is not lost.
  const [draftPeriod, setDraftPeriod] = useState<Period>("am");
  const set = isTime(value);
  const minute = set ? Number(value.slice(3)) : 0;
  const period = set ? periodOf(value) : draftPeriod;
  const hour = !set ? "" : clock === "24" ? Number(value.slice(0, 2)) : hour12(value);
  const pickHour = (text: string) => {
    if (text === "") return onChange("");
    onChange(clock === "24" ? `${pad(Number(text))}:${pad(minute)}` : from12(Number(text), minute, period));
  };
  const pickPeriod = (next: Period) => {
    setDraftPeriod(next);
    if (set) onChange(from12(hour12(value), minute, next));
  };
  return (
    <div className="field" role="group" aria-label={label}>
      <label>{label}</label>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <div dir="ltr" style={{ display: "flex", gap: 6, alignItems: "center", flex: 2 }}>
          <select aria-label={`${label}، الساعة`} value={hour} onChange={(e) => pickHour(e.target.value)}>
            <option value="">--</option>
            {(clock === "24" ? range(0, 23) : [12, ...range(1, 11)]).map((h) => <option key={h} value={h}>{clock === "24" ? pad(h) : h}</option>)}
          </select>
          <b aria-hidden>:</b>
          <select aria-label={`${label}، الدقيقة`} value={minute} disabled={!set} onChange={(e) => onChange(`${value.slice(0, 2)}:${pad(Number(e.target.value))}`)}>
            {range(0, 59).map((m) => <option key={m} value={m}>{pad(m)}</option>)}
          </select>
        </div>
        {clock === "12" && (
          <select aria-label={`${label}، صباحًا أو مساءً`} style={{ flex: 1, minWidth: 84 }} value={period} onChange={(e) => pickPeriod(e.target.value as Period)}>
            <option value="am">صباحًا</option>
            <option value="pm">مساءً</option>
          </select>
        )}
      </div>
    </div>
  );
}
