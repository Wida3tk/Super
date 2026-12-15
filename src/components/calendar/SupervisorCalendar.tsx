"use client";

import "@/styles/supervisor-calendar.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addAvailability } from "@/lib/actions/supervisorActions";
import {
  addDays, hhmm, KIND_LABEL, minutesOf, monthGrid, monthStart, STATE_LABEL, weekStart,
  type CalendarEvent, type CalendarKind,
} from "@/lib/calendar/supervisorCalendar";
import { DURATIONS, arabicDate, durationLabel, endTime, riyadhNow, startsAfterNow, timeLabel } from "@/lib/supervisionBooking/model";

type View = "day" | "week" | "month";
type Draft = { date: string; from: number; to: number };
const HOUR_PX = 52;
const SNAP = 30;
const KINDS: CalendarKind[] = ["interview", "consultation", "interview_slot", "session", "session_slot", "meeting"];
const DAY_NAMES = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

const fmt = (opts: Intl.DateTimeFormatOptions, d: string) =>
  new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { ...opts, timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

function rangeOf(view: View, anchor: string) {
  if (view === "day") return { from: anchor, to: anchor };
  if (view === "week") { const s = weekStart(anchor); return { from: s, to: addDays(s, 6) }; }
  const g = monthGrid(anchor); return { from: g[0], to: g[41] };
}

function titleOf(view: View, anchor: string) {
  if (view === "day") return arabicDate(anchor);
  if (view === "month") return fmt({ month: "long", year: "numeric" }, anchor);
  const s = weekStart(anchor), e = addDays(s, 6);
  return s.slice(0, 7) === e.slice(0, 7)
    ? `${fmt({ day: "numeric" }, s)} – ${fmt({ day: "numeric", month: "long", year: "numeric" }, e)}`
    : `${fmt({ day: "numeric", month: "long" }, s)} – ${fmt({ day: "numeric", month: "long", year: "numeric" }, e)}`;
}

/** Side-by-side lanes for events that overlap in time on the same day. */
function layout(events: CalendarEvent[]) {
  const sorted = [...events].sort((a, b) => minutesOf(a.time) - minutesOf(b.time) || b.duration - a.duration);
  const placed: { e: CalendarEvent; lane: number; lanes: number }[] = [];
  let cluster: typeof placed = [];
  let clusterEnd = -1;
  const close = () => { const n = Math.max(...cluster.map((c) => c.lane)) + 1; cluster.forEach((c) => (c.lanes = n)); cluster = []; };
  for (const e of sorted) {
    const start = minutesOf(e.time), end = start + e.duration * 60;
    if (cluster.length && start >= clusterEnd) close();
    const busy = new Set(cluster.filter((c) => minutesOf(c.e.time) + c.e.duration * 60 > start).map((c) => c.lane));
    let lane = 0; while (busy.has(lane)) lane++;
    const item = { e, lane, lanes: 1 };
    cluster.push(item); placed.push(item);
    clusterEnd = Math.max(clusterEnd, end);
  }
  if (cluster.length) close();
  return placed;
}

export default function SupervisorCalendar({ supervisorId, onOpenSection }: { supervisorId: string; onOpenSection?: (section: "bookings" | "scheduling" | "meetings") => void }) {
  const today = riyadhNow().date;
  const [view, setView] = useState<View>("week");
  const [anchor, setAnchor] = useState(today);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [consultant, setConsultant] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [hidden, setHidden] = useState<Set<CalendarKind>>(new Set());
  const [showCancelled, setShowCancelled] = useState(false);
  const [selected, setSelected] = useState<CalendarEvent | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [now, setNow] = useState(riyadhNow());

  useEffect(() => { if (window.innerWidth < 720) setView("day"); }, []);
  useEffect(() => { const t = setInterval(() => setNow(riyadhNow()), 60000); return () => clearInterval(t); }, []);

  const range = useMemo(() => rangeOf(view, anchor), [view, anchor]);
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const r = await fetch(`/api/supervisor/calendar?from=${range.from}&to=${range.to}`);
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "");
      setEvents(data.events || []); setConsultant(!!data.consultant);
    } catch { setError("تعذّر تحميل التقويم. حاول مرة ثانية."); }
    setLoading(false);
  }, [range.from, range.to]);
  useEffect(() => { load(); }, [load]);

  const label = (k: CalendarKind) => (consultant && k === "interview_slot" ? "موعد متاح للاستشارات" : KIND_LABEL[k]);
  const visible = events.filter((e) => !hidden.has(e.kind) && (showCancelled || e.state !== "cancelled"));
  const counts = KINDS.reduce((acc, k) => ({ ...acc, [k]: events.filter((e) => e.kind === k && e.state !== "cancelled").length }), {} as Record<CalendarKind, number>);
  const step = (n: number) => setAnchor(view === "day" ? addDays(anchor, n) : view === "week" ? addDays(anchor, 7 * n) : monthStart(addDays(monthStart(anchor), n > 0 ? 40 : -1)));
  const toggleKind = (k: CalendarKind) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  const days = view === "day" ? [anchor] : view === "week" ? Array.from({ length: 7 }, (_, i) => addDays(range.from, i)) : [];
  const timed = visible.filter((e) => days.includes(e.date));
  const startHour = Math.min(8, ...timed.map((e) => Math.floor(minutesOf(e.time) / 60)));
  const endHour = Math.max(22, ...timed.map((e) => Math.ceil((minutesOf(e.time) + e.duration * 60) / 60)));
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);

  return (
    <div className="cal" dir="rtl">
      <div className="cal-bar">
        <div className="cal-nav">
          <button type="button" onClick={() => step(-1)} aria-label="السابق">→</button>
          <button type="button" className="cal-today" onClick={() => setAnchor(today)}>اليوم</button>
          <button type="button" onClick={() => step(1)} aria-label="التالي">←</button>
          <h3>{titleOf(view, anchor)}</h3>
          {loading && <span className="cal-loading">جارٍ التحميل…</span>}
        </div>
        <div className="cal-views" role="group" aria-label="طريقة العرض">
          {(["day", "week", "month"] as View[]).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>{v === "day" ? "يوم" : v === "week" ? "أسبوع" : "شهر"}</button>
          ))}
        </div>
      </div>

      <div className="cal-legend">
        {KINDS.filter((k) => counts[k] > 0 || (k !== "meeting" && (consultant ? k !== "interview" : k !== "consultation"))).map((k) => (
          <button key={k} type="button" className={`cal-chip k-${k}`} aria-pressed={!hidden.has(k)} onClick={() => toggleKind(k)}>
            <i />{label(k)}<b>{counts[k]}</b>
          </button>
        ))}
        <label className="cal-check"><input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} /> إظهار الملغاة</label>
      </div>
      {error && <div className="cal-error">{error} <button type="button" onClick={load}>إعادة المحاولة</button></div>}

      {view === "month" ? (
        <MonthView anchor={anchor} today={today} events={visible} label={label} onDay={(d) => { setAnchor(d); setView("day"); }} onEvent={setSelected} />
      ) : (
        <div className="cal-grid-wrap">
          <div className="cal-grid" style={{ gridTemplateColumns: `56px repeat(${days.length}, minmax(${view === "day" ? 0 : 92}px, 1fr))` }}>
            <div className="cal-corner" />
            {days.map((d) => (
              <div key={d} className={`cal-dayhead${d === today ? " is-today" : ""}`}>
                <span>{DAY_NAMES[new Date(`${d}T00:00:00Z`).getUTCDay()]}</span><b>{Number(d.slice(8))}</b>
              </div>
            ))}
            <div className="cal-hours">
              {hours.map((h) => <div key={h} style={{ height: HOUR_PX }}>{timeLabel(hhmm(h * 60)).replace(":00", "")}</div>)}
            </div>
            {days.map((d) => (
              <DayColumn
                key={d} date={d} startHour={startHour} hours={hours.length} now={now} label={label}
                events={timed.filter((e) => e.date === d)} draft={draft?.date === d ? draft : null}
                onDraft={setDraft} onEvent={setSelected}
              />
            ))}
          </div>
          <p className="cal-tip">اسحب على أي وقت فاضي لإضافة مواعيد متاحة.</p>
        </div>
      )}

      {selected && <EventDialog event={selected} label={label} onClose={() => setSelected(null)} onChanged={() => { setSelected(null); load(); }} onOpenSection={onOpenSection} />}
      {draft && <AddDialog draft={draft} supervisorId={supervisorId} consultant={consultant} onClose={() => setDraft(null)} onAdded={() => { setDraft(null); load(); }} />}
    </div>
  );
}

