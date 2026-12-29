import "server-only";
import { createHash } from "crypto";
import ExcelJS from "exceljs";
import { adminDb } from "@/lib/firebase/admin";
import { canLockFile, listHoursFiles, lockFile, readSpreadsheet, type HoursFile } from "@/lib/drive/supervisionDrive";
import { syncTraineeFieldworkTotals } from "@/lib/fieldwork/syncTotals";
import { priorSafeImportBatch } from "@/lib/imports/priorSafeBatch";
import { parseSupervisorWorkbook, sourceId, supervisorWorkbookOwner, type ImportedHour } from "@/lib/imports/supervisorWorkbook";
import { readTraineeTracker, type TrackerActivity } from "@/lib/imports/traineeTracker";
import { normalizeIdentityEmail } from "@/lib/identity/normalize";
import { riyadhToday } from "@/lib/trainee/leave";
import { AUDIT_ID, confirmedRows, recentAnswers, systemReview } from "@/lib/hourChecks/server";
import { matchByRows, planSupervision, planWork, round2, shouldLock, windowStart, AGENT_END, LOCK_DAY, type ExistingHour, type ReviewItem } from "./plan";

/**
 * «وكيل الساعات»: compares the Drive hour files with the system every day.
 * It only ever creates sessions. Nothing is changed, reduced or deleted.
 * From LOCK_DAY it makes the files view only (when the admin turned that on),
 * reads each one a last time and then stops for good.
 */
const FILES = "hoursAgentFiles";
const STATE = () => adminDb.collection("hoursAgent").doc("state");
const DISMISSED = "hoursAgentDismissed";
/** Stop starting new files after this long; the rest wait for the next run. */
const BUDGET_MS = 40_000;
const LOCK_MS = 90_000;

export type AgentReview = ReviewItem & { traineeId: string; traineeName: string };
type FileRecord = {
  name: string; modifiedTime?: string; checkedDay?: string; kind?: string; traineeId?: string; linkedBy?: string;
  problem?: string | null; ignored?: boolean; recheck?: boolean; review?: AgentReview[]; seen?: string[];
  supervisorId?: string; owner?: string; canLock?: boolean; lockedAt?: string; lockError?: string | null; finalRead?: boolean;
};
type Trainee = { id: string; name: string; email: string; stage: string; supervisorId: string; active: boolean };
type Added = { traineeId: string; traineeName: string; file: string; sessions: number; hours: number; kind: "work" | "supervision" };
export type AgentState = {
  startedAt?: string; finishedAt?: string; lockedUntil?: string; auditDay?: string; error?: string | null;
  listed?: number; checked?: number; remaining?: number; failed?: string[]; recent?: (Added & { at: string })[];
  lockOn?: boolean; stopped?: boolean; locked?: number; toLock?: number;
};

const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 32);
const workId = (email: string, row: TrackerActivity) =>
  `legacy_${hash(["legacy-v1", email, row.sourceMonth, row.sourceRow, row.date, row.activityType, row.duration].join("|"))}`;

async function acquire(now: number) {
  return adminDb.runTransaction(async (tx) => {
    const state = (await tx.get(STATE())).data() as AgentState | undefined;
    if (state?.lockedUntil && Date.parse(state.lockedUntil) > now) return "busy";
    if (state?.stopped) return "stopped";
    tx.set(STATE(), { startedAt: new Date(now).toISOString(), lockedUntil: new Date(now + LOCK_MS).toISOString() }, { merge: true });
    return "ok";
  });
}

const isHoursFile = (record: FileRecord) => record.kind === "tracker" || record.kind === "supervisor";
/** The person who writes in the file; null when it is not known yet. */
function personOf(record: FileRecord, context: Context) {
  return (record.kind === "supervisor" ? context.supervisors.find((s) => s.id === record.supervisorId) : context.people.get(record.traineeId || "")) || null;
}

const manualLock = (owner?: string) => `يُقفل يدويًا من حساب المالك ${owner || ""}`.trim();

async function lock(file: HoursFile, record: FileRecord, update: (id: string, data: Partial<FileRecord>) => Promise<void>) {
  try {
    await lockFile(file, "تسجيل الساعات على منصة سلوكيرا من 1 يناير 2027");
    record.lockedAt = new Date().toISOString();
    await update(file.id, { lockedAt: record.lockedAt, lockError: null });
    return true;
  } catch (error) {
    console.error("[hours-agent] lock failed", file.id, error);
    await update(file.id, { lockError: manualLock(file.owner) });
    return false;
  }
}

