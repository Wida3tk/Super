import AgreementSigner from "@/components/agreements/AgreementSigner";

export const dynamic = "force-dynamic";
export const metadata = { title: "اتفاقية خدمة الإشراف | سلوكيرا", robots: { index: false, follow: false } };

/** Public signing page opened from the emailed link (no login: the link itself is the key). */
export default async function AgreementPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  return <AgreementSigner token={String(t || "")} />;
}
