import "server-only";
import { createHash } from "crypto";
import ExcelJS from "exceljs";
import { adminDb } from "@/lib/firebase/admin";
import { listHoursFiles, readSpreadsheet, type HoursFile } from "@/lib/drive/supervisionDrive";
import { syncTraineeFieldworkTotals } from "@/lib/fieldwork/syncTotals";
import { priorSafeImportBatch } from "@/lib/imports/priorSafeBatch";
import { parseSupervisorWorkbook, sourceId, supervisorWorkbookOwner, type ImportedHour } from "@/lib/imports/supervisorWorkbook";
import { readTraineeTracker, type TrackerActivity } from "@/lib/imports/traineeTracker";
import { normalizeIdentityEmail } from "@/lib/identity/normalize";
import { riyadhToday } from "@/lib/trainee/leave";
import { auditHours, matchByRows, planSupervision, planWork, round2, windowStart, type ExistingHour, type ReviewItem } from "./plan";

/**
 * «وكيل الساعات»: compares the Drive hour files with the system every day.
 * It only ever creates sessions. Nothing is changed, reduced or deleted.
 */
const FILES = "hoursAgentFiles";
const STATE = () => adminDb.collection("hoursAgent").doc("state");
const DISMISSED = "hoursAgentDismissed";
const AUDIT_ID = "system-audit";
/** Stop starting new files after this long; the rest wait for the next run. */
const BUDGET_MS = 40_000;
const LOCK_MS = 90_000;

export type AgentReview = ReviewItem & { traineeId: string; traineeName: string };
type FileRecord = {
  name: string; modifiedTime?: string; checkedDay?: string; kind?: string; traineeId?: string; linkedBy?: string;
  problem?: string | null; ignored?: boolean; recheck?: boolean; review?: AgentReview[]; seen?: string[];
};
type Trainee = { id: string; name: string; email: string; stage: string; supervisorId: string };
type Added = { traineeId: string; traineeName: string; file: string; sessions: number; hours: number; kind: "work" | "supervision" };
export type AgentState = {
  startedAt?: string; finishedAt?: string; lockedUntil?: string; auditDay?: string; error?: string | null;
  listed?: number; checked?: number; remaining?: number; failed?: string[]; recent?: (Added & { at: string })[];
};

const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 32);
const workId = (email: string, row: TrackerActivity) =>
  `legacy_${hash(["legacy-v1", email, row.sourceMonth, row.sourceRow, row.date, row.activityType, row.duration].join("|"))}`;

async function acquire(now: number) {
  return adminDb.runTransaction(async (tx) => {
    const state = (await tx.get(STATE())).data() as AgentState | undefined;
    if (state?.lockedUntil && Date.parse(state.lockedUntil) > now) return false;
    tx.set(STATE(), { startedAt: new Date(now).toISOString(), lockedUntil: new Date(now + LOCK_MS).toISOString() }, { merge: true });
    return true;
  });
}