function DayColumn({ date, startHour, hours, events, draft, now, label, onDraft, onEvent }: {
  date: string; startHour: number; hours: number; events: CalendarEvent[]; draft: Draft | null; now: { date: string; time: string };
  label: (k: CalendarKind) => string; onDraft: (d: Draft | null) => void; onEvent: (e: CalendarEvent) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: number; moved: boolean } | null>(null);
  const [live, setLive] = useState<{ from: number; to: number } | null>(null);
  const past = date < now.date;
  const toMinute = (clientY: number) => {
    const box = ref.current!.getBoundingClientRect();
    const m = startHour * 60 + ((clientY - box.top) / HOUR_PX) * 60;
    return Math.max(startHour * 60, Math.min((startHour + hours) * 60, Math.floor(m / SNAP) * SNAP));
  };
  const down = (e: React.PointerEvent) => {
    if (past || e.button !== 0 || (e.target as HTMLElement).closest(".cal-ev")) return;
    const m = toMinute(e.clientY);
    drag.current = { start: m, moved: false };
    setLive({ from: m, to: m + 60 });
    ref.current!.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const m = toMinute(e.clientY) + SNAP;
    drag.current.moved = true;
    const s = drag.current.start;
    setLive(m > s ? { from: s, to: m } : { from: Math.max(startHour * 60, m - SNAP), to: s + SNAP });
  };
  const up = () => {
    if (!drag.current || !live) { drag.current = null; return; }
    drag.current = null;
    onDraft({ date, from: live.from, to: live.to });
    setLive(null);
  };
  const shown = live || draft;
  const nowTop = date === now.date ? ((minutesOf(now.time) - startHour * 60) / 60) * HOUR_PX : null;

  return (
    <div ref={ref} className={`cal-col${past ? " is-past" : ""}`} style={{ height: hours * HOUR_PX }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setLive(null); }}>
      {Array.from({ length: hours }, (_, i) => <div key={i} className="cal-line" style={{ top: i * HOUR_PX }} />)}
      {layout(events).map(({ e, lane, lanes }) => {
        const top = ((minutesOf(e.time) - startHour * 60) / 60) * HOUR_PX;
        const height = Math.max(e.duration * HOUR_PX - 2, 20);
        return (
          <button key={e.kind + e.id} type="button" className={`cal-ev k-${e.kind} s-${e.state}`}
            style={{ top, height, insetInlineStart: `calc(${(lane / lanes) * 100}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` }}
            onClick={() => onEvent(e)} title={`${label(e.kind)}: ${e.title}`}>
            <b>{e.kind.endsWith("_slot") ? label(e.kind).replace("موعد ", "") : e.title}</b>
            {height > 34 && <span>{timeLabel(e.time)} – {timeLabel(endTime(e.time, e.duration))}</span>}
            {e.state !== "upcoming" && e.state !== "open" && height > 50 && <em>{STATE_LABEL[e.state]}</em>}
          </button>
        );
      })}
      {shown && (
        <div className="cal-draft" style={{ top: ((shown.from - startHour * 60) / 60) * HOUR_PX, height: ((shown.to - shown.from) / 60) * HOUR_PX }}>
          {timeLabel(hhmm(shown.from))} – {timeLabel(hhmm(shown.to))}
        </div>
      )}
      {nowTop !== null && nowTop >= 0 && nowTop <= hours * HOUR_PX && <div className="cal-now" style={{ top: nowTop }} />}
    </div>
  );
}

