import "server-only";

import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase/admin";
import { getAuthenticatedSupervisor, getAuthenticatedTrainee, requireAdmin } from "@/lib/auth/serverAuth";
import { getAuthenticatedAssistant } from "@/lib/auth/assistantAuth";
import { assistantCanAccessTrainee, type AssistantAccess } from "@/lib/auth/assistantPolicy";
import { sendNewMessageEmail } from "@/lib/email/emailService";
import { currentCandidateAssessment } from "@/lib/competency/server";
import { COMPETENCY_COLLECTION } from "@/lib/competency/model";
import {
  ROLE_LABEL, accessFor, cleanMessage, conversationId, parseConversationId, participants,
  type Access, type ChatMessage, type ChatRole, type ConversationSummary, type ParsedConversation,
} from "./model";

/** `assistant` is set when an administrative assistant writes as the academic advisor, within their scope. */
export interface Actor { role: ChatRole; id: string; name: string; assistant?: AssistantAccess }

const conversations = () => adminDb.collection("conversations");

/** The signed-in user acting in the portal they are on (an admin may also be a supervisor). */
export async function resolveActor(as: unknown): Promise<Actor | null> {
  if (as === "admin") {
    const admin = await requireAdmin();
    return admin ? { role: "admin", id: "admin", name: "المرشد الأكاديمي" } : null;
  }
  if (as === "assistant") {
    const assistant = await getAuthenticatedAssistant();
    return assistant ? { role: "admin", id: "admin", name: "المرشد الأكاديمي", assistant } : null;
  }
  if (as === "supervisor") {
    const supervisor = await getAuthenticatedSupervisor();
    return supervisor ? { role: "supervisor", id: supervisor.id, name: supervisor.name || "المشرف" } : null;
  }
  if (as === "candidate") {
    const assessment = await currentCandidateAssessment();
    return assessment ? { role: "candidate", id: assessment.id, name: assessment.name || "المتدرب" } : null;
  }
  if (as === "trainee") {
    const trainee = await getAuthenticatedTrainee();
    return trainee ? { role: "trainee", id: trainee.id, name: trainee.name || "المتدرب" } : null;
  }
  return null;
}

async function people(parsed: ParsedConversation) {
  // A competency thread: the candidate is the assessment, the supervisor is its current evaluator.
  if (parsed.kind === "ce") {
    const doc = parsed.assessmentId ? await adminDb.collection(COMPETENCY_COLLECTION).doc(parsed.assessmentId).get() : null;
    const assessment = doc?.exists ? ({ id: doc.id, ...doc.data() } as Record<string, any>) : null;
    const evaluator = assessment?.evaluatorId ? await adminDb.collection("supervisors").doc(String(assessment.evaluatorId)).get() : null;
    return { trainee: null, assessment, supervisor: evaluator?.exists ? ({ id: evaluator.id, ...evaluator.data() } as Record<string, any>) : null };
  }
  const [trainee, supervisor] = await Promise.all([
    parsed.traineeId ? adminDb.collection("trainees").doc(parsed.traineeId).get() : null,
    parsed.supervisorId ? adminDb.collection("supervisors").doc(parsed.supervisorId).get() : null,
  ]);
  return {
    trainee: trainee?.exists ? ({ id: trainee.id, ...trainee.data() } as Record<string, any>) : null,
    supervisor: supervisor?.exists ? ({ id: supervisor.id, ...supervisor.data() } as Record<string, any>) : null,
    assessment: null as Record<string, any> | null,
  };
}

export async function openConversation(id: unknown, actor: Actor) {
  const parsed = parseConversationId(id);
  if (!parsed) return null;
  const found = await people(parsed);
  if ((parsed.traineeId && !found.trainee) || (parsed.supervisorId && !found.supervisor) || (parsed.kind === "ce" && !found.assessment)) return null;
  if (actor.assistant && (parsed.kind !== "at" || !found.trainee || !assistantCanAccessTrainee(actor.assistant, found.trainee))) return null;
  const access = accessFor(parsed, actor, found.trainee, found.assessment as { evaluatorId?: string | null } | null);
  if (!access) return null;
  return { id: String(id), parsed, access, ...found };
}

