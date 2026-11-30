import { notFound, redirect } from "next/navigation";
import PrintButton from "@/components/competency/PrintButton";
import { getSessionUser } from "@/lib/auth/serverAuth";
import { actorFor, loadAssessment } from "@/lib/competency/server";
import { ATTESTATIONS, FIELDWORK_HOURS, type Signature } from "@/lib/competency/model";

export const dynamic = "force-dynamic";

const us = (d?: string) => { const [y, m, day] = String(d || "").slice(0, 10).split("-"); return y && m && day ? `${m}/${day}/${y}` : ""; };

/** ABAT Applicant Fieldwork Verification Form (Pre-Certification), filled from the assessment and both signatures. */
export default async function VerificationForm({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  if (!(await getSessionUser())) redirect(`/${locale}/login`);
  const a = await loadAssessment(id);
  if (!a) notFound();
  const actor = await actorFor(a);
  if (!actor || !["clinical", "done"].includes(a.stage)) notFound();
  const v = a.verification || {};
  const signer = (title: string, s?: Signature) => (
    <section className="qf-signer">
      <h2>{title}</h2>
      <p className="qf-line"><span>Full name:</span> <b>{s?.name || ""}</b></p>
      <p className="qf-line"><span>Supervisor&apos;s signature:</span> {s ? <b className="qf-esign">Signed electronically by {s.name} · {s.signedAt.slice(0, 16).replace("T", " ")} UTC</b> : <i>Awaiting signature</i>}</p>
      <p className="qf-line"><span>Date:</span> <b>{us(s?.signedAt)}</b></p>
      <p className="qf-line"><span>Credential and/or license:</span> <b>{s?.credential || ""}</b></p>
      <p className="qf-line"><span>Certifying board or licensure state/board:</span> <b>{s?.board || ""}</b></p>
      <p className="qf-line"><span>Certification/licensure number:</span> <b>{s?.number || ""}</b></p>
      <p className="qf-line"><span>Certification/licensure expiration date:</span> <b>{us(s?.expiresAt)}</b></p>
      <p className="qf-line"><span>Email and phone:</span> <b>{s ? `${s.email}${s.phone ? ` · ${s.phone}` : ""}` : ""}</b></p>
    </section>
  );
  return (
    <main className="qf" dir="ltr" lang="en">
      <style>{`
        body{margin:0;background:#f1f5f9}
        .qf{max-width:820px;margin:24px auto;padding:48px 56px;background:#fff;color:#111;font-family:"Times New Roman",Georgia,serif;font-size:15px;line-height:1.55;box-shadow:0 10px 30px rgba(0,0,0,.08)}
        .qf h1{text-align:center;font-size:19px;margin:0 0 4px;text-decoration:underline}
        .qf .qf-sub{text-align:center;font-style:italic;font-size:13.5px;margin:10px auto 22px;max-width:640px}
        .qf table{width:100%;border-collapse:collapse;margin:10px 0 18px}
        .qf td{border:1px solid #111;padding:8px 10px;vertical-align:top}
        .qf td:last-child{width:30%;font-weight:bold}
        .qf h2{font-size:15px;margin:20px 0 6px}
        .qf .qf-line{margin:4px 0}
        .qf .qf-line span{display:inline-block;min-width:300px}
        .qf .qf-esign{font-family:system-ui,sans-serif;font-size:12.5px;color:#1e3a8a}
        .qf ul{list-style:none;padding:0;margin:6px 0}
        .qf li{margin:6px 0}
        .qf .qf-tick{display:inline-block;width:26px;border-bottom:1px solid #111;text-align:center;margin-right:6px}
        .qf .qf-tools{display:flex;justify-content:flex-end;margin-bottom:12px}
        @media print{body{background:#fff}.qf{box-shadow:none;margin:0;padding:24px}.qf .qf-tools{display:none}}
      `}</style>
      <div className="qf-tools"><PrintButton /></div>
      <h1>Applied Behavior Analysis Technician (ABAT) Applicant Fieldwork Verification Form (Pre-Certification)</h1>
      <p className="qf-sub">The ABAT applicant needs 15 hours of supervised fieldwork prior to registering for the exam. This includes 13.5 hours of practice and 1.5 hours of supervision to complete the 15 hours. A verified supervisor must complete this document after the completion of the required fieldwork hours. The completed form must be submitted with the supervisee&apos;s initial application. Both supervisee and supervisor are required to retain a copy of this document for seven years.</p>
      <p className="qf-line"><span>Supervisee candidate full name:</span> <b>{a.intake?.nameEn || a.name}</b></p>
      <h2>Experience hours accrued</h2>
      <table><tbody>
        <tr><td>1. Total direct hours accrued implementing ABA strategies (excluding meetings with supervisor).</td><td>{FIELDWORK_HOURS.direct} hours</td></tr>
        <tr><td>2. Number of supervised hours accrued (hours worked with supervisor present either live or remote discussing cases and going over the fieldwork assessment).</td><td>{FIELDWORK_HOURS.supervised} hours</td></tr>
        <tr><td>3. Total hours accrued. Add 1 and 2.</td><td>{FIELDWORK_HOURS.total} hours</td></tr>
      </tbody></table>
      <p className="qf-line"><span>Total fieldwork time period:</span> <b>{us(v.periodStart)} – {us(v.periodEnd)}</b></p>
      <h2>Supervisor verification</h2>
      <ul>{ATTESTATIONS.map((t) => <li key={t}><span className="qf-tick">{v.evaluator ? "✓" : ""}</span>{t}</li>)}</ul>
      {signer("Mid-Level Supervisor (e.g., QASP-S/BCaBA/LABA)", v.evaluator)}
      {signer("Master's Level Certified Supervisor (e.g., QBA/BCBA/LBA) — required", v.clinical)}
    </main>
  );
}
