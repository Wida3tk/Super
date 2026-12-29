import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/serverAuth";

/** Earlier links to the form open the official PDF. */
export default async function VerificationForm({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  if (!(await getSessionUser())) redirect(`/${locale}/login`);
  redirect(`/api/competency/form?id=${encodeURIComponent(id)}`);
}
