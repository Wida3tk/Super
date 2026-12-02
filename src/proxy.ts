import { NextRequest, NextResponse } from "next/server";

// The database's daily free read quota ran out on 2026-12-01 and resets at
// 08:00 UTC (11:00 Riyadh). The data then moves to Postgres while writes are
// held, so the notice stays until 09:00 UTC at the latest and then turns
// itself off. (The root-level proxy.ts is not loaded while the app is in src/.)
const MAINTENANCE_UNTIL = Date.parse("2026-12-02T08:00:00Z");

const HTML = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>سلوكيرا | صيانة مؤقتة</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F4F7FB;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;color:#0F2A3F}main{max-width:520px;margin:16px;background:#fff;border:1px solid #DDE5EF;border-radius:16px;padding:32px;text-align:center}h1{font-size:22px;margin:0 0 12px}p{line-height:1.8;margin:0 0 10px;color:#3D5568}.t{font-weight:700;color:#0E7C66}</style></head>
<body><main><h1>النظام في صيانة مؤقتة</h1><p>ننقل النظام إلى خوادم أسرع وأكثر استقرارًا، ويعود للعمل <span class="t">الأربعاء قبل الساعة 12 ظهرًا بتوقيت الرياض</span>.</p><p>بياناتك وساعاتك ورسائلك السابقة محفوظة ولم يُفقد منها شيء.</p><p>نعتذر عن الإزعاج، وشكرًا لصبرك.</p></main></body></html>`;

export function proxy(request: NextRequest) {
  if (Date.now() >= MAINTENANCE_UNTIL) return NextResponse.next();
  const headers = { "Retry-After": "1800", "cache-control": "no-store" };
  if (request.nextUrl.pathname.startsWith("/api/"))
    return NextResponse.json({ error: "MAINTENANCE", until: new Date(MAINTENANCE_UNTIL).toISOString() }, { status: 503, headers });
  return new NextResponse(HTML, { status: 503, headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
}

export const config = {
  matcher: ["/((?!_next|.*\\..*).*)"],
};
