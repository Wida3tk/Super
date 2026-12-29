"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { TARGETS, type Targets } from "@/lib/satisfaction/indicators";

export function SupervisorFilter({ base, value, options }: { base: string; value: string; options: { id: string; name: string }[] }) {
  const router = useRouter();
  return (
    <label className="satr-filter">المشرف
      <select value={value} onChange={(e) => router.push(e.target.value ? `${base}&supervisor=${encodeURIComponent(e.target.value)}` : base)}>
        <option value="">كل المشرفين</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </label>
  );
}

export function TargetsForm({ targets }: { targets: Targets }) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(TARGETS.map(({ key }) => [key, targets[key] === undefined ? "" : String(targets[key])])));
  const [state, setState] = useState<"" | "busy" | "saved" | "invalid" | "failed">("");
  async function save() {
    setState("busy");
    const response = await fetch("/api/admin/satisfaction", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) }).catch(() => null);
    setState(response?.ok ? "saved" : response?.status === 400 ? "invalid" : "failed");
    if (response?.ok) router.refresh();
  }
  return (
    <details className="satr-targets">
      <summary>تحديد الأهداف</summary>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p>يظهر كل هدف خطًا متقطعًا على رسمه. اترك الخانة فارغة إذا لا يوجد هدف.</p>
        <div>
          {TARGETS.map(({ key, label, max }) => (
            <label key={key}>{label}
              <input type="number" inputMode="decimal" min="0.1" max={max} step="0.1" dir="ltr" value={values[key]} onChange={(e) => { setState(""); setValues((v) => ({ ...v, [key]: e.target.value })); }} />
            </label>
          ))}
        </div>
        <button type="submit" disabled={state === "busy"}>حفظ الأهداف</button>
        <span role="status">{{ "": "", busy: "", saved: "حُفظت الأهداف.", invalid: "راجع الأرقام، أحدها خارج المدى.", failed: "تعذر الحفظ، حاول مرة أخرى." }[state]}</span>
      </form>
    </details>
  );
}
