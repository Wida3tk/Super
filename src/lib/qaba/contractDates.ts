import "server-only";
import { unstable_cache } from "next/cache";
import { adminDb } from "@/lib/firebase/admin";
import { contractDateFor } from "./compliance";

/**
 * Adds `contractSignedAt` to each trainee (trainee field first, then the
 * supervision agreement), so client screens can pick the right QBA rule.
 * Reads only; nothing is written.
 */
export const AGREEMENT_DATES_TAG = "supervision-agreement-dates";

// Signing dates rarely change; one read of the whole collection serves every page for 5 minutes.
const agreementDates = unstable_cache(
  async () => {
    const agreements = await adminDb.collection("supervisionAgreements").select("signedAt").get();
    return Object.fromEntries(agreements.docs.map((doc) => [doc.id, typeof doc.data()?.signedAt === "string" ? doc.data().signedAt : null]));
  },
  ["supervision-agreement-dates"],
  { revalidate: 300, tags: [AGREEMENT_DATES_TAG] },
);

export async function withContractDates<T extends { id: string; contractSignedAt?: unknown }>(trainees: T[]) {
  if (!trainees.length) return trainees;
  // A short list (one supervisor's trainees) reads just its own agreements; a long one uses the cached map.
  let signed: Map<string, unknown>;
  if (trainees.length <= 25) {
    const docs = await adminDb.getAll(...trainees.map((t) => adminDb.collection("supervisionAgreements").doc(t.id)));
    signed = new Map(docs.map((doc) => [doc.id, doc.data()?.signedAt]));
  } else {
    signed = new Map(Object.entries(await agreementDates()));
  }
  return trainees.map((trainee) => ({ ...trainee, contractSignedAt: contractDateFor(trainee, { signedAt: signed.get(trainee.id) }) }));
}

export async function contractDateForTrainee(traineeId: string, trainee: { contractSignedAt?: unknown } | undefined) {
  const agreement = await adminDb.collection("supervisionAgreements").doc(traineeId).get();
  return contractDateFor(trainee, agreement.data());
}