function MonthView({ anchor, today, events, label, onDay, onEvent }: {
  anchor: string; today: string; events: CalendarEvent[]; label: (k: CalendarKind) => string; onDay: (d: string) => void; onEvent: (e: CalendarEvent) => void;
}) {
  const grid = monthGrid(anchor);
  const month = anchor.slice(0, 7);
  return (
    <div className="cal-month">
      {DAY_NAMES.map((n) => <div key={n} className="cal-mhead">{n}</div>)}
      {grid.map((d) => {
        const list = events.filter((e) => e.date === d);
        const booked = list.filter((e) => !e.kind.endsWith("_slot"));
        const open = list.length - booked.length;
        return (
          <div key={d} className={`cal-mcell${d.slice(0, 7) !== month ? " is-out" : ""}${d === today ? " is-today" : ""}`}>
            <button type="button" className="cal-mday" onClick={() => onDay(d)}>{Number(d.slice(8))}</button>
            {booked.slice(0, 3).map((e) => (
              <button key={e.kind + e.id} type="button" className={`cal-pill k-${e.kind} s-${e.state}`} onClick={() => onEvent(e)} title={label(e.kind)}>
                <span>{timeLabel(e.time)}</span> {e.title}
              </button>
            ))}
            {booked.length > 3 && <button type="button" className="cal-more" onClick={() => onDay(d)}>+{booked.length - 3} أخرى</button>}
            {open > 0 && <button type="button" className="cal-open" onClick={() => onDay(d)}>{open} موعد متاح</button>}
          </div>
        );
      })}
    </div>
  );
}

