import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { FieldValue } from "firebase-admin/firestore";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { getAuthenticatedAssistant } from "@/lib/auth/assistantAuth";
import { assistantCanAccessSupervisor } from "@/lib/auth/assistantPolicy";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { syncTraineeFieldworkTotals } from "@/lib/fieldwork/syncTotals";
import { priorSafeImportBatch } from "@/lib/imports/priorSafeBatch";
import { normalizeIdentityPhone } from "@/lib/identity/normalize";
import { workbookDate } from "@/lib/imports/workbookDates";
import { correctionKey, email, parseSupervisorWorkbook, sourceId, supervisorWorkbookOwner, type Corrections, type ParsedTrainee } from "@/lib/imports/supervisorWorkbook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function readCorrections(value: FormDataEntryValue | null, today: string): Corrections | null {
  if (value === null) return { months: new Map(), dates: new Map() };
  if (typeof value !== "string" || value.length > 200000) return null;
  try {
    const input = JSON.parse(value);
    const read = (entries: unknown, month: boolean) => {
      if (!Array.isArray(entries) || entries.length > 3000) throw new Error("INVALID_CORRECTIONS");
      const result = new Map<string, string>();
      for (const entry of entries) {
        if (!entry || typeof entry.sheet !== "string" || !entry.sheet || entry.sheet.length > 31 ||
          typeof entry.cell !== "string" || !/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(entry.cell) || typeof entry.value !== "string") throw new Error("INVALID_CORRECTIONS");
        const valid = month ? /^\d{4}-(0[1-9]|1[0-2])$/.test(entry.value) && entry.value <= today.slice(0, 7)
          : /^\d{4}-\d{2}-\d{2}$/.test(entry.value) && workbookDate(entry.value) === entry.value && entry.value <= today;
        const key = correctionKey(entry.sheet, entry.cell);
        if (!valid || result.has(key)) throw new Error("INVALID_CORRECTIONS");
        result.set(key, entry.value);
      }
      return result;
    };
    return { months: read(input.months, true), dates: read(input.dates, false) };
  } catch { return null; }
}

function fingerprint(date: string, duration: number, format: string) {
  return `${date}|${Number(duration).toFixed(3)}|${format}`;
}

function identityKey(kind: "email" | "phone", value: string) {
  return `${kind}_${createHash("sha256").update(value).digest("hex")}`;
}

