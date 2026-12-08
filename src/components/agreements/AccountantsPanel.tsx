"use client";

import { useCallback, useEffect, useState } from "react";
import "@/styles/agreements.css";

type Accountant = { id: string; name: string; email: string; active: boolean; invitedAt: string };

/** Admin only: accountants who run quotes, agreements and payments (and nothing else). */
export default function AccountantsPanel() {
  const [list, setList] = useState<Accountant[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [open, setOpen] = useState(false);
  const load = useCallback(async () => {
    const res = await fetch("/api/admin/accountants", { cache: "no-store" });
    if (!res.ok) return;
    const accountants: Accountant[] = (await res.json()).accountants;
    setList(accountants);
    // Open while there is no active accountant, so the add form is in plain sight.
    if (!accountants.some((a) => a.active)) setOpen(true);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const call = async (method: "POST" | "PATCH", body: Record<string, unknown>, key: string, ok: string) => {
    setBusy(key);
    setMsg(null);
    const res = await fetch("/api/admin/accountants", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok) return setMsg({ ok: false, text: data.message || "تعذّر تنفيذ الإجراء." }), false;
    setMsg({ ok: !data.warning, text: data.warning || ok });
    await load();
    return true;
  };

  return (
    <div className="ag" dir="rtl"><details className="ag-card ag-plan" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>حسابات المحاسبة ({list.filter((a) => a.active).length})</summary>
      <p style={{ fontSize: 13, color: "#5b6880" }}>المحاسب يرى هذه الصفحة فقط: يصدر العروض، ويرسل روابط السداد، ويؤكد السداد، ويتابع الأقساط. يدخل من {"/ar/login?portal=finance"}.</p>
      {msg && <p className={`ag-note ${msg.ok ? "is-ok" : "is-bad"}`} role="status">{msg.text}</p>}
      <div className="ag-table">
        {list.map((a) => (
          <div key={a.id}>
            <span><b>{a.name}</b></span>
            <span dir="ltr" style={{ textAlign: "right" }}>{a.email}</span>
            <span>{a.active ? "مفعّل" : "موقوف"}</span>
            <span>{a.invitedAt ? `دعوة ${a.invitedAt.slice(0, 10)}` : ""}</span>
            <span className="ag-row-actions">
              {a.active && <button type="button" className="ag-btn is-sm" disabled={!!busy} onClick={() => call("POST", { action: "resend", id: a.id }, a.id, "أُعيد إرسال الدعوة.")}>إعادة إرسال الدعوة</button>}
              <button type="button" className="ag-btn is-sm" disabled={!!busy} onClick={() => call("PATCH", { id: a.id, active: !a.active }, a.id, a.active ? "أُوقف الحساب." : "فُعّل الحساب.")}>{a.active ? "إيقاف" : "تفعيل"}</button>
            </span>
          </div>
        ))}
      </div>
      <div className="ag-form" style={{ marginTop: 12 }}>
        <label>الاسم<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>البريد الإلكتروني<input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      </div>
      <div className="ag-actions">
        <button type="button" className="ag-btn is-primary" disabled={!!busy || !name.trim() || !email.trim()} onClick={async () => { if (await call("POST", { name, email }, "new", `أُنشئ الحساب ووصلت الدعوة إلى ${email}.`)) { setName(""); setEmail(""); } }}>{busy === "new" ? "جارٍ الإنشاء…" : "إضافة محاسب وإرسال الدعوة"}</button>
      </div>
    </details></div>
  );
}