async function loadContext() {
  const [trainees, supervisors, activities, approvals, snapshots, credits, reconciliations] = await Promise.all([
    adminDb.collection("trainees").select("name", "email", "lifecycleStage", "currentSupervisorId").get(),
    adminDb.collection("supervisors").select("name", "email").get(),
    adminDb.collection("fieldworkActivities").select("traineeId", "date", "startTime", "endTime", "duration", "activityType", "format", "status").get(),
    adminDb.collection("monthlyApprovals").select("traineeId", "month", "locked").get(),
    adminDb.collection("monthlySnapshots").select("traineeId", "month", "lockedAt").get(),
    adminDb.collection("priorSupervisionCredits").select("traineeId", "month", "status").get(),
    adminDb.collection("supervisionReconciliations").select("traineeId", "candidate", "status").get(),
  ]);
  const people = new Map<string, Trainee>(trainees.docs.map((doc) => {
    const d = doc.data();
    return [doc.id, { id: doc.id, name: String(d.name || ""), email: normalizeIdentityEmail(d.email), stage: String(d.lifecycleStage || ""), supervisorId: String(d.currentSupervisorId || "") }];
  }));
  const hours = new Map<string, ExistingHour[]>();
  for (const doc of activities.docs) {
    const d = doc.data();
    const list = hours.get(d.traineeId) || [];
    list.push({ id: doc.id, date: String(d.date || "").slice(0, 10), startTime: d.startTime || "", endTime: d.endTime || "", duration: Number(d.duration || 0), activityType: String(d.activityType || ""), format: d.format || null, status: String(d.status || "") });
    hours.set(d.traineeId, list);
  }
  // The same months the import batch refuses, so they are listed instead of failing the file.
  const locked = new Map<string, Set<string>>();
  const closed = new Map<string, Set<string>>();
  const mark = (map: Map<string, Set<string>>, id: string, month: string) => map.set(id, (map.get(id) || new Set()).add(month));
  approvals.docs.map((d) => d.data()).filter((d) => d.locked).forEach((d) => mark(locked, d.traineeId, d.month));
  snapshots.docs.map((d) => d.data()).filter((d) => d.lockedAt).forEach((d) => mark(locked, d.traineeId, d.month));
  credits.docs.map((d) => d.data()).filter((d) => d.status === "approved").forEach((d) => mark(closed, d.traineeId, d.month));
  reconciliations.docs.map((d) => d.data()).filter((d) => d.status === "pending").forEach((d) => mark(closed, d.traineeId, String(d.candidate?.date || "").slice(0, 7)));
  return {
    people, hours, locked, closed,
    supervisors: supervisors.docs.map((doc) => ({ id: doc.id, name: String(doc.data().name || ""), email: normalizeIdentityEmail(doc.data().email) })),
  };
}
type Context = Awaited<ReturnType<typeof loadContext>>;

const single = <T,>(list: T[]) => (list.length === 1 ? list[0] : null);

async function save(trainee: Trainee, supervisorId: string, rows: { id: string; data: Record<string, unknown> }[], context: Context, reconcile: boolean) {
  const now = new Date().toISOString();
  const batch = priorSafeImportBatch(trainee.id, { protectLockedMonths: true });
  for (const row of rows) {
    batch.create(adminDb.collection("fieldworkActivities").doc(row.id), {
      ...row.data, traineeId: trainee.id, supervisorId, month: String(row.data.date).slice(0, 7),
      status: "approved", reviewerNote: "أضافها وكيل الساعات من ملف Drive", reviewedAt: now, reviewedBy: "hours-agent",
      createdAt: now, updatedAt: now,
    });
  }
  await batch.commit();
  await syncTraineeFieldworkTotals(trainee.id, reconcile ? { reconcileSupervisionCounters: true } : undefined);
  const list = context.hours.get(trainee.id) || [];
  rows.forEach((row) => list.push({ ...(row.data as unknown as ExistingHour), id: row.id, status: "approved" }));
  context.hours.set(trainee.id, list);
}

type Outcome = Pick<FileRecord, "kind" | "traineeId" | "problem" | "recheck"> & { review: AgentReview[]; seen: string[]; added: Added[] };

