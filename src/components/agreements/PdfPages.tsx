"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Renders a PDF page by page with pdf.js, so it reads the same on every phone and browser
 * (an iframe shows nothing on Android and only the first page on some iPhones).
 */
export default function PdfPages({ url, title }: { url: string; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let cancelled = false;
    const host = box.current;
    if (!host) return;
    host.replaceChildren();
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
        const doc = await pdfjs.getDocument({ url, isEvalSupported: false }).promise;
        if (cancelled) return;
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        for (let n = 1; n <= doc.numPages && !cancelled; n++) {
          const page = await doc.getPage(n);
          const width = Math.min(host.clientWidth || 800, 900);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: (width / base.width) * ratio });
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.className = "pdf-page";
          canvas.dir = "ltr";
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", `${title}: صفحة ${n} من ${doc.numPages}`);
          host.appendChild(canvas);
          await page.render({ canvasContext: canvas.getContext("2d")!, viewport }).promise;
        }
        if (!cancelled) setState("ready");
      } catch (e) {
        console.error("pdf view", e);
        if (!cancelled) setState("error");
      }
    })();
    return () => { cancelled = true; };
  }, [url, title]);

  return (
    <div className="pdf-pages">
      {state === "loading" && <p className="ag-note is-info">جارٍ تحميل {title}…</p>}
      {state === "error" && <p className="ag-note is-bad">تعذّر عرض الملف هنا. افتحه من زر «فتح الاتفاقية» واطّلع عليه قبل التوقيع.</p>}
      {/* pdf.js draws each glyph in place: an inherited right-to-left canvas would reorder Arabic letters. */}
      <div ref={box} dir="ltr" />
      <div className="ag-actions">
        <a className="ag-btn" href={url} target="_blank" rel="noopener noreferrer">فتح الاتفاقية في نافذة جديدة</a>
      </div>
    </div>
  );
}