function useDialog(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return { ref, onCancel: (e: React.SyntheticEvent) => { e.preventDefault(); onClose(); } };
}

async function sessionAction(body: Record<string, unknown>) {
  const r = await fetch("/api/supervision-booking", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  return r.ok ? null : String(data.error || "تعذّر الحفظ.");
}

function EventDialog({ event: e, label, onClose, onChanged, onOpenSection }: {
  event: CalendarEvent; label: (k: CalendarKind) => string; onClose: () => void; onChanged: () => void; onOpenSection?: (s: "bookings" | "scheduling" | "meetings") => void;
}) {
  const { ref, onCancel } = useDialog(onClose);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const started = !startsAfterNow(e.date, e.time);
  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true); setErr("");
    const problem = await fn();
    setBusy(false);
    if (problem) setErr(problem); else onChanged();
  };
  const removeInterviewSlot = () => run(async () => {
    const r = await fetch("/api/availability/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slotId: e.id }) });
    return r.ok ? null : "تعذّر حذف الموعد، ربما انحجز للتو.";
  });
  const cancel = () => {
    const reason = window.prompt(`إلغاء جلسة ${e.title}؟ اكتب السبب (اختياري):`);
    if (reason !== null) run(() => sessionAction({ action: "cancel", id: e.id, reason }));
  };
  const setLink = () => {
    const value = window.prompt("رابط الجلسة (Google Meet أو Zoom):", e.meetLink || "");
    if (value !== null) run(() => sessionAction({ action: "set_link", id: e.id, meetLink: value }));
  };

  return (
    <dialog ref={ref} className="cal-dialog" onCancel={onCancel} aria-labelledby="cal-ev-title">
      <header className={`k-${e.kind}`}>
        <div><small>{label(e.kind)}</small><h3 id="cal-ev-title">{e.kind.endsWith("_slot") ? "موعد متاح" : e.title}</h3></div>
        <button type="button" onClick={onClose} aria-label="إغلاق">×</button>
      </header>
      <dl>
        <div><dt>الموعد</dt><dd>{arabicDate(e.date)}، {timeLabel(e.time)} – {timeLabel(endTime(e.time, e.duration))}</dd></div>
        <div><dt>المدة</dt><dd>{durationLabel(e.duration)}</dd></div>
        <div><dt>الحالة</dt><dd>{STATE_LABEL[e.state]}</dd></div>
        {e.meetLink && <div><dt>رابط الاجتماع</dt><dd><a href={e.meetLink} target="_blank" rel="noreferrer" dir="ltr">{e.meetLink}</a></dd></div>}
        {e.notes && <div><dt>ملاحظة</dt><dd>{e.notes}</dd></div>}
      </dl>
      {err && <p className="cal-error">{err}</p>}
      <footer>
        {e.kind === "interview_slot" && <button type="button" className="danger" disabled={busy} onClick={removeInterviewSlot}>حذف الموعد</button>}
        {e.kind === "session_slot" && <button type="button" className="danger" disabled={busy} onClick={() => run(() => sessionAction({ action: "delete_slot", id: e.id }))}>حذف الموعد</button>}
        {e.kind === "session" && e.state === "upcoming" && !started && <>
          <button type="button" disabled={busy} onClick={setLink}>{e.meetLink ? "تعديل الرابط" : "إضافة رابط"}</button>
          <button type="button" className="danger" disabled={busy} onClick={cancel}>إلغاء الجلسة</button>
        </>}
        {e.kind === "session" && e.state !== "cancelled" && started && <>
          <button type="button" className="primary" disabled={busy || e.state === "completed"} onClick={() => run(() => sessionAction({ action: "set_status", id: e.id, status: "completed" }))}>تمت</button>
          <button type="button" disabled={busy || e.state === "missed"} onClick={() => run(() => sessionAction({ action: "set_status", id: e.id, status: "missed" }))}>لم تتم</button>
        </>}
        {(e.kind === "interview" || e.kind === "consultation") && onOpenSection && <button type="button" onClick={() => onOpenSection("bookings")}>فتح المقابلات والمواعيد</button>}
        {e.kind === "session" && onOpenSection && <button type="button" onClick={() => onOpenSection("scheduling")}>فتح جلسات الإشراف</button>}
        {e.kind === "meeting" && onOpenSection && <button type="button" onClick={() => onOpenSection("meetings")}>فتح اللقاءات الشهرية</button>}
        {e.meetLink && e.state === "upcoming" && <a className="primary" href={e.meetLink} target="_blank" rel="noreferrer">دخول الاجتماع</a>}
      </footer>
      {e.kind === "session" && e.state === "completed" && <p className="cal-hint">تذكير: سجّل الجلسة في ملف المتدرب لتُحتسب ساعاتها.</p>}
    </dialog>
  );
}

