import { redirect } from "next/navigation";
import CandidatePortal from "@/components/competency/CandidatePortal";
import { getSessionUser } from "@/lib/auth/serverAuth";
import { currentCandidateAssessment, supervisorById } from "@/lib/competency/server";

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
  const { history: _h, ...safe } = a as typeof a & { history?: unknown };
  void _h;
  return <CandidatePortal locale={locale} assessment={JSON.parse(JSON.stringify(safe))} evaluatorName={evaluator?.name ? String(evaluator.name) : ""} today={new Date().toISOString().slice(0, 10)} />;
}