async function loadContext() {
  const [trainees, supervisors, activities, approvals, snapshots, credits, reconciliations] = await Promise.all([
    adminDb.collection("trainees").select("name", "email", "lifecycleStage", "currentSupervisorId", "accountStatus").get(),
    adminDb.collection("supervisors").select("name", "email", "hoursFileEmails", "accountStatus", "isActive").get(),
    adminDb.collection("fieldworkActivities").select("traineeId", "date", "startTime", "endTime", "duration", "activityType", "format", "status", "supervisorAnswer").get(),
    adminDb.collection("monthlyApprovals").select("traineeId", "month", "locked").get(),
    adminDb.collection("monthlySnapshots").select("traineeId", "month", "lockedAt").get(),
    adminDb.collection("priorSupervisionCredits").select("traineeId", "month", "status").get(),
    adminDb.collection("supervisionReconciliations").select("traineeId", "candidate", "status").get(),
  ]);
  const people = new Map<string, Trainee>(trainees.docs.map((doc) => {
    const d = doc.data();
    return [doc.id, { id: doc.id, name: String(d.name || ""), email: normalizeIdentityEmail(d.email), stage: String(d.lifecycleStage || ""), supervisorId: String(d.currentSupervisorId || ""), active: d.accountStatus === "active" || d.lifecycleStage === "completed" }];
  }));
  const hours = new Map<string, ExistingHour[]>();
  for (const doc of activities.docs) {
    const d = doc.data();
    const list = hours.get(d.traineeId) || [];
    list.push({ id: doc.id, date: String(d.date || "").slice(0, 10), startTime: d.startTime || "", endTime: d.endTime || "", duration: Number(d.duration || 0), activityType: String(d.activityType || ""), format: d.format || null, status: String(d.status || ""), answered: !!d.supervisorAnswer });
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
    supervisors: supervisors.docs.map((doc) => ({ id: doc.id, name: String(doc.data().name || ""), emails: [doc.data().email, ...(doc.data().hoursFileEmails || [])].map(normalizeIdentityEmail).filter(Boolean), active: doc.data().accountStatus === "active" || doc.data().isActive === false })),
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

type Outcome = Pick<FileRecord, "kind" | "traineeId" | "supervisorId" | "problem" | "recheck"> & { review: AgentReview[]; seen: string[]; added: Added[] };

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
  const supervisor = owner.email ? single(context.supervisors.filter((s) => s.emails.includes(owner.email))) : null;
  if (!supervisor) return { ...out, recheck: true, problem: `ملف مشرف، والبريد ${owner.email ? "غير مسجل في النظام" : "غير مكتوب في الملف"}` };
  out.supervisorId = supervisor.id;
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
  const turn = await acquire(started);
  if (turn !== "ok") return turn === "stopped" ? { stopped: true } : { busy: true };
  const now = new Date(started).toISOString();
  const today = riyadhToday();
  const added: Added[] = [];
  const failed: string[] = [];
  let listed = 0, checked = 0, remaining = 0;
  let error: string | null = null;
  let auditDay: string | undefined;
  let stopped = false;
  let lockCount: { locked?: number; toLock?: number } = {};
  try {
    const state = await STATE().get();
    const lockOn = state.data()?.lockOn === true;
    // Locking covers every hour file, also those nobody has opened for long.
    const [files, records] = await Promise.all([listHoursFiles(lockOn ? "2015-01-01" : windowStart(today)), adminDb.collection(FILES).get()]);
    const known = new Map(records.docs.map((doc) => [doc.id, doc.data() as FileRecord]));
    const update = async (id: string, data: Partial<FileRecord>) => {
      await adminDb.collection(FILES).doc(id).set(data, { merge: true });
      known.set(id, { ...known.get(id)!, ...data });
    };
    if (lockOn) {
      // Before any reading, so slow files never use up the time. Reads only: which files the platform cannot lock itself.
      const inTens = async (list: HoursFile[], work: (file: HoursFile, record: FileRecord) => Promise<void>) => {
        for (let i = 0; i < list.length && Date.now() - started < BUDGET_MS; i += 10) await Promise.all(list.slice(i, i + 10).map((file) => work(file, known.get(file.id)!)));
      };
      const unlocked = files.filter((file) => { const record = known.get(file.id); return !!record && isHoursFile(record) && !record.ignored && !record.lockedAt; });
      await inTens(unlocked.filter((file) => known.get(file.id)?.canLock !== true), async (file) => {
        const canLock = await canLockFile(file).catch((checkError) => { console.error("[hours-agent] lock check failed", file.id, checkError instanceof Error ? checkError.message : checkError); return false; });
        await update(file.id, { canLock, owner: file.owner || "" });
      });
      if (today >= LOCK_DAY) {
        const context = await loadContext();
        // Locked first and read afterwards, so nothing can be typed after the last read.
        await inTens(unlocked.filter((file) => shouldLock(today, personOf(known.get(file.id)!, context))), async (file, record) => {
          if (await lock(file, record, update)) await update(file.id, { recheck: true, checkedDay: "" });
        });
      }
    }
    const queue = files.filter((file) => {
      const record = known.get(file.id);
      // After its last read a locked file is opened again only when the admin links it to a trainee.
      if (record?.finalRead) return !record.ignored && record.modifiedTime === "";
      return !record?.ignored && (!record || record.modifiedTime !== file.modifiedTime || (!!record.recheck && record.checkedDay !== today));
    }).sort((a, b) => Number(known.get(a.id)?.modifiedTime === a.modifiedTime) - Number(known.get(b.id)?.modifiedTime === b.modifiedTime)
      || (known.get(a.id)?.checkedDay || "").localeCompare(known.get(b.id)?.checkedDay || ""));
    listed = files.length;
    remaining = queue.length;
    const auditDue = state.data()?.auditDay !== today;
    if (queue.length || auditDue) {
      const context = await loadContext();
      if (auditDue) {
        const confirmed = await confirmedRows();
        const review = [...context.people.values()].filter((t) => t.stage === "active_service")
          .flatMap((t) => systemReview(t, context.hours.get(t.id) || [], today, confirmed.get(t.id)));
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
          await update(file.id, { ...rest, name: file.name, owner: file.owner || "", modifiedTime: file.modifiedTime, checkedDay: today, seen: [...new Set([...(record.seen || []), ...seen])], ...(record.lockedAt ? { finalRead: true } : {}) });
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
    if (lockOn && today >= LOCK_DAY) {
      const open = () => files.filter((file) => { const record = known.get(file.id); return !record?.ignored && record?.kind !== "other" && !record?.finalRead; });
      const hourFiles = files.filter((file) => isHoursFile(known.get(file.id) || { name: "" }) && !known.get(file.id)?.ignored);
      lockCount = { locked: hourFiles.filter((file) => known.get(file.id)?.lockedAt).length, toLock: hourFiles.filter((file) => !known.get(file.id)?.lockedAt).length };
      remaining = Math.max(remaining, open().filter((file) => known.get(file.id)?.lockedAt).length);
      stopped = open().length === 0;
    }
    if (today >= AGENT_END) stopped = true;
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
    ...lockCount, ...(stopped ? { stopped: true } : {}),
    recent: [...added.map((row) => ({ ...row, at: now })), ...previous].slice(0, 60), ...(auditDay ? { auditDay } : {}),
  };
  await STATE().set(result, { merge: true });
  return result;
}

const plainId = (id: string) => !!id && !id.includes("/") && id.length <= 200;

export async function agentReport() {
  const [state, files, dismissed, gaps, trainees, answers] = await Promise.all([
    STATE().get(), adminDb.collection(FILES).get(), adminDb.collection(DISMISSED).get(),
    adminDb.collection("importGaps").where("status", "==", "open").select("traineeId").get(),
    adminDb.collection("trainees").select("name").get(),
    recentAnswers(),
  ]);
  const done = new Set(dismissed.docs.map((doc) => doc.id));
  const seen = new Set<string>();
  const review = files.docs.flatMap((doc) => {
    const d = doc.data() as FileRecord;
    return d.ignored ? [] : (d.review || []).map((item) => ({ ...item, source: d.name }));
  }).filter((item) => !done.has(hash(item.key)) && !seen.has(item.key) && seen.add(item.key));
  return {
    state: (state.data() || {}) as AgentState, review, answers, openGaps: gaps.size,
    problems: files.docs.map((doc) => ({ id: doc.id, ...(doc.data() as FileRecord) })).filter((f) => f.problem && !f.ignored)
      .map((f) => ({ id: f.id, name: f.name, kind: f.kind || "", problem: f.problem! })),
    lockErrors: files.docs.map((doc) => doc.data() as FileRecord).filter((f) => (f.lockError || f.canLock === false) && !f.lockedAt && !f.ignored)
      .map((f) => ({ name: f.name, error: f.lockError || manualLock(f.owner) })),
    canLock: files.docs.filter((doc) => { const f = doc.data() as FileRecord; return f.canLock === true && !f.lockedAt && !f.ignored; }).length,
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

/** Nothing is locked here; the runs check the files at once and lock them from LOCK_DAY. */
export async function setLocking(on: boolean, by: string) {
  await STATE().set({ lockOn: on, lockChangedBy: by, lockChangedAt: new Date().toISOString() }, { merge: true });
}
