export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { attemptsLabel, isExpired, MAX_INTERVIEWS, reachedInterview, type Assessment } from "@/lib/competency/model";
import { creditFor } from "@/lib/competency/credit";
import { candidateInviteLink, col, loadAssessment, log, notify, supervisorById } from "@/lib/competency/server";
import { driveClient, syncFolderReaders } from "@/lib/competency/drive";
import { createCandidate } from "@/lib/competency/create";
import { linkEvaluator } from "@/lib/competency/link";
import { sendCompletion } from "@/lib/competency/completion";

const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const created = await createCandidate(body, admin.email || "admin");
  if ("error" in created) return NextResponse.json({ error: created.error, id: created.id }, { status: created.status });
  const a = created.assessment;
  let inviteLink = "";
  if (body.evaluatorId) {
    const linked = await linkEvaluator(a, clean(body.evaluatorId), admin.email || "admin");
    if ("error" in linked) return NextResponse.json({ id: a.id, warning: linked.error }, { status: 201 });
    inviteLink = linked.inviteLink;
  }
  return NextResponse.json({ id: a.id, inviteLink: process.env.EMAIL_SERVICE_API_KEY ? undefined : inviteLink || undefined }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const by = admin.email || "admin";
  const now = new Date().toISOString();

  // Supervisor permissions: who evaluates, and who is the clinical supervisor (one at a time).
  if (body.action === "permissions") {
    const supervisor = await supervisorById(clean(body.supervisorId));
    if (!supervisor) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    const update: Record<string, unknown> = { updatedAt: now };
    if (typeof body.competencyEvaluator === "boolean") {
      if (!body.competencyEvaluator) {
        const open = await col().where("evaluatorId", "==", supervisor.id).get();
        if (open.docs.some((d) => !["done", "withdrawn", "failed"].includes(String(d.data().stage))))
          return NextResponse.json({ error: "HAS_OPEN_ASSESSMENTS" }, { status: 409 });
      }
      update.competencyEvaluator = body.competencyEvaluator;
    }
    if (typeof body.clinicalSigner === "boolean") {
      if (body.clinicalSigner) {
        const others = await adminDb.collection("supervisors").where("clinicalSigner", "==", true).get();
        const batch = adminDb.batch();
        others.docs.filter((d) => d.id !== supervisor.id).forEach((d) => batch.update(d.ref, { clinicalSigner: false, updatedAt: now }));
        await batch.commit();
      }
      update.clinicalSigner = body.clinicalSigner;
    }
    await adminDb.collection("supervisors").doc(supervisor.id).update(update);
    // A new clinical supervisor gets read access to every open candidate folder (and the previous one loses it).
    let reshared = 0, reshareFailed = 0;
    if (body.clinicalSigner === true) {
      const open = (await col().get()).docs.map((d) => ({ id: d.id, ...d.data() }) as Assessment & { driveFolderId?: string })
        .filter((x) => x.driveFolderId && x.evaluatorId && !["done", "withdrawn", "failed"].includes(x.stage));
      const drive = driveClient();
      const emails = new Map<string, string>();
      for (const x of open) {
        try {
          if (!emails.has(x.evaluatorId!)) emails.set(x.evaluatorId!, String((await supervisorById(x.evaluatorId))?.email || ""));
          await syncFolderReaders(drive, x.driveFolderId!, [emails.get(x.evaluatorId!), supervisor.email]);
          reshared += 1;
        } catch (error) { console.error("competency reshare", x.id, error); reshareFailed += 1; }
      }
    }
    return NextResponse.json({ success: true, reshared, reshareFailed });
  }

  const a = await loadAssessment(clean(body.id));
  if (!a) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  if (body.action === "link") {
    if (["done", "withdrawn", "failed"].includes(a.stage)) return NextResponse.json({ error: "CLOSED" }, { status: 409 });
    const linked = await linkEvaluator(a, clean(body.evaluatorId), by);
    if ("error" in linked) return NextResponse.json({ error: linked.error }, { status: linked.error === "DRIVE_FAILED" ? 502 : 400 });
    return NextResponse.json({ success: true, inviteLink: process.env.EMAIL_SERVICE_API_KEY ? undefined : linked.inviteLink || undefined });
  }

  if (body.action === "resendInvite") {
    if (!a.evaluatorId) return NextResponse.json({ error: "NOT_LINKED" }, { status: 409 });
    const invite = await candidateInviteLink(a.email, a.name);
    await notify({ to: a.email, subject: "رابط الدخول لخدمة تقييم الكفاءة", greeting: `مرحبًا ${a.name}`, lines: ["رابط جديد لإنشاء كلمة المرور والدخول إلى صفحة الخدمة."], action: { label: "إنشاء كلمة المرور", url: invite.link } });
    await col().doc(a.id).update({ authUid: invite.uid, invitedAt: now, updatedAt: now });
    return NextResponse.json({ success: true, inviteLink: process.env.EMAIL_SERVICE_API_KEY ? undefined : invite.link });
  }

  if (body.action === "renew") {
    const paidAt = clean(body.paidAt, 10);
    if (!isDay(paidAt) || paidAt > now.slice(0, 10)) return NextResponse.json({ error: "INVALID_DATE" }, { status: 400 });
    if (["done", "sign", "clinical", "send"].includes(a.stage)) return NextResponse.json({ error: "NOT_RENEWABLE" }, { status: 409 });
    // A new period: the deadline restarts and so do the 3 interviews. Accepted skills stay accepted.
    const stage = a.stage === "failed" ? "interview" : a.stage === "withdrawn" ? (a.evaluatorId ? "upload" : "new") : a.stage;
    const previous = [...((a as { previousPeriods?: unknown[] }).previousPeriods || []), { paidAt: a.paidAt, interviews: a.interviews || [], closedAt: now }];
    // A period that ended after the interview counts for the evaluator before it restarts.
    const ended = a.stage === "failed" || isExpired(a, now.slice(0, 10));
    const credit = ended && reachedInterview(a) ? creditFor(a, a.stage === "failed" ? "attempts_used" : "expired_after_interview", now) : null;
    await col().doc(a.id).update({ paidAt, stage, interviews: [], nextInterview: null, previousPeriods: previous, ...(credit ? { credited: credit } : {}), updatedAt: now });
    await log(a.id, "renewed", by, { paidAt });
    await notify({ to: a.email, subject: "تجديد خدمة تقييم الكفاءة", greeting: `مرحبًا ${a.name}`, lines: [`تم تجديد الخدمة لمدة 3 أشهر جديدة، ومعها ${attemptsLabel(MAX_INTERVIEWS)} للمقابلة.`], action: { label: "فتح صفحة الخدمة", path: "/ar/competency" } });
    return NextResponse.json({ success: true });
  }

  // The admin checked the case: the signed form and its attachments go to the candidate (or a trial copy to the admin).
  if (body.action === "send" || body.action === "sendTrial") {
    if (a.stage !== "send") return NextResponse.json({ error: "WRONG_STAGE" }, { status: 409 });
    const trial = body.action === "sendTrial";
    const result = await sendCompletion(a, by, trial ? admin.email || "" : undefined);
    if ("error" in result) return NextResponse.json(result, { status: result.error === "EMAIL_FAILED" ? 502 : 409 });
    return NextResponse.json({ success: true });
  }

  // The English name is the candidate's own entry; the admin corrects its spelling to match the passport.
  if (body.action === "nameEn") {
    if (!["sign", "clinical", "send"].includes(a.stage)) return NextResponse.json({ error: "WRONG_STAGE" }, { status: 409 });
    const nameEn = clean(body.nameEn, 120).replace(/\s+/g, " ");
    if (!/^[A-Za-z][A-Za-z ,.'-]{2,119}$/.test(nameEn)) return NextResponse.json({ error: "NAME_EN_REQUIRED" }, { status: 400 });
    await col().doc(a.id).update({ "intake.nameEn": nameEn, updatedAt: now });
    await log(a.id, "name_en_corrected", by, { previous: a.intake?.nameEn || "", nameEn });
    return NextResponse.json({ success: true });
  }

  // Something in the form is wrong: back to the evaluator, and both signatures are taken again.
  if (body.action === "returnToEvaluator") {
    if (!["clinical", "send"].includes(a.stage)) return NextResponse.json({ error: "WRONG_STAGE" }, { status: 409 });
    const note = clean(body.note, 1000);
    if (!note) return NextResponse.json({ error: "NOTE_REQUIRED" }, { status: 400 });
    await col().doc(a.id).update({ stage: "sign", verification: { periodStart: a.verification?.periodStart || "", periodEnd: a.verification?.periodEnd || "" }, returnNote: note, readyAt: null, updatedAt: now });
    await log(a.id, "returned_to_evaluator", by, { note, previous: a.verification || null });
    const evaluator = await supervisorById(a.evaluatorId);
    await notify({ to: String(evaluator?.email || ""), subject: `نموذج الساعات يحتاج تصحيحًا: ${a.name}`, greeting: `مرحبًا ${evaluator?.name || ""}`, lines: [`أعادت الإدارة نموذج ${a.name} للتصحيح: ${note}`, "بعد التصحيح يُوقّع النموذج من جديد."], action: { label: "فتح النموذج", path: `/ar/supervisor-dashboard?section=competency&assessment=${a.id}` } });
    return NextResponse.json({ success: true });
  }

  if (body.action === "withdraw") {
    if (["done", "withdrawn"].includes(a.stage)) return NextResponse.json({ error: "CLOSED" }, { status: 409 });
    const credit = reachedInterview(a) ? creditFor(a, "withdrawn_after_interview", now) : null;
    await col().doc(a.id).update({ stage: "withdrawn", withdrawnAt: now, ...(credit ? { credited: credit } : {}), updatedAt: now });
    await log(a.id, "withdrawn", by, { credited: !!credit });
    return NextResponse.json({ success: true, credited: !!credit });
  }

  return NextResponse.json({ error: "UNKNOWN_ACTION" }, { status: 400 });
}