export async function POST(request: NextRequest) {
  const admin = await requireAdmin();
  const assistant = admin ? null : await getAuthenticatedAssistant();
  if (!admin && !assistant) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const form = await request.formData();
    const file = form.get("file");
    const supervisorId = String(form.get("supervisorId") || "").trim();
    const commit = form.get("commit") === "true";
    if (assistant && (commit || !assistantCanAccessSupervisor(assistant, supervisorId))) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".xlsx") || !supervisorId) {
      return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
    }
    if (file.size > 15 * 1024 * 1024) return NextResponse.json({ error: "FILE_TOO_LARGE" }, { status: 413 });

    const supervisorSnap = await adminDb.collection("supervisors").doc(supervisorId).get();
    if (!supervisorSnap.exists) return NextResponse.json({ error: "SUPERVISOR_NOT_FOUND" }, { status: 404 });
    const supervisor = supervisorSnap.data() || {};

    const workbook = new ExcelJS.Workbook();
    const bytes = Buffer.from(await file.arrayBuffer());
    await workbook.xlsx.load(bytes as never);
    const owner = supervisorWorkbookOwner(workbook);
    if (!owner) return NextResponse.json({ error: "UNSUPPORTED_SUPERVISOR_FILE" }, { status: 400 });
    const { name: fileName, email: fileEmail } = owner;
    if (!fileEmail || fileEmail !== String(supervisor.email || "").trim().toLowerCase()) {
      return NextResponse.json({
        error: "SUPERVISOR_FILE_MISMATCH",
        expected: { name: supervisor.name, email: supervisor.email },
        found: { name: fileName, email: fileEmail },
      }, { status: 409 });
    }

    const today = new Date().toISOString().slice(0, 10);
    const corrections = readCorrections(form.get("corrections"), today);
    if (!corrections) return NextResponse.json({ error: "INVALID_CORRECTIONS" }, { status: 400 });
    const usedCorrections = new Set<string>();
    const parsed = parseSupervisorWorkbook(workbook, today, corrections, usedCorrections);
    const hasCorrections = corrections.months.size + corrections.dates.size > 0;
    if (usedCorrections.size !== corrections.months.size + corrections.dates.size)
      return NextResponse.json({ error: "INVALID_CORRECTIONS" }, { status: 400 });

    const traineeSnapshots = await adminDb.collection("trainees").get();
    const traineesByEmail = new Map<string, FirebaseFirestore.DocumentSnapshot>();
    const traineesByPhone = new Map<string, FirebaseFirestore.DocumentSnapshot>();
    const existingEmailCounts = new Map<string, number>();
    traineeSnapshots.docs.forEach((doc) => {
      const data = doc.data();
      const traineeEmail = email(data.email);
      const traineePhone = normalizeIdentityPhone(data.phone);
      if (traineeEmail) {
        traineesByEmail.set(traineeEmail, doc);
        existingEmailCounts.set(
          traineeEmail,
          (existingEmailCounts.get(traineeEmail) || 0) + 1,
        );
      }
      if (traineePhone) traineesByPhone.set(traineePhone, doc);
    });
    const fileEmailCounts = new Map<string, number>();
    const filePhoneCounts = new Map<string, number>();
    parsed.forEach((item) => {
      fileEmailCounts.set(item.email, (fileEmailCounts.get(item.email) || 0) + 1);
      if (item.phone) filePhoneCounts.set(item.phone, (filePhoneCounts.get(item.phone) || 0) + 1);
    });
    const conflicts: Array<Record<string, unknown>> = [];
    const matched: ParsedTrainee[] = [];
    const pendingCreation: ParsedTrainee[] = [];
    for (const item of parsed) {
      const existingByEmail = traineesByEmail.get(item.email);
      const existingByPhone = item.phone ? traineesByPhone.get(item.phone) : undefined;
      let reason = "";
      if ((fileEmailCounts.get(item.email) || 0) > 1) reason = "DUPLICATE_EMAIL_IN_FILE";
      else if ((existingEmailCounts.get(item.email) || 0) > 1) reason = "DUPLICATE_EMAIL_IN_SYSTEM";
      else if (item.phone && (filePhoneCounts.get(item.phone) || 0) > 1) reason = "DUPLICATE_PHONE_IN_FILE";
      else if (existingByEmail && existingByPhone && existingByEmail.id !== existingByPhone.id)
        reason = "IDENTITY_CONFLICT";
      else if (existingByPhone && email(existingByPhone.data()?.email) !== item.email)
        reason = "PHONE_ALREADY_USED";
      else if (existingByEmail && existingByEmail.data()?.currentSupervisorId !== supervisorId)
        reason = "ASSIGNED_TO_ANOTHER_SUPERVISOR";
      if (reason) conflicts.push({ name: item.name, email: item.email, phone: item.phone, reason });
      else if (existingByEmail) matched.push(item);
      else pendingCreation.push(item);
    }
    const assignedByEmail = new Map(
      matched.map((item) => [item.email, traineesByEmail.get(item.email)!]),
    );
    const preview = {
      supervisor: { id: supervisorId, name: supervisor.name, email: supervisor.email, publicProfileId: supervisor.publicProfileId || null },
      sourceFile: file.name,
      dateIssues: parsed.flatMap(item => item.dateIssues),
      months: [...new Set(parsed.flatMap(item => item.hours.map(row => row.date.slice(0, 7))))].sort().map(month => ({
        month, hours: parsed.reduce((sum, item) => sum + item.hours.filter(row => row.date.startsWith(month)).reduce((total, row) => total + row.duration, 0), 0),
      })),
      ignoredFutureRecords: parsed.reduce((sum, item) => sum + item.ignoredFutureRecords, 0),
      matched: matched.map((item) => ({ name: item.name, email: item.email, phone: item.phone, license: item.license, records: item.hours.length, hours: item.hours.reduce((sum, row) => sum + row.duration, 0), ignoredFutureRecords: item.ignoredFutureRecords })),
      pendingCreation: pendingCreation.map((item) => ({ name: item.name, email: item.email, phone: item.phone, license: item.license, records: item.hours.length, hours: item.hours.reduce((sum, row) => sum + row.duration, 0), ignoredFutureRecords: item.ignoredFutureRecords })),
      conflicts,
    };
    const previewToken = createHash("sha256").update(bytes).update(JSON.stringify({
      supervisorId, adminId: admin?.uid || assistant!.id, corrections: [[...corrections.months].sort(), [...corrections.dates].sort()], preview,
    })).digest("hex");
    if (!commit) return NextResponse.json({ ok: true, preview, previewToken });
    if (!admin) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    // The admin may import everything that is ready and hand the rest on:
    // unresolved dates go to the supervisor to complete, and trainees in
    // conflict are left out and listed. Both need a fresh preview.
    const deferUnresolved = form.get("deferUnresolved") === "true";
    const skipConflicts = form.get("skipConflicts") === "true";
    if ((deferUnresolved || skipConflicts || hasCorrections) && form.get("previewToken") !== previewToken)
      return NextResponse.json({ error: "IMPORT_PREVIEW_CHANGED", preview }, { status: 409 });
    if (preview.dateIssues.length && !deferUnresolved) return NextResponse.json({ error: "SUPERVISOR_IMPORT_DATE_CONFLICT", preview }, { status: 409 });
    if (conflicts.length && !skipConflicts) return NextResponse.json({ error: "TRAINEE_IDENTITY_CONFLICTS", preview }, { status: 409 });
    if (!matched.length && !pendingCreation.length)
      return NextResponse.json({ error: "NO_TRAINEES_FOUND", preview }, { status: 409 });

    const now = new Date().toISOString();
    const createdAccounts: Array<Record<string, unknown>> = [];
    for (const item of pendingCreation) {
      try {
        await adminAuth.getUserByEmail(item.email);
        return NextResponse.json(
          { error: "AUTH_EMAIL_ALREADY_USED", email: item.email, preview },
          { status: 409 },
        );
      } catch (lookupError: any) {
        if (lookupError?.code !== "auth/user-not-found") throw lookupError;
      }
    }
    for (const item of pendingCreation) {
      const traineeRef = adminDb.collection("trainees").doc();
      const authUser = await adminAuth.createUser({
        email: item.email,
        displayName: item.name,
        emailVerified: false,
      });
      try {
        await adminAuth.setCustomUserClaims(authUser.uid, {
          role: "trainee",
          traineeId: traineeRef.id,
        });
        const startDate = item.hours
          .map((row) => row.date)
          .sort()[0] || now.slice(0, 10);
        const requiredHours = item.license === "QASP-S" ? 1000 : 2000;
        const supervisionTargetHours = item.license === "QASP-S" ? 50 : 100;
        const emailKeyRef = adminDb.collection("identityKeys").doc(identityKey("email", item.email));
        const phoneKeyRef = item.phone
          ? adminDb.collection("identityKeys").doc(identityKey("phone", item.phone))
          : null;
        await adminDb.runTransaction(async (transaction) => {
          const emailKey = await transaction.get(emailKeyRef);
          const phoneKey = phoneKeyRef ? await transaction.get(phoneKeyRef) : null;
          if (emailKey.exists || phoneKey?.exists) throw new Error("IDENTITY_KEY_EXISTS");
          transaction.create(traineeRef, {
            name: item.name,
            email: item.email,
            phone: item.phone,
            license: item.license,
            requiredHours,
            fieldworkTargetHours: requiredHours,
            supervisionTargetHours,
            status: "active",
            lifecycleStage: "active_service",
            lifecycleStageChangedAt: now,
            serviceAccessEnabled: true,
            onboardingStage: null,
            currentSupervisorId: supervisorId,
            assignmentStatus: "active",
            authUid: authUser.uid,
            accountStatus: "prepared",
            fieldworkStartDate: startDate,
            courseworkStartDate: startDate,
            totalIndividualHours: 0,
            totalGroupHours: 0,
            totalHours: 0,
            createdAt: now,
            updatedAt: now,
            supervisorHoursImport: { version: 1, sourceFile: file.name, importedAt: now },
          });
          transaction.create(emailKeyRef, { kind: "email", value: item.email, traineeId: traineeRef.id, createdAt: now });
          if (phoneKeyRef) {
            transaction.create(phoneKeyRef, { kind: "phone", value: item.phone, traineeId: traineeRef.id, createdAt: now });
          }
          transaction.set(adminDb.collection("assignments").doc(`supervisor_hours_${traineeRef.id}_${supervisorId}`), {
            traineeId: traineeRef.id,
            supervisorId,
            startDate,
            notes: "إنشاء تلقائي من ملف ساعات المشرف",
            createdAt: now,
            createdBy: admin.email || "admin",
            adminOverride: true,
            status: "active",
          });
        });
      } catch (creationError) {
        await adminAuth.deleteUser(authUser.uid).catch(() => undefined);
        throw creationError;
      }
      assignedByEmail.set(item.email, await traineeRef.get());
      matched.push(item);
      createdAccounts.push({ traineeId: traineeRef.id, name: item.name, email: item.email, phone: item.phone });
    }
    const results: Array<Record<string, unknown>> = [];
    for (const item of matched) {
      const traineeDoc = assignedByEmail.get(item.email)!;
      const existingSnap = await adminDb.collection("fieldworkActivities")
        .where("traineeId", "==", traineeDoc.id)
        .where("supervisorId", "==", supervisorId)
        .get();
      // The uploaded supervisor workbook is authoritative for previously imported
      // supervision history. Replace those rows, but preserve sessions entered
      // directly through the platform.
      const priorImportedDocs = existingSnap.docs.filter((doc) => {
        const row = doc.data();
        return String(row.activityType || "").startsWith("supervision_")
          && (row.supervisorHoursImport?.version === 1 || row.legacyImport?.version === 1);
      });
      const priorImportedIds = new Set(priorImportedDocs.map((doc) => doc.id));
      const replacementIds = new Set(
        item.hours.map((row) => sourceId(supervisorId, item.email, row)),
      );
      const manualFingerprintCounts = new Map<string, number>();
      existingSnap.docs
        .filter((doc) => hasCorrections ? !replacementIds.has(doc.id) : !priorImportedIds.has(doc.id))
        .map((doc) => doc.data())
        .filter((row) => String(row.activityType || "").startsWith("supervision_"))
        .forEach((row) => {
          const fp = fingerprint(String(row.date || "").slice(0, 10), Number(row.duration || 0), String(row.format || "individual"));
          manualFingerprintCounts.set(fp, (manualFingerprintCounts.get(fp) || 0) + 1);
        });
      let created = 0;
      let updated = 0;
      let unchanged = 0;
      for (let offset = 0; offset < item.hours.length; offset += 400) {
        const batch = priorSafeImportBatch(traineeDoc.id, { protectLockedMonths: hasCorrections });
        const chunk = item.hours.slice(offset, offset + 400);
        const refs = chunk.map((row) => adminDb.collection("fieldworkActivities").doc(sourceId(supervisorId, item.email, row)));
        const managed = await adminDb.getAll(...refs);
        chunk.forEach((row, index) => {
          const fp = fingerprint(row.date, row.duration, row.format);
          const ref = refs[index];
          const matchingManualRows = manualFingerprintCounts.get(fp) || 0;
          if (!managed[index].exists && matchingManualRows > 0) {
            manualFingerprintCounts.set(fp, matchingManualRows - 1);
            unchanged += 1;
            return;
          }
          // The supervisor's own answer about this session is newer than the workbook.
          if (managed[index].data()?.supervisorAnswer) { unchanged += 1; return; }
          const payload = {
            traineeId: traineeDoc.id,
            supervisorId,
            date: row.date,
            month: row.date.slice(0, 7),
            duration: row.duration,
            activityType: "supervision_indirect",
            setting: "video",
            format: row.format,
            observedWithClient: false,
            description: "جلسة إشراف موثقة في ملف المشرف المعتمد",
            evidenceNote: `مستورد من ملف المشرف: ${file.name}`,
            status: "approved",
            reviewerNote: "اعتماد إداري من تحديث ملف المشرف",
            reviewedAt: now,
            reviewedBy: admin.email || "admin",
            updatedAt: now,
            supervisorHoursImport: { version: 1, sourceFile: file.name, sourceSheet: item.sheet, sourceMonth: row.sourceMonth, sourceRow: row.sourceRow,
              ...(row.correction ? { dateCorrection: { ...row.correction, correctedBy: admin.uid, correctedAt: now } } : {}) },
          };
          if (managed[index].exists) {
            batch.set(ref, payload, { merge: true });
            updated += 1;
          } else {
            batch.create(ref, { ...payload, createdAt: now });
            created += 1;
          }
        });
        await batch.commit();
      }
      // Keep the previous import intact until every replacement row is safely
      // written. If a write fails, a retry remains possible without data loss.
      // Corrections adjust this workbook's rows only; do not remove unrelated historical imports.
      const obsoleteImportedDocs = hasCorrections ? [] : priorImportedDocs.filter(
        (doc) => !replacementIds.has(doc.id),
      );
      for (let offset = 0; offset < obsoleteImportedDocs.length; offset += 400) {
        const cleanup = priorSafeImportBatch(traineeDoc.id);
        obsoleteImportedDocs
          .slice(offset, offset + 400)
          .forEach((doc) => cleanup.delete(doc.ref, doc.data()));
        await cleanup.commit();
      }
      const totals = await syncTraineeFieldworkTotals(traineeDoc.id, { reconcileSupervisionCounters: true });
      await traineeDoc.ref.set({
        updatedAt: now,
      }, { merge: true });
      results.push({ traineeId: traineeDoc.id, name: item.name, created, updated, unchanged, replaced: priorImportedDocs.length, totals });
    }

    // Rows the workbook could not date: the supervisor completes them in their portal.
    let gapsCreated = 0;
    if (deferUnresolved) {
      const conflictEmails = new Set(conflicts.map((row) => String(row.email || "")));
      for (const item of parsed) {
        const traineeDoc = assignedByEmail.get(item.email);
        if (!traineeDoc || conflictEmails.has(item.email)) continue;
        for (const issue of item.dateIssues) {
          const id = `gap_${createHash("sha256").update(["supervisor-gap-v1", supervisorId, item.email, issue.sheet, issue.cell].join("|")).digest("hex").slice(0, 32)}`;
          const ref = adminDb.collection("importGaps").doc(id);
          // Keep a gap the supervisor already completed or dismissed.
          const created = await ref.create({
            supervisorId, traineeId: traineeDoc.id, traineeName: item.name, traineeEmail: item.email,
            sourceFile: file.name, sheet: issue.sheet, cell: issue.cell, monthCell: issue.monthCell,
            raw: issue.raw || "", expectedMonth: issue.expectedMonth || null, suggestion: issue.suggestion || null,
            individual: Number(issue.individual || 0), group: Number(issue.group || 0),
            status: "open", createdAt: now, createdBy: admin.email || "admin",
          }).then(() => true, (error: { code?: number }) => { if (error?.code === 6) return false; throw error; });
          if (created) gapsCreated += 1;
        }
      }
      if (gapsCreated) await adminDb.collection("notifications").add({
        targetType: "supervisor", supervisorId, read: false, type: "import_gaps",
        title: "سجلات ناقصة من ملفك", message: `${gapsCreated} جلسة إشراف من ملفك تحتاج تاريخًا. أكملها من قسم «اليوم».`, createdAt: now,
      });
    }

    await adminDb.collection("activityLog").add({
      type: "supervisor_hours_import",
      message: `تم تحديث ساعات المشرف ${supervisor.name}`,
      supervisorId,
      createdAt: FieldValue.serverTimestamp(),
      meta: {
        sourceFile: file.name,
        matched: matched.length,
        createdAccounts: createdAccounts.length,
        conflicts: conflicts.length,
        skippedConflicts: skipConflicts ? conflicts.map((row) => row.email) : [],
        gapsCreated,
        results,
      },
    });
    return NextResponse.json({ ok: true, committed: true, preview, createdAccounts, results, gapsCreated, skipped: skipConflicts ? conflicts : [] });
  } catch (error) {
    console.error("Supervisor hours import failed", error);
    const code = error instanceof Error ? error.message : "";
    return NextResponse.json({ error: ["PRIOR_SUPERVISION_RECONCILIATION_REQUIRED", "IMPORT_MONTH_LOCKED"].includes(code) ? code : "SUPERVISOR_HOURS_IMPORT_FAILED" }, { status: 400 });
  }
}
