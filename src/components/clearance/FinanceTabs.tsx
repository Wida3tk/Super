"use client";

import { useState, type ReactNode } from "react";
import "@/styles/agreements.css";

/** Switches the finance workspace between agreements and financial clearances. */
export default function FinanceTabs({ agreements, clearances }: { agreements: ReactNode; clearances: ReactNode }) {
  const [tab, setTab] = useState<"agreements" | "clearances">("agreements");
  return (
    <>
      <div className="ag ag-tabs" role="tablist" aria-label="أقسام المحاسبة" style={{ marginBottom: 14 }}>
        <button type="button" role="tab" aria-selected={tab === "agreements"} aria-pressed={tab === "agreements"} onClick={() => setTab("agreements")}>عروض الأسعار والاتفاقيات</button>
        <button type="button" role="tab" aria-selected={tab === "clearances"} aria-pressed={tab === "clearances"} onClick={() => setTab("clearances")}>المخالصات المالية</button>
      </div>
      <div hidden={tab !== "agreements"}>{agreements}</div>
      <div hidden={tab !== "clearances"}>{clearances}</div>
    </>
  );
}
