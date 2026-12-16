// Supervision after the licence («إشراف بعد الرخصة 5%»): a licensed practitioner (ABAT, QASP-S or QBA)
// keeps supervision at 5% of each month's work hours. There is no total target to reach, only the month.

export type ServiceType = "fieldwork" | "post_license";
export const POST_LICENSE_LABEL = "إشراف بعد الرخصة 5%";
export const POST_LICENSE_RATE = 0.05;
export const POST_LICENSE_LICENSES = ["ABAT", "QASP-S", "QBA"] as const;
export type PostLicenseLicense = (typeof POST_LICENSE_LICENSES)[number];
export const LICENSE_NAME: Record<PostLicenseLicense, string> = {
  ABAT: "فني تحليل السلوك ABAT",
  "QASP-S": "مساعد محلل السلوك QASP-S",
  QBA: "محلل السلوك QBA",
};

export const isPostLicense = (t: { serviceType?: unknown } | null | undefined) => t?.serviceType === "post_license";

/** «إشراف بعد الرخصة 5% · ABAT» for lists and badges. */
export const postLicenseTag = (license: unknown) => `${POST_LICENSE_LABEL} · ${String(license || "")}`;

/** Supervision a month's work hours call for, to one decimal. */
export const monthlySupervisionRequired = (workHours: number) => Math.round(Math.max(0, workHours) * POST_LICENSE_RATE * 10) / 10;

/** Stored hour targets for a new trainee record: the licence's fieldwork totals, or none after the licence. */
export function initialTargets(license: string, service: ServiceType) {
  if (service === "post_license") return { requiredHours: 0, fieldworkTargetHours: 0, supervisionTargetHours: 0 };
  const qba = license === "QBA";
  return { requiredHours: qba ? 2000 : 1000, fieldworkTargetHours: qba ? 2000 : 1000, supervisionTargetHours: qba ? 100 : 50 };
}
