import { redirect } from "next/navigation";
import { adminDb } from "@/lib/firebase/admin";
import { getAuthenticatedTrainee } from "@/lib/auth/serverAuth";
import TraineeFieldworkDashboard from "@/components/trainee/TraineeFieldworkDashboard";
import TraineePreAssignmentPortal from "@/components/trainee/TraineePreAssignmentPortal";
import SatisfactionGate from "@/components/satisfaction/SatisfactionGate";
import { dueSurvey } from "@/lib/satisfaction/server";
import { getTraineeActivityLedger } from "@/lib/supervision/activityLedger";

export default async function TraineeDashboardPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const trainee = await getAuthenticatedTrainee();
  if (!trainee) redirect(`/${locale}/login`);
  const [lifecycleSnap, lifecycleRequestsSnap] = await Promise.all([
    adminDb.collection("traineeLifecycleTransitions").where("traineeId", "==", trainee.id).get(),
    adminDb.collection("traineeRequests").where("traineeId", "==", trainee.id).get(),
  ]);
  const lifecycleTransitions = lifecycleSnap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  const lifecycleRequests = lifecycleRequestsSnap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  const legacyActive = !trainee.lifecycleStage && trainee.status === "active" && Boolean(trainee.currentSupervisorId);
  if (!trainee.currentSupervisorId || (!legacyActive && trainee.lifecycleStage !== "active_service")) {
    const bookings = await adminDb.collection("bookings")
      .where("studentEmail", "==", trainee.email).limit(30).get();
    const booking = (bookings.docs.map(document => ({ id: document.id, ...document.data() } as any))
      .filter(item => item.bookingType !== "consultation" && item.status !== "cancelled" && item.status !== "closed")
      .sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)))[0]) ||
      (bookings.docs.map(document => ({ id: document.id, ...document.data() } as any))
        .filter(item => item.bookingType !== "consultation" && item.meetingStatus === "completed")
        .sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)))[0]) || null;
    return <TraineePreAssignmentPortal trainee={trainee} booking={booking} locale={locale} transitions={JSON.parse(JSON.stringify(lifecycleTransitions))} requests={JSON.parse(JSON.stringify(lifecycleRequests))} />;
  }
  const priorCreditsSnap = await adminDb.collection("priorSupervisionCredits").where("traineeId", "==", trainee.id).get();
  const priorCredits = priorCreditsSnap.docs.filter(d => d.data().status === "approved").map(d => ({ id: d.id, ...d.data() }));
  const currentMonth = new Date().toISOString().slice(0, 7);
  const [
    supervisorSnap,
    planSnap,
    assessmentsSnap,
    documentsSnap,
    meetingsSnap,
    monthlyApprovalSnap,
    attendanceSnap,
    requestsSnap,
    financialPlanSnap,
    agreementSnap,
    assignmentsSnap,
    improvementPlansSnap,
    progressReportsSnap,
    bookingsSnap,
    notificationsSnap,
  ] = await Promise.all([
    trainee.currentSupervisorId
      ? adminDb.collection("supervisors").doc(trainee.currentSupervisorId).get()
      : Promise.resolve(null),
    adminDb.collection("supervisionPlans").doc(trainee.id).get(),
    adminDb
      .collection("competencyAssessments")
      .where("traineeId", "==", trainee.id)
      .limit(20)
      .get(),
    adminDb
      .collection("supervisionDocuments")
      .where("traineeId", "==", trainee.id)
      .limit(100)
      .get(),
    adminDb
      .collection("meetingMinutes")
      .where("traineeId", "==", trainee.id)
      .limit(100)
      .get(),
    adminDb
      .collection("monthlyApprovals")
      .doc(`${trainee.id}_${currentMonth}`)
      .get(),
    adminDb
      .collection("sessions")
      .where("traineeIds", "array-contains", trainee.id)
      .get(),
    adminDb
      .collection("traineeRequests")
      .where("traineeId", "==", trainee.id)
      .limit(50)
      .get(),
    adminDb.collection("financialPlans").doc(trainee.id).get(),
    adminDb.collection("supervisionAgreements").doc(trainee.id).get(),
    adminDb
      .collection("assignments")
      .where("traineeId", "==", trainee.id)
      .limit(50)
      .get(),
    adminDb
      .collection("performanceImprovementPlans")
      .where("traineeId", "==", trainee.id)
      .limit(50)
      .get(),
    adminDb
      .collection("progressReports")
      .where("traineeId", "==", trainee.id)
      .limit(50)
      .get(),
    adminDb.collection("bookings").where("studentEmail", "==", trainee.email).limit(30).get(),
    adminDb.collection("notifications").where("traineeId", "==", trainee.id).limit(30).get(),
  ]);
  const activities = (await getTraineeActivityLedger(trainee.id, { sessions: attendanceSnap })).sort((a, b) => b.date.localeCompare(a.date));
  const supervisorName = supervisorSnap?.exists
    ? String(supervisorSnap.data()?.name || "")
    : "";
  const supervisionFile = {
    lifecycleTransitions: JSON.parse(JSON.stringify(lifecycleTransitions)),
    notifications: notificationsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() } as any))
      .filter((item: any) => !item.read && item.targetType !== "admin" && item.targetType !== "supervisor" && item.audience !== "admin")
      .sort((a: any, b: any) => String(b.createdAt).localeCompare(String(a.createdAt))),
    continuationBooking: (bookingsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() } as any))
      .filter((booking: any) => booking.bookingType !== "consultation" && booking.meetingStatus === "completed")
      .sort((a: any, b: any) => String(b.date).localeCompare(String(a.date)))[0]) || null,
    plan: planSnap.exists
      ? { id: planSnap.id, ...planSnap.data() }
      : { goals: [] },
    assessments: assessmentsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a: any, b: any) => String(b.date).localeCompare(String(a.date))),
    documents: documentsSnap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        type: x.type,
        title: x.title,
        issuedAt: x.issuedAt,
        expiresAt: x.expiresAt,
        status: x.status,
        fileUrl: x.fileUrl,
        fileName: x.fileName,
      };
    }),
    meetings: meetingsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a: any, b: any) => String(b.date).localeCompare(String(a.date))),
    monthlyApproval: monthlyApprovalSnap.exists
      ? { id: monthlyApprovalSnap.id, ...monthlyApprovalSnap.data() }
      : null,
    currentMonth,
    priorCredits,
    attendance: attendanceSnap.docs.slice(0, 100)
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter(
        (item: any) =>
          !item.deleted &&
          (item.type === "absence" || item.type === "warning"),
      )
      .sort((a: any, b: any) => String(b.date).localeCompare(String(a.date))),
    supervisionSessions: attendanceSnap.docs.slice(0, 100)
      .map((d) => ({ id: d.id, ...d.data() } as any))
      .filter((item: any) => !item.deleted && (item.type === "individual" || item.type === "group"))
      .sort((a: any, b: any) => String(b.date).localeCompare(String(a.date))),
    requests: requestsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a: any, b: any) =>
        String(b.createdAt).localeCompare(String(a.createdAt)),
      ),
    financialPlan: financialPlanSnap.exists
      ? { id: financialPlanSnap.id, ...financialPlanSnap.data() }
      : null,
    agreement: agreementSnap.exists
      ? { id: agreementSnap.id, ...agreementSnap.data() }
      : null,
    assignments: assignmentsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a: any, b: any) =>
        String(b.startDate).localeCompare(String(a.startDate)),
      ),
    improvementPlans: improvementPlansSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((item: any) => item.visibleToTrainee !== false)
      .sort((a: any, b: any) =>
        String(b.createdAt).localeCompare(String(a.createdAt)),
      ),
    progressReports: progressReportsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((item: any) => item.visibleToTrainee !== false)
      .sort((a: any, b: any) =>
        String(b.periodEnd).localeCompare(String(a.periodEnd)),
      ),
  };
  const survey = await dueSurvey("trainee", trainee);
  return (
    <>
    <TraineeFieldworkDashboard
      trainee={trainee}
      supervisorName={supervisorName}
      initialActivities={activities}
      supervisionFile={supervisionFile}
    />
    {survey && <SatisfactionGate key={survey.month} role="trainee" month={survey.month} required={survey.required} supervisorName={survey.supervisorName} />}
    </>
  );
}
