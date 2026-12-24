import "server-only";

import crypto from "node:crypto";
import { adminDb, adminStorage } from "@/lib/firebase/admin";
import { deleteDriveFile, readDriveFile, savePlatformFile } from "./supervisionDrive";

/**
 * Private files the platform keeps for itself: uploaded agreements, signed clearances,
 * documents and supervisor photos. The bytes live in Google Drive («ملفات المنصة») and
 * `storedFiles` maps each path to its Drive file, so callers only ever deal with a path.
 * Access is checked by the callers; nothing here is shared from Drive.
 */
export type StoredFile = { bytes: Uint8Array; contentType: string; meta: Record<string, string> };

const records = () => adminDb.collection("storedFiles");
const recordFor = (path: string) => records().doc(crypto.createHash("sha256").update(path).digest("hex"));
/** Local QA has a storage emulator and no Drive. */
const emulated = () => !!process.env.FIREBASE_STORAGE_EMULATOR_HOST;

export async function saveFile(path: string, bytes: Uint8Array, options: { contentType: string; meta?: Record<string, string> }) {
  const meta = options.meta || {};
  if (emulated()) {
    await adminStorage.bucket().file(path).save(Buffer.from(bytes), { contentType: options.contentType, resumable: false, metadata: { metadata: meta } });
    return;
  }
  const driveFileId = await savePlatformFile({ name: path, bytes, contentType: options.contentType });
  try {
    // Paths are unique per upload; `create` refuses to replace a file that is already stored.
    await recordFor(path).create({ path, driveFileId, contentType: options.contentType, size: bytes.length, meta, createdAt: new Date().toISOString() });
  } catch (error) {
    await deleteDriveFile(driveFileId).catch(() => undefined);
    throw error;
  }
}

/** Null when nothing is stored at this path. */
export async function readFileInfo(path: string) {
  if (emulated()) {
    const target = adminStorage.bucket().file(path);
    if (!(await target.exists())[0]) return null;
    const [info] = await target.getMetadata();
    return { contentType: info.contentType || "", meta: (info.metadata || {}) as Record<string, string>, driveFileId: "" };
  }
  const data = (await recordFor(path).get()).data();
  if (!data) return null;
  return { contentType: String(data.contentType || ""), meta: (data.meta || {}) as Record<string, string>, driveFileId: String(data.driveFileId) };
}

export async function readFile(path: string): Promise<StoredFile | null> {
  const info = await readFileInfo(path);
  if (!info) return null;
  const bytes = emulated() ? new Uint8Array((await adminStorage.bucket().file(path).download())[0]) : await readDriveFile(info.driveFileId);
  return { bytes, contentType: info.contentType, meta: info.meta };
}

export async function deleteFile(path: string) {
  if (emulated()) {
    await adminStorage.bucket().file(path).delete({ ignoreNotFound: true });
    return;
  }
  const info = await readFileInfo(path);
  if (!info) return;
  await deleteDriveFile(info.driveFileId);
  await recordFor(path).delete();
}