async function processTracker(file: HoursFile, record: FileRecord, workbook: ExcelJS.Workbook, context: Context, today: string): Promise<Outcome> {
  const tracker = readTraineeTracker(workbook);
  const base = { kind: "tracker", review: [], seen: [], added: [], recheck: false };
  const email = normalizeIdentityEmail(tracker.email);
  const byEmail = email.includes("@") ? single([...context.people.values()].filter((t) => t.email === email)) : null;
  const traineeId = (record.linkedBy && record.traineeId) || byEmail?.id || matchByRows(tracker.activities, context.hours) || "";
  const trainee = context.people.get(traineeId);
  if (!trainee) return { ...base, problem: tracker.activities.length ? `${tracker.name ? `الاسم في الملف ${tracker.name}، و` : ""}البريد ${email.includes("@") ? "غير مسجل في النظام" : "غير مكتوب في الملف"}` : null, recheck: true };
  if (trainee.stage !== "active_service") return { ...base, traineeId, problem: null, recheck: true };
  if (!trainee.supervisorId) return { ...base, traineeId, problem: `${trainee.name} بلا مشرف حالي`, recheck: true };

  const idOf = (row: TrackerActivity) => workId(trainee.email, row);
  const plan = planWork(tracker.activities, context.hours.get(trainee.id) || [], idOf, { today, lockedMonths: context.locked.get(trainee.id) || new Set(), addedBefore: new Set(record.seen || []) });
  if (plan.add.length) await save(trainee, trainee.supervisorId, plan.add.map((row) => ({ id: idOf(row), data: {
    date: row.date, startTime: row.startTime, endTime: row.endTime, duration: row.duration, activityType: row.activityType,
    setting: null, format: null, observedWithClient: false, activityCategory: "other_aba",
    description: row.description.slice(0, 2000) || "ساعات ميدانية موثقة في ملف تتبع الساعات", evidenceNote: "مستورد من ملف تتبع الساعات في Drive",
    legacyImport: { version: 1, sourceMonth: row.sourceMonth, sourceRow: row.sourceRow }, hoursAgent: { fileId: file.id },
  } })), context, false);
  const from = windowStart(today);
  const flagged = new Set(plan.review.map((item) => item.key.slice(item.key.indexOf("_") + 1)));
  const untyped = tracker.untyped.filter((row) => row.date >= "2015-01-01" && row.date <= today);
  if (untyped.length) {
    const hours = round2(untyped.reduce((sum, row) => sum + row.duration, 0));
    const dates = untyped.map((row) => row.date).sort();
    plan.review.push({ key: `untyped_${untyped.length}_${hours}`, kind: "untyped", date: dates[0], hours, detail: `${untyped.length} صف في الملف لم يُكتب فيه نوع النشاط، من ${dates[0]} إلى ${dates[dates.length - 1]}` });
  }
  return {
    ...base, traineeId, problem: null,
    review: plan.review.map((item) => ({ ...item, key: `${trainee.id}_${item.key}`, traineeId: trainee.id, traineeName: trainee.name })),
    recheck: plan.review.length > 0 || tracker.activities.some((row) => row.date > today),
    // Every settled row: if one disappears from the system later, someone removed it on purpose.
    seen: tracker.activities.filter((row) => row.date >= from && row.date <= today).map(idOf).filter((id) => !flagged.has(id)),
    added: plan.add.length ? [{ traineeId: trainee.id, traineeName: trainee.name, file: file.name, kind: "work", sessions: plan.add.length, hours: round2(plan.add.reduce((sum, row) => sum + row.duration, 0)) }] : [],
  };
}

async function processSupervisor(file: HoursFile, record: FileRecord, owner: { name: string; email: string }, workbook: ExcelJS.Workbook, context: Context, today: string): Promise<Outcome> {
  const out: Outcome = { kind: "supervisor", problem: null, review: [], seen: [], added: [], recheck: false };
  const supervisor = owner.email ? single(context.supervisors.filter((s) => s.email === owner.email)) : null;
  if (!supervisor) return { ...out, recheck: true, problem: `ملف مشرف، والبريد ${owner.email ? "غير مسجل في النظام" : "غير مكتوب في الملف"}` };
  const from = windowStart(today);
  const sheets = parseSupervisorWorkbook(workbook, today, { months: new Map(), dates: new Map() }, new Set());
  const unknown: string[] = [];
  for (const sheet of sheets) {
    const current = sheet.hours.filter((row) => row.date >= from);
    if (sheet.ignoredFutureRecords) out.recheck = true;
    const trainee = single([...context.people.values()].filter((t) => t.email === sheet.email));
    if (!trainee || sheets.filter((other) => other.email === sheet.email).length > 1) { if (current.length) unknown.push(sheet.name); continue; }
    if (trainee.stage !== "active_service") continue;
    const push = (items: ReviewItem[]) => items.forEach((item) => out.review.push({ ...item, key: `${trainee.id}_${item.key}`, traineeId: trainee.id, traineeName: trainee.name }));
    const idOf = (row: ImportedHour) => sourceId(supervisor.id, sheet.email, row);
    const existing = context.hours.get(trainee.id) || [];
    const lockedMonths = new Set([...(context.locked.get(trainee.id) || []), ...(context.closed.get(trainee.id) || [])]);
    const plan = planSupervision(sheet.hours, existing, idOf, { today, lockedMonths, addedBefore: new Set(record.seen || []) });
    if (trainee.supervisorId !== supervisor.id) {
      if (plan.add.length) {
        const hours = round2(plan.add.reduce((sum, row) => sum + row.duration, 0));
        push([{ key: `other_${supervisor.id}_${plan.add.length}_${hours}`, kind: "other_supervisor", date: plan.add[0].date, hours, detail: `جلسات في ملف ${supervisor.name}، والمتدرب مسند لمشرف آخر` }]);
      }
      continue;
    }
    if (plan.add.length) {
      await save(trainee, supervisor.id, plan.add.map((row) => ({ id: idOf(row), data: {
        date: row.date, duration: row.duration, activityType: "supervision_indirect", setting: "video", format: row.format, observedWithClient: false,
        description: "جلسة إشراف موثقة في ملف المشرف المعتمد", evidenceNote: "مستورد من ملف المشرف في Drive",
        supervisorHoursImport: { version: 1, sourceFile: file.name, sourceSheet: sheet.sheet, sourceMonth: row.sourceMonth, sourceRow: row.sourceRow }, hoursAgent: { fileId: file.id },
      } })), context, true);
      out.added.push({ traineeId: trainee.id, traineeName: trainee.name, file: file.name, kind: "supervision", sessions: plan.add.length, hours: round2(plan.add.reduce((sum, row) => sum + row.duration, 0)) });
    }
    push(plan.review);
    push(sheet.dateIssues.filter((issue) => (issue.expectedMonth || issue.date.slice(0, 7)) >= from.slice(0, 7)).map((issue) => ({
      key: `undated_${hash([file.id, issue.sheet, issue.cell, issue.raw || ""].join("|"))}`, kind: "undated" as const, date: issue.suggestion || "",
      hours: round2((issue.individual || 0) + (issue.group || 0)), detail: `جلسة إشراف في الخلية ${issue.cell}، تاريخها ${issue.raw ? `مكتوب ${issue.raw}` : "فارغ"}`,
    })));
    const flagged = new Set(plan.review.map((item) => item.key.slice(item.key.indexOf("suphrs_"))));
    out.seen.push(...current.map(idOf).filter((id) => !flagged.has(id)));
  }
  if (unknown.length) out.problem = `متدربون في ملف ${supervisor.name} بريدهم غير مطابق للنظام: ${unknown.join("، ")}`;
  if (out.review.length || out.problem) out.recheck = true;
  return out;
}

