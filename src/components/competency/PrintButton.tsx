"use client";

export default function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} style={{ height: 40, padding: "0 16px", borderRadius: 10, border: 0, background: "#be185d", color: "#fff", fontFamily: "system-ui, sans-serif", fontSize: 14, fontWeight: 700, cursor: "pointer" }}>
      Print / Save as PDF
    </button>
  );
}