function titleFor(parsed: ParsedConversation, viewer: ChatRole, names: { trainee?: string; supervisor?: string }) {
  if (parsed.kind === "ce") {
    if (viewer === "admin") return { title: `${names.supervisor || "المقيّم"} · ${names.trainee || "المتدرب"}`, subtitle: "تقييم الكفاءة" };
    return viewer === "supervisor"
      ? { title: names.trainee || "المتدرب", subtitle: "تقييم الكفاءة" }
      : { title: names.supervisor || "المقيّم", subtitle: "مقيّمك في تقييم الكفاءة" };
  }
  if (parsed.kind === "st") {
    if (viewer === "admin") return { title: `${names.supervisor || "المشرف"} · ${names.trainee || "المتدرب"}`, subtitle: "مشرف ومتدرب" };
    return viewer === "supervisor"
      ? { title: names.trainee || "المتدرب", subtitle: "متدرب" }
      : { title: names.supervisor || "المشرف", subtitle: "مشرفك" };
  }
  if (viewer === "admin") return parsed.kind === "at"
    ? { title: names.trainee || "متدرب", subtitle: "متدرب" }
    : { title: names.supervisor || "مشرف", subtitle: "مشرف" };
  return { title: "المرشد الأكاديمي", subtitle: "للاستفسارات والمتابعة" };
}

function summary(id: string, data: Record<string, any> | undefined, parsed: ParsedConversation, viewer: ChatRole, access: Exclude<Access, null>, names: { trainee?: string; supervisor?: string }): ConversationSummary {
  return {
    id,
    kind: parsed.kind,
    ...titleFor(parsed, viewer, { trainee: data?.traineeName || names.trainee, supervisor: data?.supervisorName || names.supervisor }),
    supervisorId: parsed.supervisorId,
    traineeId: parsed.traineeId,
    lastMessage: data?.lastMessage || null,
    unread: access === "write" ? Number(data?.unread?.[viewer] || 0) : 0,
    access,
    empty: !data?.lastMessage,
  };
}

const byRecent = (a: ConversationSummary, b: ConversationSummary) =>
  b.unread - a.unread || String(b.lastMessage?.at || "").localeCompare(String(a.lastMessage?.at || "")) || a.title.localeCompare(b.title, "ar");