export async function runHoursAgent(): Promise<AgentState & { busy?: boolean }> {
  const started = Date.now();
  if (!(await acquire(started))) return { busy: true };
  const now = new Date(started).toISOString();
  const today = riyadhToday();
  const added: Added[] = [];
  const failed: string[] = [];
  let listed = 0, checked = 0, remaining = 0;
  let error: string | null = null;
  let auditDay: string | undefined;
  try {
    const [files, records, state] = await Promise.all([
      listHoursFiles(windowStart(today)),
      adminDb.collection(FILES).get(),
      STATE().get(),
    ]);
    const known = new Map(records.docs.map((doc) => [doc.id, doc.data() as FileRecord]));
    const queue = files.filter((file) => {
      const record = known.get(file.id);
      return !record?.ignored && (!record || record.modifiedTime !== file.modifiedTime || (!!record.recheck && record.checkedDay !== today));
    }).sort((a, b) => Number(known.get(a.id)?.modifiedTime === a.modifiedTime) - Number(known.get(b.id)?.modifiedTime === b.modifiedTime)
      || (known.get(a.id)?.checkedDay || "").localeCompare(known.get(b.id)?.checkedDay || ""));
    listed = files.length;
    remaining = queue.length;
    const auditDue = state.data()?.auditDay !== today;
    if (queue.length || auditDue) {
      const context = await loadContext();
      if (auditDue) {
        const review = [...context.people.values()].filter((t) => t.stage === "active_service")
          .flatMap((t) => auditHours(context.hours.get(t.id) || [], today).map((item) => ({ ...item, key: `${t.id}_system_${item.key}`, traineeId: t.id, traineeName: t.name })));
        await adminDb.collection(FILES).doc(AUDIT_ID).set({ name: "النظام", kind: "audit", review, checkedDay: today });
        auditDay = today;
      }
      for (const file of queue) {
        if (Date.now() - started > BUDGET_MS) break;
        const record = known.get(file.id) || { name: file.name };
        const ref = adminDb.collection(FILES).doc(file.id);
        try {
          const workbook = new ExcelJS.Workbook();
          await workbook.xlsx.load(Buffer.from(await readSpreadsheet(file)) as never);
          const owner = supervisorWorkbookOwner(workbook);
          const result: Outcome = owner ? await processSupervisor(file, record, owner, workbook, context, today)
            : workbook.getWorksheet("Supervisee Information") ? await processTracker(file, record, workbook, context, today)
              : { kind: "other", problem: null, recheck: false, review: [], seen: [], added: [] };
          const { added: rows, seen, ...rest } = result;
          added.push(...rows);
          await ref.set({ ...rest, name: file.name, modifiedTime: file.modifiedTime, checkedDay: today, seen: [...new Set([...(record.seen || []), ...seen])] }, { merge: true });
          checked += 1;
        } catch (fileError) {
          console.error("[hours-agent] file failed", file.id, fileError);
          failed.push(file.name);
          // Tried today; the changed time is not recorded, so the next run tries again after the others.
          await ref.set({ name: file.name, checkedDay: today }, { merge: true });
        }
        remaining -= 1;
      }
    }
    if (added.length) await adminDb.collection("activityLog").add({
      type: "hours_agent", createdAt: now,
      message: `أضاف وكيل الساعات ${added.reduce((sum, row) => sum + row.sessions, 0)} جلسة من ملفات Drive`, meta: { added },
    });
  } catch (runError) {
    console.error("[hours-agent] run failed", runError);
    error = runError instanceof Error ? runError.message.slice(0, 300) : "UNKNOWN";
  }
  const previous = ((await STATE().get()).data() as AgentState | undefined)?.recent || [];
  const result: AgentState = {
    finishedAt: new Date().toISOString(), lockedUntil: now, error, listed, checked, remaining, failed,
    recent: [...added.map((row) => ({ ...row, at: now })), ...previous].slice(0, 60), ...(auditDay ? { auditDay } : {}),
  };
  await STATE().set(result, { merge: true });
  return result;
}

