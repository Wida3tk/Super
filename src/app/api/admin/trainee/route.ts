import { NextRequest, NextResponse } from "next/server";
import { logActivity } from "@/lib/activityLog";
import { adminDb, adminAuth } from "@/lib/firebase/admin";
import { FieldValue } from "firebase-admin/firestore";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { offersSupervision } from "@/lib/admin/accountType";
import { startClearance } from "@/lib/clearance/server";

// إضافة متدرب جديد
export async function POST(req: NextRequest) {
  if (!(await requireAdmin()))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { name, email, phone, license, supervisorId } = await req.json();
  if (supervisorId) {
    const supervisor = await adminDb
      .collection("supervisors")
      .doc(String(supervisorId))
      .get();
    if (
      !supervisor.exists ||
      supervisor.data()?.isActive === false ||
      !offersSupervision(supervisor.data())
    )
      return NextResponse.json(
        { error: "INVALID_ACTIVE_SUPERVISOR" },
        { status: 400 },
      );
  }
  if (!name || !email || !phone || !license) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }
  if (!new Set(["QASP-S", "QBA"]).has(String(license)))
    return NextResponse.json({ error: "INVALID_LICENSE" }, { status: 400 });
  const normalizedEmail = String(email).trim().toLowerCase();
  const existing = await adminDb
    .collection("trainees")
    .where("email", "==", normalizedEmail)
    .limit(1)
    .get();
  if (!existing.empty)
    return NextResponse.json({ error: "EMAIL_EXISTS" }, { status: 409 });

  const requiredHours = license === "QASP-S" ? 1000 : 2000;
  const supervisionTargetHours = license === "QASP-S" ? 50 : 100;
  const ref = await adminDb.collection("trainees").add({
    name: String(name).trim(),
    email: normalizedEmail,
    phone: String(phone).trim(),
    license,
    requiredHours,
    fieldworkTargetHours: requiredHours,
    supervisionTargetHours,
    status: "onboarding",
    onboardingStage: "initial_interview",
    lifecycleStage: "initial_interview",
    lifecycleStageChangedAt: new Date().toISOString(),
    serviceAccessEnabled: false,
    currentSupervisorId: null,
    totalIndividualHours: 0,
    totalGroupHours: 0,
    totalHours: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  const createdAt = new Date().toISOString();
  await adminDb
    .collection("traineeLifecycleTransitions")
    .add({
      traineeId: ref.id,
      fromStage: null,
      toStage: "initial_interview",
      reason: "إضافة متدرب من الإدارة",
      changedAt: createdAt,
      changedMonth: createdAt.slice(0, 7),
      changedBy: "admin",
    });

  await logActivity({
    type: "trainee_added",
    message: `أُضيف متدرب جديد: ${name}`,
    traineeId: ref.id,
    meta: { license },
  });

  if (supervisorId) {
    try {
      const assigned = await PATCH(
        new NextRequest(req.url, {
          method: "PATCH",
          headers: req.headers,
          body: JSON.stringify({
            traineeId: ref.id,
            action: "assign",
            supervisorId,
          }),
        }),
      );
      if (!assigned.ok)
        return NextResponse.json({
          id: ref.id,
          assignmentError: (await assigned.json()).error,
        });
    } catch {
      return NextResponse.json({
        id: ref.id,
        assignmentError: "ASSIGNMENT_FAILED",
      });
    }
  }
  return NextResponse.json({ id: ref.id, assigned: Boolean(supervisorId) });
}

// تحديث حالة متدرب أو مرحلة البوردنق
export async function PATCH(req: NextRequest) {
  if (!(await requireAdmin()))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const { traineeId, action, ...data } = body;

  if (!traineeId)
    return NextResponse.json({ error: "Missing traineeId" }, { status: 400 });

  const ref = adminDb.collection("trainees").doc(traineeId);

  if (action === "setLeave" || action === "endLeave") {
    const { setTraineeLeave, endTraineeLeave } = await import("@/lib/trainee/leaveServer");
    const result = action === "setLeave"
      ? await setTraineeLeave(traineeId, { from: data.from, until: data.until, reason: data.reason })
      : await endTraineeLeave(traineeId);
    if ("error" in result)
      return NextResponse.json({ error: result.error }, { status: result.error === "NOT_FOUND" ? 404 : 400 });
    return NextResponse.json(result);
  }

  if (action === "resetPassword") {
    const password = String(data.password || "");
    if (password.length < 8)
      return NextResponse.json({ error: "WEAK_PASSWORD" }, { status: 400 });

    const traineeSnap = await ref.get();
    if (!traineeSnap.exists)
      return NextResponse.json({ error: "TRAINEE_NOT_FOUND" }, { status: 404 });

    const trainee = traineeSnap.data() as any;
    const email = String(trainee.email || "")
      .trim()
      .toLowerCase();
    if (!email)
      return NextResponse.json({ error: "MISSING_EMAIL" }, { status: 400 });

    try {
      let authUser;
      if (trainee.authUid) {
        try {
          authUser = await adminAuth.getUser(String(trainee.authUid));
        } catch (error: any) {
          if (error?.code !== "auth/user-not-found") throw error;
        }
      }
      if (!authUser) authUser = await adminAuth.getUserByEmail(email);

      await adminAuth.updateUser(authUser.uid, { password });
      await adminAuth.setCustomUserClaims(authUser.uid, {
        role: "trainee",
        traineeId,
      });
      await ref.update({
        authUid: authUser.uid,
        accountStatus: "active",
        updatedAt: new Date().toISOString(),
      });
      await logActivity({
        type: "admin_trainee_password_reset",
        message: `غيّرت الإدارة كلمة مرور المتدرب ${trainee.name || email}`,
        traineeId,
      });
    } catch (error: any) {
      const code =
        error?.code === "auth/user-not-found"
          ? "AUTH_USER_NOT_FOUND"
          : "PASSWORD_UPDATE_FAILED";
      console.error("Admin trainee password update failed:", error);
      return NextResponse.json(
        { error: code },
        { status: code === "AUTH_USER_NOT_FOUND" ? 404 : 500 },
      );
    }
  } else if (action === "updateStatus") {
    const allowedStatuses = new Set([
      "onboarding",
      "active",
      "paused",
      "withdrawn",
      "terminated",
      "completed",
    ]);
    if (!allowedStatuses.has(String(data.status)))
      return NextResponse.json({ error: "INVALID_STATUS" }, { status: 400 });
    await ref.update({
      status: data.status,
      updatedAt: new Date().toISOString(),
    });
    await logActivity({
      type: "admin_status_override",
      message: `عدّلت الإدارة حالة المتدرب إلى ${data.status}`,
      traineeId,
      meta: { status: data.status, adminOverride: true },
    });
  } else if (action === "updateLifecycle") {
    const stages = new Set([
      "registered",
      "initial_interview",
      "post_interview",
      "contracting",
      "active_service",
      "approved_pause",
      "supervisor_transfer",
      "platform_suspension",
      "financial_clearance",
      "completed",
    ]);
    const nextStage = String(data.stage || "");
    if (!stages.has(nextStage))
      return NextResponse.json(
        { error: "INVALID_LIFECYCLE_STAGE" },
        { status: 400 },
      );
    const before = await ref.get();
    if (!before.exists)
      return NextResponse.json({ error: "Trainee not found" }, { status: 404 });
    const previousStage = String(
      before.data()?.lifecycleStage ||
        before.data()?.onboardingStage ||
        (before.data()?.status === "active"
          ? "active_service"
          : "initial_interview"),
    );
    const now = new Date().toISOString();
    const statusByStage: Record<string, string> = {
      registered: "onboarding",
      initial_interview: "onboarding",
      post_interview: "onboarding",
      contracting: "onboarding",
      active_service: "active",
      approved_pause: "paused",
      supervisor_transfer: "paused",
      platform_suspension: "terminated",
      financial_clearance: "paused",
      completed: "completed",
    };
    const batch = adminDb.batch();
    batch.update(ref, {
      lifecycleStage: nextStage,
      lifecycleStageChangedAt: now,
      serviceAccessEnabled: nextStage === "active_service",
      status: statusByStage[nextStage],
      updatedAt: now,
    });
    const historyRef = adminDb.collection("traineeLifecycleTransitions").doc();
    batch.set(historyRef, {
      traineeId,
      fromStage: previousStage,
      toStage: nextStage,
      reason: String(data.reason || "تحديث إداري").slice(0, 500),
      changedAt: now,
      changedMonth: now.slice(0, 7),
      changedBy: "admin",
    });
    await batch.commit();
    // Entering the clearance stage opens the financial clearance for finance (once per trainee).
    if (nextStage === "financial_clearance" && previousStage !== "financial_clearance")
      await startClearance(traineeId, "admin").catch((e) => console.error("[clearance] start", traineeId, e));
    await logActivity({
      type: "admin_lifecycle_transition",
      message: `نقلت الإدارة المتدرب من ${previousStage} إلى ${nextStage}`,
      traineeId,
      meta: { previousStage, nextStage, reason: data.reason || "" },
    });
  } else if (action === "updateOnboarding") {
    const allowedStages = new Set([
      "initial_interview",
      "awaiting_decisions",
      "interview_declined",
      "admin_review",
      "contracting",
      "ready_assignment",
    ]);
    if (!allowedStages.has(String(data.stage)))
      return NextResponse.json(
        { error: "INVALID_ONBOARDING_STAGE" },
        { status: 400 },
      );
    const now = new Date().toISOString();
    const before = await ref.get();
    const previous = before.data() || {};
    await ref.update({
      onboardingStage: data.stage,
      updatedAt: now,
    });
    // A declined or reopened application is part of the monthly movement report.
    if (data.stage === "interview_declined" || (previous.onboardingStage === "interview_declined" && data.stage !== "interview_declined")) {
      await adminDb.collection("traineeLifecycleTransitions").add({
        traineeId,
        fromStage: previous.onboardingStage === "interview_declined" ? "interview_declined" : String(previous.lifecycleStage || previous.onboardingStage || "post_interview"),
        toStage: data.stage === "interview_declined" ? "interview_declined" : String(previous.lifecycleStage || "post_interview"),
        reason: String(data.reason || (data.stage === "interview_declined" ? "لم يتم الاتفاق بعد المقابلة" : "إعادة فتح الطلب")).slice(0, 500),
        changedAt: now,
        changedMonth: now.slice(0, 7),
        changedBy: "admin",
      });
    }
  } else if (action === "grantInterview") {
    // The fee covers two initial interviews; the administration may allow more.
    const before = await ref.get();
    if (!before.exists) return NextResponse.json({ error: "Trainee not found" }, { status: 404 });
    await ref.update({ extraInterviewsAllowed: FieldValue.increment(1), updatedAt: new Date().toISOString() });
    await logActivity({
      type: "admin_interview_allowance",
      message: `سمحت الإدارة بمقابلة أولية إضافية للمتدرب ${before.data()?.name || ""}`,
      traineeId,
    });
  } else if (action === "assign") {
    const traineeBefore = await ref.get();
    if (!traineeBefore.exists)
      return NextResponse.json({ error: "Trainee not found" }, { status: 404 });
    const traineeData = traineeBefore.data() as any;
    const assignmentStart = /^\d{4}-\d{2}-\d{2}$/.test(
      String(data.startDate || ""),
    )
      ? String(data.startDate)
      : new Date().toISOString().slice(0, 10);
    const supervisorId = String(data.supervisorId || "");
    const supervisorRecord = await adminDb
      .collection("supervisors")
      .doc(supervisorId)
      .get();
    if (
      !supervisorRecord.exists ||
      supervisorRecord.data()?.isActive === false ||
      !offersSupervision(supervisorRecord.data())
    ) {
      return NextResponse.json(
        { error: "INVALID_ACTIVE_SUPERVISOR" },
        { status: 400 },
      );
    }
    // Administrators are intentionally allowed to override continuation and
    // onboarding state. The override is recorded in assignments/activity log.
    const isTransfer = Boolean(
      traineeData.currentSupervisorId &&
      traineeData.currentSupervisorId !== supervisorId,
    );
    const normalizedEmail = String(traineeData.email || "")
      .trim()
      .toLowerCase();
    if (!normalizedEmail)
      return NextResponse.json(
        { error: "Trainee email is required" },
        { status: 400 },
      );
    const supervisorWithEmail = await adminDb
      .collection("supervisors")
      .where("email", "==", normalizedEmail)
      .limit(1)
      .get();
    if (
      normalizedEmail === process.env.ADMIN_EMAIL?.trim().toLowerCase() ||
      !supervisorWithEmail.empty
    ) {
      return NextResponse.json(
        { error: "EMAIL_ROLE_CONFLICT" },
        { status: 409 },
      );
    }
    let authUser;
    try {
      authUser = await adminAuth.getUserByEmail(normalizedEmail);
    } catch (error: any) {
      if (error?.code !== "auth/user-not-found") {
        console.error("Trainee auth lookup failed:", error);
        return NextResponse.json(
          { error: error?.code || "AUTH_LOOKUP_FAILED" },
          { status: 500 },
        );
      }
      try {
        authUser = await adminAuth.createUser({
          email: normalizedEmail,
          displayName: traineeData.name,
          emailVerified: false,
        });
      } catch (createError: any) {
        console.error("Trainee auth creation failed:", createError);
        return NextResponse.json(
          { error: createError?.code || "AUTH_CREATE_FAILED" },
          { status: 500 },
        );
      }
    }
    const selfRegistered =
      traineeData.accountStatus === "active" &&
      traineeData.authUid === authUser.uid;
    let resetLink = "";
    try {
      await adminAuth.setCustomUserClaims(authUser.uid, {
        role: "trainee",
        traineeId,
      });
      // Use Firebase's hosted password setup flow. A custom continue URL would
      // fail unless every deployment domain is allow-listed in Firebase Auth.
      if (!selfRegistered) {
        const firebaseResetLink =
          await adminAuth.generatePasswordResetLink(normalizedEmail);
        const actionCode = new URL(firebaseResetLink).searchParams.get(
          "oobCode",
        );
        const appUrl =
          process.env.NEXT_PUBLIC_APP_URL ||
          "https://super-gray-zeta.vercel.app";
        resetLink = actionCode
          ? `${appUrl}/ar/setup-password?oobCode=${encodeURIComponent(actionCode)}`
          : firebaseResetLink;
      }
    } catch (linkError: any) {
      console.error("Trainee invitation link failed:", linkError);
      return NextResponse.json(
        { error: linkError?.code || "INVITE_LINK_FAILED" },
        { status: 500 },
      );
    }
    const batch = adminDb.batch();
    const assignedAt = new Date().toISOString();
    batch.update(ref, {
      currentSupervisorId: supervisorId,
      status: "active",
      onboardingStage: null,
      assignmentStatus: "active",
      lifecycleStage: "active_service",
      lifecycleStageChangedAt: assignedAt,
      serviceAccessEnabled: true,
      authUid: authUser.uid,
      accountStatus: selfRegistered ? "active" : "invited",
      fieldworkStartDate: traineeData.fieldworkStartDate || assignmentStart,
      courseworkStartDate:
        traineeData.courseworkStartDate ||
        data.courseworkStartDate ||
        assignmentStart,
      updatedAt: assignedAt,
    });
    if (isTransfer) {
      const activeAssignments = await adminDb
        .collection("assignments")
        .where("traineeId", "==", traineeId)
        .where("status", "==", "active")
        .get();
      activeAssignments.docs.forEach((assignment) =>
        batch.update(assignment.ref, {
          status: "completed",
          endDate: assignmentStart,
          endedBy: "admin",
          updatedAt: new Date().toISOString(),
        }),
      );
    }
    const assignRef = adminDb.collection("assignments").doc();
    batch.set(assignRef, {
      traineeId,
      supervisorId,
      startDate: assignmentStart,
      notes: data.notes || "",
      createdAt: new Date().toISOString(),
      createdBy: "admin",
      adminOverride: true,
      status: "active",
    });
    batch.set(adminDb.collection("traineeLifecycleTransitions").doc(), {
      traineeId,
      fromStage:
        traineeData.lifecycleStage ||
        traineeData.onboardingStage ||
        "contracting",
      toStage: "active_service",
      reason: isTransfer
        ? "اكتمال الانتقال وإسناد المشرف الجديد"
        : "اعتماد الإسناد وبدء الخدمة",
      changedAt: assignedAt,
      changedMonth: assignedAt.slice(0, 7),
      changedBy: "admin",
    });
    await batch.commit();
    if (action === "assign") {
      const { logActivity } = await import("@/lib/activityLog");
      const supSnap = await adminDb
        .collection("supervisors")
        .doc(supervisorId)
        .get();
      const traineeSnap = await adminDb
        .collection("trainees")
        .doc(traineeId)
        .get();
      const supName = supSnap.exists
        ? (supSnap.data() as any).name
        : supervisorId;
      const traineeName = traineeSnap.exists
        ? (traineeSnap.data() as any).name
        : traineeId;
      await logActivity({
        type: "assigned",
        message: `تم إسناد ${traineeName} للمشرف ${supName}`,
        supervisorId,
        traineeId,
        meta: { startDate: assignmentStart, adminOverride: true, isTransfer },
      });
      if (!selfRegistered) {
        const { sendTraineeInvitationEmail } =
          await import("@/lib/email/emailService");
        try {
          await sendTraineeInvitationEmail({
            name: traineeName,
            email: normalizedEmail,
            resetLink,
            supervisorName: supName,
          });
        } catch (emailError) {
          console.error("Trainee invitation email failed:", emailError);
          return NextResponse.json({
            success: true,
            inviteLink: resetLink,
            warning: "EMAIL_FAILED",
          });
        }
        if (!process.env.EMAIL_SERVICE_API_KEY) {
          return NextResponse.json({ success: true, inviteLink: resetLink });
        }
      }
    } else if (action === "updateOnboarding") {
      const { logActivity } = await import("@/lib/activityLog");
      const traineeSnap = await adminDb
        .collection("trainees")
        .doc(traineeId)
        .get();
      const traineeName = traineeSnap.exists
        ? (traineeSnap.data() as any).name
        : traineeId;
      const stageLabels: Record<string, string> = {
        initial_interview: "مقابلة أولية",
        post_interview: "بانتظار قرار الطرفين",
        awaiting_decisions: "بانتظار قرار الطرفين",
        admin_review: "مراجعة الإدارة",
        contracting: "التعاقد والموافقات",
        ready_assignment: "جاهز للإسناد",
      };
      await logActivity({
        type: "onboarding",
        message: `انتقل ${traineeName} لمرحلة ${stageLabels[data.stage] || data.stage}`,
        traineeId,
        meta: { stage: data.stage },
      });
    }
  }

  return NextResponse.json({ success: true });
}

// قفل / فتح شهر
export async function PUT(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { supervisorId, traineeId, month, action } = await req.json();
  if (!traineeId || !/^\d{4}-\d{2}$/.test(String(month)))
    return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
  const ref = adminDb
    .collection("monthlyApprovals")
    .doc(`${traineeId}_${month}`);

  if (action === "lock") {
    await ref.set(
      {
        traineeId,
        supervisorId: supervisorId || null,
        month,
        locked: true,
        lockedAt: new Date().toISOString(),
        lockedBy: "admin",
        updatedAt: new Date().toISOString(),
        adminOverride: true,
      },
      { merge: true },
    );
  } else if (action === "revoke") {
    // Cancels the supervisor's approval (and the trainee's acknowledgment) so the month goes through approval again.
    // Session confirmations stay; the previous approval is kept in revocations.
    const now = new Date().toISOString();
    const revoked = await adminDb.runTransaction(async (tx) => {
      const current = (await tx.get(ref)).data();
      if (!current?.supervisorApprovedAt) return false;
      tx.update(ref, {
        supervisorApprovedAt: null,
        traineeAcknowledgedAt: null,
        monthlyMinimumException: null,
        hoursShortfallException: null,
        locked: false,
        lockedAt: null,
        lockedBy: null,
        reopenedBy: "admin",
        updatedAt: now,
        revocations: FieldValue.arrayUnion({
          at: now,
          by: admin.email || "admin",
          supervisorApprovedAt: current.supervisorApprovedAt,
          supervisorName: current.supervisorName || null,
          traineeAcknowledgedAt: current.traineeAcknowledgedAt || null,
        }),
      });
      return true;
    });
    if (!revoked) return NextResponse.json({ error: "NOT_APPROVED" }, { status: 409 });
    await logActivity({ type: "month_approval_revoked", message: `أُلغي اعتماد شهر ${month}`, actorName: "الإدارة", supervisorId: supervisorId || undefined, traineeId, meta: { month } });
  } else if (action === "unlock") {
    await ref.set(
      {
        locked: false,
        lockedAt: null,
        lockedBy: null,
        updatedAt: new Date().toISOString(),
        reopenedBy: "admin",
      },
      { merge: true },
    );
  }

  return NextResponse.json({ success: true });
}
