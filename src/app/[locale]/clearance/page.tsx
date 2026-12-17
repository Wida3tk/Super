import ClearanceSigner from "@/components/clearance/ClearanceSigner";

export const dynamic = "force-dynamic";
export const metadata = { title: "المخالصة المالية | سلوكيرا", robots: { index: false, follow: false } };

/** Public signing page opened from the emailed link (no login: the link itself is the key). */
export default async function ClearancePage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  return <ClearanceSigner token={String(t || "")} />;
}
