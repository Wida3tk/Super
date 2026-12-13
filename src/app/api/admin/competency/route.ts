export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { attemptsLabel, isExpired, MAX_INTERVIEWS, reachedInterview, TRACK_LABEL, type Assessment, type Track } from "@/lib/competency/model";
import { creditFor } from "@/lib/competency/credit";
import { candidateInviteLink, clinicalSigner, col, loadAssessment, log, notify, supervisorById } from "@/lib/competency/server";
import { driveClient, ensureCandidateFolder, syncFolderReaders } from "@/lib/competency/drive";

const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** Folder for the candidate's files, readable by the evaluator and the clinical supervisor only. */
async function shareFolder(a: Assessment, evaluatorEmail?: string) {
  const drive = driveClient();
  const folderId = await ensureCandidateFolder(drive, a.id, a.name);
  const clinical = await clinicalSigner();
  await syncFolderReaders(drive, folderId, [evaluatorEmail, clinical?.email]);
  return folderId;
}

async function linkEvaluator(a: Assessment, evaluatorId: string, adminEmail: string) {
  const evaluator = await supervisorById(evaluatorId);
  if (!evaluator || evaluator.isActive === false || evaluator.competencyEvaluator !== true) return { error: "NOT_AN_EVALUATOR" };
  let folderId: string;
  try { folderId = await shareFolder(a, evaluator.email); }
  catch (error) { console.error("competency drive", error); return { error: "DRIVE_FAILED" }; }
  const now = new Date().toISOString();
  const first = !a.evaluatorId;
  const update: Record<string, unknown> = { evaluatorId, driveFolderId: folderId, updatedAt: now };
  if (a.stage === "new") update.stage = "upload";
  // Moving to another evaluator while a review waits: the new one has the full 5 working days.
  if (!first && a.stage === "review") update.reviewDueFrom = now.slice(0, 10);
  let inviteLink = "";
  if (first) {
    const invite = await candidateInviteLink(a.email, a.name);
    update.authUid = invite.uid;
    update.invitedAt = now;
    inviteLink = invite.link;
    await notify({
      to: a.email, subject: "بدء خدمة تقييم الكفاءة في واجهة الإشراف الموحدة | سلوكيرا", greeting: `مرحبًا ${a.name}`,
      lines: [`أهلًا بك في خدمة تقييم الكفاءة لأخصائي تحليل السلوك (${TRACK_LABEL[a.track]}). المقيّم: ${evaluator.name}.`, "الخطوة الأولى: إنشاء كلمة المرور من الزر أدناه، ثم الدخول إلى صفحة الخدمة لتعبئة الإقرار والبيانات ورفع المتطلبات.", "مدة الخدمة 3 أشهر من تاريخ التسجيل والدفع."],
      action: { label: "إنشاء كلمة المرور", url: invite.link },
    });
  }
  await col().doc(a.id).update(update);
  await notify({
    to: evaluator.email, subject: `متدرب جديد لتقييم الكفاءة: ${a.name}`, greeting: `مرحباً ${evaluator.name}`,
    lines: [`رُبط بك ${a.name} في تقييم الكفاءة (${TRACK_LABEL[a.track]}). ستصلك رسالة عندما يرسل المتطلبات للمراجعة.`],
    action: { label: "فتح تقييمات الكفاءة", path: "/ar/supervisor-dashboard?section=competency" },
  });
  await log(a.id, first ? "linked" : "relinked", adminEmail, { evaluatorId });
  return { inviteLink };
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const name = clean(body.name, 120);
  const email = clean(body.email, 200).toLowerCase();
  const phone = clean(body.phone, 40);
  const track: Track = body.track === "renewal" ? "renewal" : "new";
  const paidAt = clean(body.paidAt, 10);
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !isDay(paidAt) || paidAt > new Date().toISOString().slice(0, 10))
    return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400 });
  const existing = await col().where("email", "==", email).get();
  const open = existing.docs.find((d) => !["done", "withdrawn", "failed"].includes(String(d.data().stage)));
  if (open) return NextResponse.json({ error: "ALREADY_OPEN", id: open.id }, { status: 409 });
  const supervisorEmail = await adminDb.collection("supervisors").where("email", "==", email).limit(1).get();
  if (!supervisorEmail.empty) return NextResponse.json({ error: "EMAIL_IS_SUPERVISOR" }, { status: 409 });
  const now = new Date().toISOString();
  const ref = col().doc();
  const a: Assessment = { id: ref.id, name, email, phone, track, stage: "new", paidAt, evaluatorId: null, skills: {}, documents: {}, interviews: [], round: 0, credited: null, createdAt: now };
  const { id: _omit, ...data } = a;
  void _omit;
  await ref.set({ ...data, createdBy: admin.email || "admin", updatedAt: now });
  await log(ref.id, "created", admin.email || "admin", { track, paidAt });
  let inviteLink = "";
  if (body.evaluatorId) {
    const linked = await linkEvaluator(a, clean(body.evaluatorId), admin.email || "admin");
    if ("error" in linked) return NextResponse.json({ id: ref.id, warning: linked.error }, { status: 201 });
    inviteLink = linked.inviteLink;
  }
  return NextResponse.json({ id: ref.id, inviteLink: process.env.EMAIL_SERVICE_API_KEY ? undefined : inviteLink || undefined }, { status: 201 });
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
    if (["done", "sign", "clinical"].includes(a.stage)) return NextResponse.json({ error: "NOT_RENEWABLE" }, { status: 409 });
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

  if (body.action === "withdraw") {
    if (["done", "withdrawn"].includes(a.stage)) return NextResponse.json({ error: "CLOSED" }, { status: 409 });
    const credit = reachedInterview(a) ? creditFor(a, "withdrawn_after_interview", now) : null;
    await col().doc(a.id).update({ stage: "withdrawn", withdrawnAt: now, ...(credit ? { credited: credit } : {}), updatedAt: now });
    await log(a.id, "withdrawn", by, { credited: !!credit });
    return NextResponse.json({ success: true, credited: !!credit });
  }

  return NextResponse.json({ error: "UNKNOWN_ACTION" }, { status: 400 });
}
