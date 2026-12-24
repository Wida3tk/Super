import { awayOn } from "@/lib/supervisor/leave";
import { redirect } from "next/navigation";
import CandidatePortal from "@/components/competency/CandidatePortal";
import { getSessionUser } from "@/lib/auth/serverAuth";
import { currentCandidateAssessment, supervisorById } from "@/lib/competency/server";
import { adminDb } from "@/lib/firebase/admin";
import { hoursUntil } from "@/lib/competency/model";

export const dynamic = "force-dynamic";

/** The candidate's own page: terms and details, uploads, notes, interview and the signed form. */
export default async function CompetencyCandidatePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const user = await getSessionUser();
  if (!user) redirect(`/${locale}/login`);
  const a = await currentCandidateAssessment();
  if (!a) {
    return (
      <main dir="rtl" style={{ fontFamily: "'IBM Plex Sans Arabic', system-ui, sans-serif", maxWidth: 560, margin: "80px auto", padding: 16, textAlign: "center", color: "#0f1b33" }}>
        <h1 style={{ fontSize: 20 }}>لا توجد خدمة تقييم كفاءة مرتبطة بحسابك</h1>
        <p style={{ color: "#5b6880", fontSize: 14 }}>إذا اشتركت في الخدمة، تواصل مع الإدارة للتأكد من البريد المسجل.</p>
      </main>
    );
  }
  const evaluator = await supervisorById(a.evaluatorId);
  // The evaluator's free interview slots, at least 2 hours ahead (only needed at the interview stage).
  let slots: { id: string; at: string }[] = [];
  if (a.stage === "interview" && a.evaluatorId) {
    const snap = await adminDb.collection("competencySlots").where("supervisorId", "==", a.evaluatorId).get();
    slots = snap.docs.map((d) => ({ id: d.id, at: String(d.data().at), bookedBy: d.data().bookedBy }))
      .filter((s) => !s.bookedBy && !awayOn(evaluator?.leave, s.at.slice(0, 10)) && hoursUntil(s.at) >= 2).map(({ id, at }) => ({ id, at })).sort((x, y) => x.at.localeCompare(y.at)).slice(0, 40);
  }
  const { history: _h, ...safe } = a as typeof a & { history?: unknown };
  void _h;
  return <CandidatePortal locale={locale} assessment={JSON.parse(JSON.stringify(safe))} evaluatorName={evaluator?.name ? String(evaluator.name) : ""} slots={slots} today={new Date().toISOString().slice(0, 10)} />;
}
