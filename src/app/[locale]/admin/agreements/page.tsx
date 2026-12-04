import { redirect } from "next/navigation";
import AdminPageLayout from "@/components/admin/layout/AdminPageLayout";
import AgreementsBoard from "@/components/agreements/AgreementsBoard";
import { requireAdmin } from "@/lib/auth/serverAuth";

/** «عروض الأسعار والاتفاقيات»: quotes for new trainees through to stamped supervision agreements. */
export default async function AgreementsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!(await requireAdmin())) redirect(`/${locale}/login?portal=admin`);
  return (
    <AdminPageLayout locale={locale} title="عروض الأسعار والاتفاقيات">
      <AgreementsBoard />
    </AdminPageLayout>
  );
}