/** Every thread the actor can open, including the ones not started yet. */
export async function listConversations(actor: Actor): Promise<ConversationSummary[]> {
  if (actor.assistant) {
    const assistant = actor.assistant;
    const snap = await conversations().orderBy("updatedAt", "desc").limit(300).get();
    const threads = snap.docs.filter((doc) => parseConversationId(doc.id)?.kind === "at");
    const trainees = threads.length ? await adminDb.getAll(...threads.map((doc) => adminDb.collection("trainees").doc(String(parseConversationId(doc.id)!.traineeId)))) : [];
    return threads.flatMap((doc, i) => trainees[i]?.exists && assistantCanAccessTrainee(assistant, trainees[i].data()!)
      ? [summary(doc.id, doc.data(), parseConversationId(doc.id)!, "admin", "write", { trainee: trainees[i].data()?.name })] : []).sort(byRecent);
  }
  if (actor.role === "admin") {
    const snap = await conversations().orderBy("updatedAt", "desc").limit(300).get();
    return snap.docs.flatMap((doc) => {
      const parsed = parseConversationId(doc.id);
      return parsed ? [summary(doc.id, doc.data(), parsed, "admin", parsed.kind === "st" || parsed.kind === "ce" ? "read" : "write", {})] : [];
    }).sort(byRecent);
  }
  if (actor.role === "supervisor") {
    const [traineesSnap, convSnap, me] = await Promise.all([
      adminDb.collection("trainees").where("currentSupervisorId", "==", actor.id).get(),
      conversations().where("supervisorId", "==", actor.id).get(),
      adminDb.collection("supervisors").doc(actor.id).get(),
    ]);
    const existing = new Map(convSnap.docs.map((doc) => [doc.id, doc.data()]));
    const adminId = conversationId("as", { supervisorId: actor.id });
    const list: ConversationSummary[] = [summary(adminId, existing.get(adminId), parseConversationId(adminId)!, "supervisor", "write", {})];
    for (const doc of traineesSnap.docs) {
      const trainee = doc.data();
      if (trainee.isDemo) continue;
      const id = conversationId("st", { supervisorId: actor.id, traineeId: doc.id });
      list.push(summary(id, existing.get(id), parseConversationId(id)!, "supervisor", "write", { trainee: trainee.name, supervisor: me.data()?.name }));
    }
    // Competency candidates linked to this evaluator, while their assessment is open.
    if (me.data()?.competencyEvaluator === true) {
      const assessments = await adminDb.collection(COMPETENCY_COLLECTION).where("evaluatorId", "==", actor.id).get();
      const open = assessments.docs.filter((d) => !["done", "withdrawn", "failed"].includes(String(d.data().stage)));
      const threads = await Promise.all(open.map((d) => conversations().doc(conversationId("ce", { assessmentId: d.id })).get()));
      open.forEach((d, i) => list.push(summary(threads[i].id, threads[i].data(), parseConversationId(threads[i].id)!, "supervisor", "write", { trainee: d.data().name, supervisor: me.data()?.name })));
    }
    return list.sort(byRecent);
  }
  if (actor.role === "candidate") {
    const id = conversationId("ce", { assessmentId: actor.id });
    const [doc, assessment] = await Promise.all([conversations().doc(id).get(), adminDb.collection(COMPETENCY_COLLECTION).doc(actor.id).get()]);
    const evaluator = assessment.data()?.evaluatorId ? await adminDb.collection("supervisors").doc(String(assessment.data()!.evaluatorId)).get() : null;
    return [summary(id, doc.data(), parseConversationId(id)!, "candidate", "write", { trainee: actor.name, supervisor: evaluator?.data()?.name })];
  }
  const trainee = await adminDb.collection("trainees").doc(actor.id).get();
  const supervisorId = trainee.data()?.currentSupervisorId || null;
  const ids = [conversationId("at", { traineeId: actor.id }), ...(supervisorId ? [conversationId("st", { supervisorId, traineeId: actor.id })] : [])];
  const [docs, supervisor] = await Promise.all([
    Promise.all(ids.map((id) => conversations().doc(id).get())),
    supervisorId ? adminDb.collection("supervisors").doc(supervisorId).get() : null,
  ]);
  return docs.map((doc) => summary(doc.id, doc.data(), parseConversationId(doc.id)!, "trainee", "write", { supervisor: supervisor?.data()?.name })).sort(byRecent);
}

export async function unreadCount(actor: Actor) {
  if (actor.role === "admin" && !actor.assistant) {
    const snap = await conversations().where("unread.admin", ">", 0).get();
    return snap.docs.reduce((sum, doc) => sum + Number(doc.data().unread?.admin || 0), 0);
  }
  if (actor.role === "supervisor") {
    // Only threads with something unread for a supervisor (a handful), not every trainee and thread.
    const snap = await conversations().where("unread.supervisor", ">", 0).get();
    let total = 0;
    const competency: { id: string; n: number }[] = [];
    for (const doc of snap.docs) {
      const data = doc.data();
      const n = Number(data.unread?.supervisor || 0);
      const parsed = parseConversationId(doc.id);
      if (!parsed) continue;
      if (parsed.kind === "ce" && parsed.assessmentId) competency.push({ id: parsed.assessmentId, n });
      else if (parsed.supervisorId === actor.id) total += n;
    }
    if (competency.length) {
      const docs = await Promise.all(competency.map((c) => adminDb.collection(COMPETENCY_COLLECTION).doc(c.id).get()));
      docs.forEach((d, i) => { if (d.data()?.evaluatorId === actor.id) total += competency[i].n; });
    }
    return total;
  }
  const list = await listConversations(actor);
  return list.reduce((sum, item) => sum + item.unread, 0);
}

type Opened = NonNullable<Awaited<ReturnType<typeof openConversation>>>;

