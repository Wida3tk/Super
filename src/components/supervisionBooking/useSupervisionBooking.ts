"use client";

import { useCallback, useEffect, useState } from "react";

/** Loads the caller's appointments and slots, and runs actions against the booking API. */
export function useSupervisionBooking<T>(as: "supervisor" | "trainee") {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const url = `/api/supervision-booking?as=${as}`;

  const load = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "تعذر التحميل");
      setData(json);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر التحميل");
    }
  }, [url]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = useCallback(
    async (body: Record<string, unknown>) => {
      setBusy(true);
      try {
        const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        const json = await res.json().catch(() => ({}));
        await load();
        return res.ok ? { ok: true as const, ...json } : { ok: false as const, error: String(json.error || "تعذر الحفظ") };
      } catch {
        return { ok: false as const, error: "تعذر الاتصال" };
      } finally {
        setBusy(false);
      }
    },
    [url, load],
  );

  return { data, error, busy, run, reload: load };
}
