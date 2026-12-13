"use client";

import { MAX_RANGE_DAYS, WEEKDAY_LABELS, datesInRange } from "@/lib/scheduling/dateRange";

export type DateRange = { from: string; to: string; weekdays: number[] };
export const emptyRange = (): DateRange => ({ from: "", to: "", weekdays: [] });

/**
 * From / to dates plus optional weekdays, so a supervisor enters "every Sunday
 * and Tuesday from the 1st to the 15th" once instead of day by day.
 */
export default function DateRangeFields({ value, onChange, min, labelClass, inputClass }: {
  value: DateRange;
  onChange: (v: DateRange) => void;
  min: string;
  labelClass?: string;
  inputClass?: string;
}) {
  const days = value.from ? datesInRange(value.from, value.to, value.weekdays) : [];
  const toggle = (d: number) =>
    onChange({ ...value, weekdays: value.weekdays.includes(d) ? value.weekdays.filter((x) => x !== d) : [...value.weekdays, d].sort() });
  return (
    <div className="drf" dir="rtl">
      <style>{`
        .drf{display:grid;gap:10px;min-width:0}.drf-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.drf-row label{min-width:0}.drf-row input{width:100%;min-width:0;box-sizing:border-box}
        .drf-days{display:flex;flex-wrap:wrap;gap:6px}
        .drf-days button{font:inherit;font-size:12px;font-weight:700;border:1px solid #d7deea;background:#fff;color:#475569;border-radius:99px;padding:5px 11px;cursor:pointer}
        .drf-days button[aria-pressed=true]{background:#0d40fc;border-color:#0d40fc;color:#fff}
        .drf-note{font-size:12px;color:#64748b}.drf-note.bad{color:#b91c1c}
      `}</style>
      <div className="drf-row">
        <label className={labelClass}>من تاريخ
          <input className={inputClass} type="date" required min={min} value={value.from}
            onChange={(e) => onChange({ ...value, from: e.target.value, to: value.to && value.to < e.target.value ? "" : value.to })} />
        </label>
        <label className={labelClass}>إلى تاريخ (اختياري)
          <input className={inputClass} type="date" min={value.from || min} value={value.to}
            onChange={(e) => onChange({ ...value, to: e.target.value })} />
        </label>
      </div>
      <div>
        <div className="drf-note" style={{ marginBottom: 6 }}>الأيام (بدون اختيار = كل الأيام)</div>
        <div className="drf-days" role="group" aria-label="أيام الأسبوع">
          {WEEKDAY_LABELS.map((label, d) => (
            <button key={label} type="button" aria-pressed={value.weekdays.includes(d)} onClick={() => toggle(d)}>{label}</button>
          ))}
        </div>
      </div>
      {value.from && (days === null
        ? <div className="drf-note bad">الفترة غير صحيحة، أو أطول من {MAX_RANGE_DAYS} يومًا.</div>
        : <div className="drf-note">{days.length ? `تُضاف المواعيد في ${days.length} يوم.` : "لا توجد أيام مطابقة في هذه الفترة."}</div>)}
    </div>
  );
}
