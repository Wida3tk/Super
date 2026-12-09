import { redirect } from "next/navigation";
import AdminPageLayout from "@/components/admin/layout/AdminPageLayout";
import CmsEditor from "@/components/admin/CmsEditor";
import { requireAdmin } from "@/lib/auth/serverAuth";

/** «محتوى الموقع», inside the admin frame so the settings tabs (notifications, assistants…) stay reachable. */
export default async function CMSPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!(await requireAdmin())) redirect(`/${locale}/login?portal=admin`);
  return (
    <AdminPageLayout locale={locale} title="محتوى الموقع">
      <CmsEditor />
    </AdminPageLayout>
  );
}