/** Messages of a thread, oldest first; reading clears the viewer's unread count. */
export async function readThread(opened: Opened, actor: Actor, since?: string | null) {
  const ref = conversations().doc(opened.id);
  const doc = await ref.get();
  // A poll with the newest message the viewer already has: read only what came after it.
  const latest = String(doc.data()?.lastMessage?.at || "");
  const unchanged = !!since && (!doc.exists || latest <= since);
  const messagesSnap = unchanged
    ? null
    : since
      ? await ref.collection("messages").where("createdAt", ">", since).orderBy("createdAt", "desc").limit(300).get()
      : await ref.collection("messages").orderBy("createdAt", "desc").limit(300).get();
  const messages: ChatMessage[] = (messagesSnap?.docs || []).reverse().map((m) => {
    const data = m.data();
    const authorName = actor.role === "admin" && data.senderRole === "admin" && data.authorName ? { authorName: String(data.authorName) } : {};
    return { id: m.id, senderRole: data.senderRole, senderId: data.senderId, senderName: data.senderName, text: data.text, createdAt: data.createdAt, ...authorName };
  });
  if (doc.exists && opened.access === "write" && Number(doc.data()?.unread?.[actor.role] || 0) > 0)
    await ref.update({ [`unread.${actor.role}`]: 0, [`lastReadAt.${actor.role}`]: new Date().toISOString() });
  const conversation = summary(opened.id, doc.data(), opened.parsed, actor.role, opened.access, { trainee: opened.trainee?.name || opened.assessment?.name, supervisor: opened.supervisor?.name });
  return { conversation: { ...conversation, unread: 0 }, messages, partial: !!since };
}

export async function sendMessage(opened: Opened, actor: Actor, rawText: unknown) {
  if (opened.access !== "write") return { error: "READ_ONLY" as const };
  const cleaned = cleanMessage(rawText);
  if ("error" in cleaned) return { error: cleaned.error };
  const now = new Date().toISOString();
  const ref = conversations().doc(opened.id);
  const messageRef = ref.collection("messages").doc();
  const recipients = participants(opened.parsed.kind).filter((role) => role !== actor.role);
  const message: ChatMessage = { id: messageRef.id, senderRole: actor.role, senderId: actor.id, senderName: actor.name, text: cleaned.text, createdAt: now };

  const firstUnread = await adminDb.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    const unread = current.data()?.unread || {};
    tx.set(ref, {
      kind: opened.parsed.kind,
      supervisorId: opened.parsed.supervisorId,
      traineeId: opened.parsed.traineeId,
      traineeName: opened.trainee?.name || opened.assessment?.name || null,
      ...(opened.parsed.kind === "ce" ? { assessmentId: opened.parsed.assessmentId } : {}),
      supervisorName: opened.supervisor?.name || null,
      lastMessage: { text: cleaned.text.slice(0, 160), at: now, senderRole: actor.role },
      updatedAt: now,
      ...(current.exists ? {} : { createdAt: now }),
      unread: Object.fromEntries([
        ...participants(opened.parsed.kind).map((role) => [role, role === actor.role ? 0 : FieldValue.increment(1)]),
      ]),
    }, { merge: true });
    tx.set(messageRef, {
      senderRole: message.senderRole, senderId: message.senderId, senderName: message.senderName, text: message.text, createdAt: now,
      // Internal record of who wrote an advisor reply; never shown to the trainee.
      ...(actor.assistant ? { authorId: actor.assistant.id, authorName: actor.assistant.name, authorRole: "administrative_assistant" } : {}),
    });
    if (actor.assistant) tx.create(adminDb.collection("activityLog").doc(), {
      type: "assistant_message_sent", actorId: actor.assistant.id, actorName: actor.assistant.name, actorRole: "administrative_assistant",
      traineeId: opened.parsed.traineeId, message: "رد المساعد الإداري في محادثة المرشد الأكاديمي", meta: { conversationId: opened.id }, createdAt: now,
    });
    return recipients.filter((role) => !Number(unread[role] || 0));
  });

  // One email per unread streak: only when the recipient had nothing unread here.
  await Promise.all(firstUnread.map(async (role) => {
    const email = role === "admin" ? process.env.ADMIN_EMAIL : role === "trainee" ? opened.trainee?.email : role === "candidate" ? opened.assessment?.email : opened.supervisor?.email;
    if (!email) return;
    const chat = encodeURIComponent(opened.id);
    const portal = role === "admin" ? `admin/messages?chat=${chat}` : role === "supervisor" ? `supervisor-dashboard?section=messages&chat=${chat}` : role === "candidate" ? "competency?chat=1" : `trainee-dashboard?tab=messages&chat=${chat}`;
    try {
      await sendNewMessageEmail({ to: String(email), fromName: actor.role === "admin" ? ROLE_LABEL.admin : actor.name, preview: cleaned.text, path: `/ar/${portal}` });
    } catch (error) {
      console.error("[messages] email failed", error);
    }
  }));
  return { message };
}