const plainId = (id: string) => !!id && !id.includes("/") && id.length <= 200;

export async function agentReport() {
  const [state, files, dismissed, gaps, trainees] = await Promise.all([
    STATE().get(), adminDb.collection(FILES).get(), adminDb.collection(DISMISSED).get(),
    adminDb.collection("importGaps").where("status", "==", "open").select("traineeId").get(),
    adminDb.collection("trainees").select("name").get(),
  ]);
  const done = new Set(dismissed.docs.map((doc) => doc.id));
  const seen = new Set<string>();
  const review = files.docs.flatMap((doc) => {
    const d = doc.data() as FileRecord;
    return d.ignored ? [] : (d.review || []).map((item) => ({ ...item, source: d.name }));
  }).filter((item) => !done.has(hash(item.key)) && !seen.has(item.key) && seen.add(item.key));
  return {
    state: (state.data() || {}) as AgentState, review, openGaps: gaps.size,
    problems: files.docs.map((doc) => ({ id: doc.id, ...(doc.data() as FileRecord) })).filter((f) => f.problem && !f.ignored)
      .map((f) => ({ id: f.id, name: f.name, kind: f.kind || "", problem: f.problem! })),
    trainees: trainees.docs.map((doc) => ({ id: doc.id, name: String(doc.data().name || "") })).filter((t) => t.name).sort((a, b) => a.name.localeCompare(b.name, "ar")),
  };
}

export async function dismissReview(key: string, by: string) {
  if (!key || key.length > 500) return false;
  await adminDb.collection(DISMISSED).doc(hash(key)).set({ key, by, at: new Date().toISOString() });
  return true;
}

/** Ties a tracker without a usable email to its trainee; the next run reads it again. */
export async function linkFile(fileId: string, traineeId: string, by: string) {
  if (!plainId(fileId) || !plainId(traineeId)) return false;
  const [file, trainee] = await Promise.all([adminDb.collection(FILES).doc(fileId).get(), adminDb.collection("trainees").doc(traineeId).get()]);
  if (!file.exists || !trainee.exists || file.data()?.kind !== "tracker") return false;
  await file.ref.update({ traineeId, linkedBy: by, problem: null, modifiedTime: "", seen: [], review: [] });
  return true;
}

export async function ignoreFile(fileId: string, by: string) {
  if (!plainId(fileId)) return false;
  const file = await adminDb.collection(FILES).doc(fileId).get();
  if (!file.exists) return false;
  await file.ref.update({ ignored: true, ignoredBy: by });
  return true;
}
