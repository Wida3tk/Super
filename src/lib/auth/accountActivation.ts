import { adminAuth, adminDb } from "@/lib/firebase/admin";

/**
 * Whether an invited account has been used: an invitation moves an account to
 * "invited", and the first sign-in moves it to "active". Sign-ins before this
 * was recorded are read once from Firebase Auth.
 */
export async function markSignedIn(collection: "trainees" | "supervisors", id: string, data: Record<string, unknown>, at = new Date()) {
  const today = at.toISOString().slice(0, 10);
  if (data.accountStatus === "active" && String(data.lastSignInAt || "").slice(0, 10) === today) return;
  await adminDb.collection(collection).doc(id).update({ accountStatus: "active", lastSignInAt: at.toISOString(), ...(data.accountStatus !== "active" ? { activatedAt: at.toISOString() } : {}) });
}

/** Marks every invited account whose owner has already signed in. Returns how many changed. */
export async function syncActivations() {
  let changed = 0;
  for (const collection of ["trainees", "supervisors"] as const) {
    const snap = await adminDb.collection(collection).where("accountStatus", "==", "invited").get();
    const docs = snap.docs.filter((d) => typeof d.data().authUid === "string" && d.data().authUid);
    for (let i = 0; i < docs.length; i += 100) {
      const chunk = docs.slice(i, i + 100);
      const { users } = await adminAuth.getUsers(chunk.map((d) => ({ uid: String(d.data().authUid) })));
      const signedIn = new Map(users.filter((u) => u.metadata.lastSignInTime).map((u) => [u.uid, new Date(u.metadata.lastSignInTime!).toISOString()]));
      for (const d of chunk) {
        const at = signedIn.get(String(d.data().authUid));
        if (!at) continue;
        await d.ref.update({ accountStatus: "active", activatedAt: at, lastSignInAt: at });
        changed += 1;
      }
    }
  }
  return changed;
}