function AddDialog({ draft, supervisorId, consultant, onClose, onAdded }: { draft: Draft; supervisorId: string; consultant: boolean; onClose: () => void; onAdded: () => void }) {
  const { ref, onCancel } = useDialog(onClose);
  const [kind, setKind] = useState<"interview_slot" | "session_slot">("interview_slot");
  const [from, setFrom] = useState(hhmm(draft.from));
  const [to, setTo] = useState(hhmm(draft.to));
  const [duration, setDuration] = useState("1");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setBusy(true); setMsg("");
    if (kind === "interview_slot") {
      const r = await addAvailability(supervisorId, { from: draft.date }, from, to).catch(() => null);
      setBusy(false);
      if (!r?.success) return setMsg(r?.error === "INVALID_TIME_RANGE" ? "نطاق الوقت أقصر من موعد واحد." : r?.error === "DATE_IN_PAST" ? "التاريخ مضى." : "تعذّرت الإضافة.");
      return onAdded();
    }
    const r = await fetch("/api/supervision-booking", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add_slots", date: draft.date, from, to, duration: Number(duration) }) });
    const data = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) return setMsg(String(data.error || "تعذّرت الإضافة."));
    onAdded();
  };
  return (
    <dialog ref={ref} className="cal-dialog" onCancel={onCancel} aria-labelledby="cal-add-title">
      <header><div><small>{arabicDate(draft.date)}</small><h3 id="cal-add-title">إضافة مواعيد متاحة</h3></div><button type="button" onClick={onClose} aria-label="إغلاق">×</button></header>
      <form onSubmit={submit} className="cal-form">
        <div className="cal-kinds" role="radiogroup" aria-label="نوع الموعد">
          <label className={kind === "interview_slot" ? "on" : ""}><input type="radio" checked={kind === "interview_slot"} onChange={() => setKind("interview_slot")} />{consultant ? "استشارات" : "مقابلات أولية"}<small>كل موعد 30 دقيقة</small></label>
          <label className={kind === "session_slot" ? "on" : ""}><input type="radio" checked={kind === "session_slot"} onChange={() => setKind("session_slot")} />جلسات إشراف<small>يحجز منها متدربوك</small></label>
        </div>
        <div className="cal-row">
          <label>من<input type="time" step={1800} value={from} onChange={(e) => setFrom(e.target.value)} required /></label>
          <label>إلى<input type="time" step={1800} value={to} onChange={(e) => setTo(e.target.value)} required /></label>
          {kind === "session_slot" && <label>مدة كل جلسة<select value={duration} onChange={(e) => setDuration(e.target.value)}>{DURATIONS.map((d) => <option key={d} value={d}>{durationLabel(d)}</option>)}</select></label>}
        </div>
        {msg && <p className="cal-error">{msg}</p>}
        <footer><button type="button" onClick={onClose}>إلغاء</button><button className="primary" disabled={busy}>{busy ? "جارٍ الإضافة…" : "إضافة"}</button></footer>
        <p className="cal-hint">لفترة أطول بأيام متكررة، استخدم نموذج الإضافة في {consultant ? "المقابلات والمواعيد" : "المقابلات والمواعيد أو جلسات الإشراف"}.</p>
      </form>
    </dialog>
  );
}
