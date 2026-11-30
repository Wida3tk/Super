import "server-only";

import { VIDEO_RETENTION_DAYS, type Assessment } from "./model";
import { col, log } from "./server";
import { deleteFile, driveClient } from "./drive";

/**
 * Skill videos show children, so they are deleted 90 days after the assessment
 * is completed. Data sheets, letters and the signed form stay.
 */
export async function runCompetencyCleanup(now = new Date()) {
  const cutoff = new Date(now.getTime() - VIDEO_RETENTION_DAYS * 86400000).toISOString();
  // One equality filter only: no composite index needed. Completed assessments are few.
  const snap = await col().where("stage", "==", "done").get();
  let removed = 0;
  const drive = driveClient();
  for (const doc of snap.docs) {
    const a = { id: doc.id, ...doc.data() } as Assessment & { videosDeletedAt?: string };
    if (a.videosDeletedAt || !a.completedAt || a.completedAt > cutoff) continue;
    let count = 0;
    const update: Record<string, unknown> = { videosDeletedAt: now.toISOString() };
    for (const [key, skill] of Object.entries(a.skills || {})) {
      if (!skill.fileId) continue;
      await deleteFile(drive, skill.fileId);
      update[`skills.${key}.fileId`] = null;
      update[`skills.${key}.videoDeletedAt`] = now.toISOString();
      count += 1;
    }
    await doc.ref.update(update);
    removed += count;
    await log(a.id, "videos_deleted", "system", { count });
  }
  return { removed };
}
