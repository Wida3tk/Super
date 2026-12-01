import { redirect } from "next/navigation";
import AdminPageLayout from "@/components/admin/layout/AdminPageLayout";
import CompetencyBoard, { type BoardEvaluator } from "@/components/competency/CompetencyBoard";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { adminDb } from "@/lib/firebase/admin";
import { COMPETENCY_DRIVE_ID, driveStatus } from "@/lib/competency/drive";
import { COMPETENCY_COLLECTION, isCandidateAssessment, type Assessment } from "@/lib/competency/model";

/** «تقييم الكفاءة»: every ABAT competency candidate by stage, and who may evaluate. */
export default async function CompetencyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!(await requireAdmin())) redirect(`/${locale}/login?portal=admin`);
  const [assessmentsSnap, supervisorsSnap, drive] = await Promise.all([
    adminDb.collection(COMPETENCY_COLLECTION).get(),
    adminDb.collection("supervisors").select("name", "email", "isActive", "isDemo", "accountType", "competencyEvaluator", "clinicalSigner", "credentialType", "credentialNumber", "credentialExpiresAt").get(),
    driveStatus(),
  ]);
  const assessments = assessmentsSnap.docs.filter((d) => isCandidateAssessment(d.data())).map((d) => ({ id: d.id, ...d.data() }) as Assessment);
  const supervisors: BoardEvaluator[] = supervisorsSnap.docs
    .filter((d) => !d.data().isDemo)
    .map((d) => {
      const s = d.data();
      return { id: d.id, name: String(s.name || ""), email: String(s.email || ""), active: s.isActive !== false, evaluator: s.competencyEvaluator === true, clinical: s.clinicalSigner === true, credential: String(s.credentialType || ""), number: String(s.credentialNumber || ""), expiresAt: String(s.credentialExpiresAt || "") };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
  return (
    <AdminPageLayout locale={locale} title="تقييم الكفاءة">
      <CompetencyBoard locale={locale} assessments={JSON.parse(JSON.stringify(assessments))} supervisors={supervisors} driveUrl={`https://drive.google.com/drive/folders/${COMPETENCY_DRIVE_ID}`} drive={drive} today={new Date().toISOString().slice(0, 10)} />
    </AdminPageLayout>
  );
}
