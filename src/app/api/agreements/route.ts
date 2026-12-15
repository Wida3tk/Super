export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { agreementHeld, NEXT_STATUS, STATUS_LABEL, validNationalId, validSignature, type Offer } from "@/lib/agreements/model";
import { agreementHtml, quoteHtml } from "@/lib/agreements/templates";
import { loadAssets } from "@/lib/agreements/pdf";
import {
  afterQuoteAccepted, afterSupervisorSigned, afterTraineeSigned, clientMeta, logEntry, newToken, offerByToken, offersCol,
} from "@/lib/agreements/server";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());

/** What the signer sees: the step they are on and the document to read. */
function view(o: Offer, role: "trainee" | "supervisor") {
  const assets = loadAssets();
  let step: "accept_quote" | "sign" | "pay" | "waiting" | "held" | "done" | "expired" | "cancelled" = "waiting";
  if (o.status === "cancelled") step = "cancelled";
  else if (role === "trainee" && agreementHeld(o)) step = "held";
  else if (o.status === "approved") step = "done";
  else if (role === "trainee" && o.status === "quote_sent") step = o.validUntil < today() ? "expired" : "accept_quote";
  else if (role === "trainee" && o.status === "payment_pending") step = "pay";
  else if ((role === "trainee" && o.status === "trainee_signing") || (role === "supervisor" && o.status === "supervisor_signing")) step = "sign";
  const showQuote = role === "trainee" && step === "accept_quote";
  return {
    role, step, status: o.status, statusLabel: STATUS_LABEL[o.status],
    name: role === "trainee" ? o.trainee.name : o.supervisor.name,
    quoteNo: o.quoteNo, agreementNo: o.agreementNo,
    // An uploaded agreement is shown as its own PDF (documentUrl) instead of the template HTML.
    html: step === "cancelled" || step === "expired" || step === "held" || (!showQuote && o.agreementFile) ? "" : showQuote ? quoteHtml(o, assets) : agreementHtml(o, assets, { screen: true }),
    fileSha: o.agreementFile?.sha256 || "",
    uploaded: !showQuote && !!o.agreementFile && !["cancelled", "expired", "held"].includes(step),
    hasQuote: role === "trainee" && !!o.quoteAcceptedAt,
    paymentLink: step === "pay" ? o.paymentLink || "" : "",
  };
}

export async function GET(req: NextRequest) {
  const found = await offerByToken(String(req.nextUrl.searchParams.get("t") || ""));
  if (!found) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const { offer, role } = found;
  // First view of each document goes in the log.
  const e = role === "supervisor" ? "supervisor_viewed" : offer.status === "quote_sent" ? "quote_viewed" : "agreement_viewed";
  if (!["approved", "cancelled"].includes(offer.status) && !offer.log.some((l) => l.e === e)) {
    const who = role === "trainee" ? offer.trainee : offer.supervisor;
    await offersCol().doc(offer.id).update({ log: [...offer.log, logEntry(e, who.email, who.name, clientMeta(req.headers))] });
  }
  return NextResponse.json(view(offer, role));
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const found = await offerByToken(String(body.t || ""));
  if (!found) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const { role } = found;
  if (body.agree !== true) return NextResponse.json({ error: "AGREE", message: "يجب الإقرار بالاطلاع والموافقة." }, { status: 400 });
  if (!validSignature(body.signature)) return NextResponse.json({ error: "SIGNATURE", message: "ارسم توقيعك في المربع بشكل واضح." }, { status: 400 });
  const nationalId = String(body.nationalId || "").replace(/\D/g, "");
  const meta = clientMeta(req.headers);
  const now = new Date().toISOString();
  const ref = offersCol().doc(found.offer.id);
  let supervisorToken = "";

  const result = await adminDb.runTransaction(async (tx) => {
    const o = { id: ref.id, ...(await tx.get(ref)).data() } as Offer;
    const who = role === "trainee" ? o.trainee : o.supervisor;
    if (role === "trainee" && o.status === "quote_sent" && body.action === "accept_quote") {
      if (o.validUntil < today()) return { error: "EXPIRED" };
      if (!validNationalId(nationalId)) return { error: "NATIONAL_ID" };
      // An agreement file already uploaded by finance goes to the trainee straight away.
      const release = o.agreementFile ? { agreementSentAt: now } : {};
      const next: Offer = { ...o, ...release, status: NEXT_STATUS.quote_sent!, quoteAcceptedAt: now, quoteSignature: body.signature, trainee: { ...o.trainee, nationalId }, updatedAt: now, log: [...o.log, logEntry("quote_accepted", who.email, who.name, meta)] };
      tx.update(ref, { ...release, status: next.status, quoteAcceptedAt: now, quoteSignature: body.signature, trainee: next.trainee, updatedAt: now, log: next.log });
      return { offer: next, event: "quote_accepted" as const };
    }
    if (role === "trainee" && agreementHeld(o)) return { error: "HELD" };
    // An uploaded agreement is signed only as the version the signer had open.
    if (body.action === "sign" && o.agreementFile && body.fileSha !== o.agreementFile.sha256) return { error: "CHANGED" };
    if (role === "trainee" && o.status === "trainee_signing" && body.action === "sign") {
      const { token, hash } = newToken();
      supervisorToken = token;
      const next: Offer = { ...o, status: NEXT_STATUS.trainee_signing!, traineeSignedAt: now, traineeSignature: body.signature, supervisorTokenHash: hash, updatedAt: now, log: [...o.log, logEntry("trainee_signed", who.email, who.name, meta)] };
      tx.update(ref, { status: next.status, traineeSignedAt: now, traineeSignature: body.signature, supervisorTokenHash: hash, updatedAt: now, log: next.log });
      return { offer: next, event: "trainee_signed" as const };
    }
    if (role === "supervisor" && o.status === "supervisor_signing" && body.action === "sign") {
      const next: Offer = { ...o, status: NEXT_STATUS.supervisor_signing!, supervisorSignedAt: now, supervisorSignature: body.signature, updatedAt: now, log: [...o.log, logEntry("supervisor_signed", who.email, who.name, meta)] };
      tx.update(ref, { status: next.status, supervisorSignedAt: now, supervisorSignature: body.signature, updatedAt: now, log: next.log });
      return { offer: next, event: "supervisor_signed" as const };
    }
    return { error: "WRONG_STEP" };
  });

  if ("error" in result) {
    const message = { EXPIRED: "انتهت صلاحية العرض. تواصل معنا لإرسال عرض جديد.", NATIONAL_ID: "رقم الهوية غير صحيح (10 أرقام).", WRONG_STEP: "تم هذا الإجراء مسبقًا أو أن الرابط لم يعد صالحًا.", HELD: "سنرسل لك اتفاقية الإشراف للتوقيع قريبًا.", CHANGED: "حُدّثت الاتفاقية. أعد تحميل الصفحة واطّلع عليها قبل التوقيع." }[result.error as string];
    return NextResponse.json({ error: result.error, message }, { status: result.error === "NATIONAL_ID" ? 400 : 409 });
  }
  if (result.event === "quote_accepted") await afterQuoteAccepted(result.offer, String(body.t));
  if (result.event === "trainee_signed") await afterTraineeSigned(result.offer, supervisorToken);
  if (result.event === "supervisor_signed") await afterSupervisorSigned(result.offer);
  return NextResponse.json({ success: true, ...view(result.offer, role) });
}
