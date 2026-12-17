import { redirect } from "next/navigation";
import AgreementsBoard from "@/components/agreements/AgreementsBoard";
import ClearancesPanel from "@/components/clearance/ClearancesPanel";
import FinanceTabs from "@/components/clearance/FinanceTabs";
import LogoutButton from "@/components/LogoutButton";
import { requireFinance } from "@/lib/auth/serverAuth";

export const dynamic = "force-dynamic";

/** The accountant's workspace: quotes, agreements, payments, instalments and financial clearances. */
export default async function FinancePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const finance = await requireFinance();
  if (!finance) redirect(`/${locale}/login?portal=finance`);
  if (finance.isAdmin) redirect(`/${locale}/admin/agreements`);
  return (
    <main dir="rtl" lang="ar" style={{ minHeight: "100vh", background: "#f6f7fb" }}>
      <header style={{ background: "#fff", borderBottom: "1px solid #e3e6f3", padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <img src="/logo.svg" alt="سلوكيرا" style={{ height: 36 }} />
          <span style={{ fontSize: 13, color: "#5b6880" }}>المحاسبة · {finance.name}</span>
        </div>
        <LogoutButton locale={locale} portal="finance" />
      </header>
      <div style={{ maxWidth: 1180, margin: "0 auto", padding: "18px 16px 40px" }}>
        <FinanceTabs agreements={<AgreementsBoard />} clearances={<ClearancesPanel />} />
      </div>
    </main>
  );
}
