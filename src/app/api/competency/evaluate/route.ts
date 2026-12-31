export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { attemptsLabel, ATTESTATIONS, INTERVIEW_CHECKS, INTERVIEW_ITEM_COUNT, SCORES, afterInterview, applyReview, credentialValid, interviewsUsed, MAX_INTERVIEWS, type Interview, type Signature } from "@/lib/competency/model";
import { creditFor } from "@/lib/competency/credit";
import { syncInterviewEvent } from "@/lib/competency/calendar";
import { adminDb } from "@/lib/firebase/admin";
import { actorFor, boardOf, clinicalSigner, col, loadAssessment, log, notify } from "@/lib/competency/server";
import { announceReady, signerProfile } from "@/lib/competency/secondSign";

const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** The signer's credential comes from their profile (المشرفون › الصفحة التعريفية). */
function signatureOf(supervisor: Record<string, any>, by: string, now: string, today: string, nameEn: string, phone: string): Signature | { error: string } {
  // The QABA form is in English: the signer's name as on their credential.
  if (!/^[A-Za-z][A-Za-z .'-]{2,119}$/.test(nameEn)) return { error: "NAME_EN_REQUIRED" };
  const sig: Signature = {
    name: nameEn, credential: clean(supervisor.credentialType, 40), board: boardOf(clean(supervisor.credentialType, 40)),
    number: clean(supervisor.credentialNumber, 60), expiresAt: clean(supervisor.credentialExpiresAt, 10), email: clean(supervisor.email, 200),
    phone, signedAt: now, by,
  };
  if (!sig.credential || !sig.number || !sig.expiresAt) return { error: "CREDENTIAL_MISSING" };
  if (!credentialValid(sig.expiresAt, today)) return { error: "CREDENTIAL_EXPIRED" };
  return sig;
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const a = await loadAssessment(clean(body.id));
  if (!a) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const actor = await actorFor(a);
  if (!actor || actor.role === "candidate") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const evaluatorOnly = actor.role !== "evaluator";
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const ref = col().doc(a.id);
  const candidatePath = "/ar/competency";

  if (body.action === "review") {
    if (evaluatorOnly) return NextResponse.json({ error: "EVALUATOR_ONLY" }, { status: 403 });
    if (a.stage !== "review") return NextResponse.json({ error: "WRONG_STAGE" }, { status: 409 });
    const decisions: Record<string, { ok: boolean; note?: string }> = {};
    for (const [k, v] of Object.entries(body.decisions || {})) {
      if (/^[a-z]+$/.test(k) && v && typeof v === "object") decisions[k] = { ok: (v as { ok?: unknown }).ok === true, note: clean((v as { note?: unknown }).note, 1000) };
    }
    const result = applyReview(a, decisions, now);
    if ("error" in result) return NextResponse.json(result, { status: 400 });
    await ref.update({ skills: result.skills, stage: result.stage, reviewDueFrom: null, reviewedAt: now, updatedAt: now });
    await log(a.id, result.stage === "fix" ? "returned" : "approved", actor.email, { round: a.round });
    const returned = Object.values(result.skills).filter((s) => s.status === "fix").length;
    await notify(result.stage === "fix"
      ? { to: a.email, subject: "ملاحظات على متطلبات تقييم الكفاءة", greeting: `مرحبًا ${a.name}`, lines: [`تمت مراجعة المتطلبات، وتوجد ملاحظات على ${returned} من المهارات.`, "المطلوب إعادة رفع هذه المهارات فقط، ثم إرسالها للمراجعة. المهارات المقبولة لا تحتاج شيئًا."], action: { label: "عرض الملاحظات", path: candidatePath } }
      : { to: a.email, subject: "اعتماد متطلبات تقييم الكفاءة", greeting: `مرحبًا ${a.name}`, lines: ["اعتُمدت جميع المتطلبات.", "الخطوة التالية مقابلة مباشرة مدتها 30 دقيقة، ويمكن حجز الموعد من صفحة الخدمة."], action: { label: "حجز موعد المقابلة", path: candidatePath } });
    return NextResponse.json({ success: true, stage: result.stage });
  }

  if (body.action === "schedule") {
    if (evaluatorOnly) return NextResponse.json({ error: "EVALUATOR_ONLY" }, { status: 403 });
    if (a.stage !== "interview") return NextResponse.json({ error: "WRONG_STAGE" }, { status: 409 });
    const at = clean(body.at, 16);
    const link = clean(body.link, 400);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at) || at.slice(0, 10) < today) return NextResponse.json({ error: "INVALID_TIME" }, { status: 400 });
    if (link && !/^https:\/\//.test(link)) return NextResponse.json({ error: "INVALID_LINK" }, { status: 400 });
    // A time set by hand replaces a booked slot: the slot is freed for others.
    if (a.nextInterview?.slotId) await adminDb.collection("competencySlots").doc(a.nextInterview.slotId).update({ bookedBy: null, updatedAt: now }).catch(() => undefined);
    const meetLink = link || String(actor.supervisor?.competencyMeetLink || "") || null;
    await ref.update({ nextInterview: { at, link: meetLink, slotId: null, calendarEventId: a.nextInterview?.calendarEventId || null }, updatedAt: now });
    // The evaluator's Google Calendar: a new invitation, or the same event moved.
    const event = await syncInterviewEvent({ assessmentId: a.id, candidateName: a.name, candidateEmail: a.email, evaluatorName: actor.name, evaluatorEmail: actor.email, at, existingEventId: a.nextInterview?.calendarEventId });
    if (event) await ref.update({ "nextInterview.calendarEventId": event.eventId, ...(!meetLink && event.meetLink ? { "nextInterview.link": event.meetLink } : {}) });
    await log(a.id, "scheduled", actor.email, { at });
    const [d, t] = at.split("T");
    await notify({ to: a.email, subject: "موعد مقابلة تقييم الكفاءة", greeting: `مرحبًا ${a.name}`, lines: [`موعد المقابلة: ${d} الساعة ${t} بتوقيت السعودية، ومدتها 30 دقيقة.`, `المحاولة ${interviewsUsed(a) + 1} من ${MAX_INTERVIEWS}.`, ...(meetLink || event?.meetLink ? [`رابط الاجتماع: ${meetLink || event?.meetLink}`] : [])], action: { label: "فتح صفحة الخدمة", path: candidatePath } });
    return NextResponse.json({ success: true });
  }

  if (body.action === "interview") {
    if (evaluatorOnly) return NextResponse.json({ error: "EVALUATOR_ONLY" }, { status: 403 });
    if (a.stage !== "interview") return NextResponse.json({ error: "WRONG_STAGE" }, { status: 409 });
    const result = body.result as Interview["result"];
    if (!result || !["pass", "fail", "absent"].includes(result)) return NextResponse.json({ error: "INVALID_RESULT" }, { status: 400 });
    let scores: number[] | undefined;
    if (result !== "absent") {
      scores = Array.isArray(body.scores) ? body.scores.map(Number) : [];
      if (scores!.length !== INTERVIEW_ITEM_COUNT || scores!.some((s) => !(SCORES as readonly number[]).includes(s))) return NextResponse.json({ error: "SCORES_REQUIRED" }, { status: 400 });
    }
    // The task list: confirmed before and after the session whenever the interview took place.
    const flags = (v: unknown, n: number) => (Array.isArray(v) && v.length === n && v.every((x) => x === true) ? v as boolean[] : null);
    const checks = body.checks && typeof body.checks === "object" ? body.checks as Record<string, unknown> : {};
    const before = flags(checks.before, INTERVIEW_CHECKS.before.length), after = flags(checks.after, INTERVIEW_CHECKS.after.length);
    if (result !== "absent" && (!before || !after)) return NextResponse.json({ error: "CHECKS_REQUIRED" }, { status: 400 });
    const areas = (Array.isArray(body.areas) ? body.areas : []).map((x: unknown) => clean(x, 300)).filter(Boolean).slice(0, 8);
    // The scheduled time, unless the result is recorded before it (then: when it was recorded).
    const scheduled = a.nextInterview?.at;
    const entry: Interview = { at: scheduled && scheduled <= now.slice(0, 16) ? scheduled : now.slice(0, 16), result, ...(scores ? { scores } : {}), comments: clean(body.comments, 3000), ...(areas.length ? { areas } : {}), ...(before && after ? { checks: { before, after } } : {}), recordedAt: now, by: actor.id };
    const next = afterInterview(a, result);
    const credit = next.credit ? creditFor(a, next.credit, now) : null;
    const update: Record<string, unknown> = { interviews: [...(a.interviews || []), entry], stage: next.stage, nextInterview: null, updatedAt: now };
    if (credit) update.credited = credit;
    if (next.stage === "sign") update.verification = { periodStart: (a.intake?.submittedAt || a.createdAt || now).slice(0, 10), periodEnd: today };
    await ref.update(update);
    await log(a.id, `interview_${result}`, actor.email, { attempt: interviewsUsed(a) + 1 });
    const left = MAX_INTERVIEWS - interviewsUsed(a) - 1;
    await notify(result === "pass"
      ? { to: a.email, subject: "اجتياز مقابلة تقييم الكفاءة", greeting: `مبارك ${a.name}`, lines: ["تم اجتياز المقابلة بنجاح.", "يصل نموذج الـ 15 ساعة الموقّع بعد اكتمال التوقيع."], action: { label: "فتح صفحة الخدمة", path: candidatePath } }
      : next.stage === "failed"
        ? { to: a.email, subject: "نتيجة مقابلة تقييم الكفاءة", greeting: `مرحبًا ${a.name}`, lines: ["انتهت محاولتا المقابلة.", "للاستمرار يلزم تجديد الاشتراك، ويمكن التواصل مع سلوكيرا للترتيب."] }
        : { to: a.email, subject: "نتيجة مقابلة تقييم الكفاءة", greeting: `مرحبًا ${a.name}`, lines: [result === "absent" ? "لم تُعقد المقابلة لعدم الحضور، واحتُسبت محاولة." : "لم يتم اجتياز المقابلة هذه المرة، وملاحظات المقيّم في صفحة الخدمة.", `المتبقي: ${attemptsLabel(left)}، ويمكن حجز موعد جديد من صفحة الخدمة.`], action: { label: "فتح صفحة الخدمة", path: candidatePath } });
    return NextResponse.json({ success: true, stage: next.stage });
  }

  if (body.action === "sign") {
    if (evaluatorOnly) return NextResponse.json({ error: "EVALUATOR_ONLY" }, { status: 403 });
    if (a.stage !== "sign") return NextResponse.json({ error: "WRONG_STAGE" }, { status: 409 });
    const attest = Array.isArray(body.attestations) ? body.attestations : [];
    if (attest.length !== ATTESTATIONS.length || attest.some((x: unknown) => x !== true)) return NextResponse.json({ error: "ATTESTATIONS_REQUIRED" }, { status: 400 });
    const periodStart = clean(body.periodStart, 10), periodEnd = clean(body.periodEnd, 10);
    if (!isDay(periodStart) || !isDay(periodEnd) || periodStart > periodEnd || periodEnd > today) return NextResponse.json({ error: "INVALID_PERIOD" }, { status: 400 });
    const nameEn = clean(body.nameEn, 120).replace(/\s+/g, " ");
    // The form asks for the signer's phone; it is kept apart from the public supervisor record.
    const phone = clean(body.phone, 40).replace(/[^\d+]/g, "");
    if (!/^\+?\d{9,15}$/.test(phone)) return NextResponse.json({ error: "PHONE_REQUIRED" }, { status: 400 });
    const sig = signatureOf(actor.supervisor || {}, actor.id, now, today, nameEn, phone);
    if ("error" in sig) return NextResponse.json(sig, { status: 409 });
    const clinical = await clinicalSigner();
    if (!clinical) return NextResponse.json({ error: "NO_CLINICAL_SIGNER" }, { status: 409 });
    await ref.update({ stage: "clinical", verification: { ...(a.verification || {}), periodStart, periodEnd, evaluator: sig }, returnNote: null, updatedAt: now });
    await adminDb.collection("supervisors").doc(actor.id).update({ nameEn: sig.name });
    await adminDb.collection("competencySigners").doc(actor.id).set({ phone }, { merge: true });
    await log(a.id, "evaluator_signed", actor.email);
    // The platform adds the second signature the next day; without a stored signature the supervisor signs by hand.
    if (!(await signerProfile(clinical.id))?.auto) {
      await notify({ to: clinical.email, subject: `نموذج 15 ساعة بانتظار توقيعك: ${a.name}`, greeting: `مرحباً ${clinical.name}`, lines: [`اجتاز ${a.name} تقييم الكفاءة ووقّع المقيّم ${actor.name} على النموذج. التوقيع الثاني لك.`], action: { label: "مراجعة النموذج وتوقيعه", path: `/ar/supervisor-dashboard?section=competency&assessment=${a.id}` } });
    }
    return NextResponse.json({ success: true });
  }

  if (body.action === "clinicalSign") {
    if (actor.role !== "clinical") return NextResponse.json({ error: "CLINICAL_ONLY" }, { status: 403 });
    if ((await signerProfile(actor.id))?.auto) return NextResponse.json({ error: "AUTOMATIC" }, { status: 409 });
    if (a.stage !== "clinical") return NextResponse.json({ error: "WRONG_STAGE" }, { status: 409 });
    const nameEn = clean(body.nameEn, 120).replace(/\s+/g, " ");
    const sig = signatureOf(actor.supervisor || {}, actor.id, now, today, nameEn, (await signerProfile(actor.id))?.phone || "");
    if ("error" in sig) return NextResponse.json(sig, { status: 409 });
    await ref.update({ stage: "send", readyAt: now, "verification.clinical": sig, updatedAt: now });
    await adminDb.collection("supervisors").doc(actor.id).update({ nameEn: sig.name });
    await log(a.id, "clinical_signed", actor.email);
    await announceReady(a);
    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: "UNKNOWN_ACTION" }, { status: 400 });
}
