import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/serverAuth";
import AdminPageLayout from "@/components/admin/layout/AdminPageLayout";
import SupervisorLeaveAdmin from "@/components/leave/SupervisorLeaveAdmin";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!(await requireAdmin())) redirect(`/${locale}/login?portal=admin`);
  return <AdminPageLayout locale={locale} title="إجازات المشرفين"><SupervisorLeaveAdmin /></AdminPageLayout>;
}
