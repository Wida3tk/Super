import "server-only";

import { google, drive_v3 } from "googleapis";
import { safeFolderName } from "./model";

/**
 * Competency files live in the shared drive «تقييم الكفاءة - CA», reached with
 * the platform's own service account (the Firebase one), which is a content
 * manager there. One folder per candidate; the linked evaluator and the
 * clinical supervisor get read access to that folder only.
 */
export const COMPETENCY_DRIVE_ID = process.env.COMPETENCY_DRIVE_ID?.trim() || "0AJiTWT9JhOWqUk9PVA";

function privateKey() {
  let key = (process.env.FIREBASE_PRIVATE_KEY_BASE64
    ? Buffer.from(process.env.FIREBASE_PRIVATE_KEY_BASE64.trim(), "base64").toString("utf8")
    : process.env.FIREBASE_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
  // Tolerate a key pasted without its BEGIN/END lines.
  if (key && !key.includes("BEGIN PRIVATE KEY")) {
    const body = key.replace(/^n(?=MII)/, "").replace(/\s+/g, "");
    key = `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)?.join("\n")}\n-----END PRIVATE KEY-----\n`;
  }
  return key;
}

function auth() {
  return new google.auth.JWT({
    email: process.env.FIREBASE_CLIENT_EMAIL?.trim(),
    key: privateKey(),
    scopes: ["https://www.googleapis.com/auth/drive"],
  });
}

export function driveClient() {
  return google.drive({ version: "v3", auth: auth() });
}

const q = (v: string) => v.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export async function ensureCandidateFolder(drive: drive_v3.Drive, assessmentId: string, name: string) {
  const found = await drive.files.list({
    q: `'${q(COMPETENCY_DRIVE_ID)}' in parents and appProperties has { key='assessmentId' and value='${q(assessmentId)}' } and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    corpora: "drive", driveId: COMPETENCY_DRIVE_ID, supportsAllDrives: true, includeItemsFromAllDrives: true,
    fields: "files(id)", pageSize: 1,
  });
  const existing = found.data.files?.[0]?.id;
  if (existing) return existing;
  const created = await drive.files.create({
    supportsAllDrives: true, fields: "id",
    requestBody: { name: safeFolderName(name, assessmentId), mimeType: "application/vnd.google-apps.folder", parents: [COMPETENCY_DRIVE_ID], appProperties: { sulukeraType: "competency", assessmentId } },
  });
  if (!created.data.id) throw new Error("DRIVE_FOLDER_CREATE_FAILED");
  return created.data.id;
}

/** Keeps the folder's direct readers to exactly these emails. */
export async function syncFolderReaders(drive: drive_v3.Drive, folderId: string, emails: Array<string | undefined | null>) {
  const desired = new Set(emails.map((e) => String(e || "").trim().toLowerCase()).filter((e) => e.includes("@")));
  const current = await drive.permissions.list({ fileId: folderId, supportsAllDrives: true, fields: "permissions(id,type,role,emailAddress,permissionDetails(inherited))" });
  const direct = (current.data.permissions || []).filter((p) => p.id && p.type === "user" && p.role === "reader" && !p.permissionDetails?.some((d) => d.inherited));
  for (const p of direct) {
    if (p.emailAddress && !desired.has(p.emailAddress.toLowerCase())) {
      await drive.permissions.delete({ fileId: folderId, permissionId: p.id!, supportsAllDrives: true });
    }
  }
  const have = new Set((current.data.permissions || []).map((p) => p.emailAddress?.toLowerCase()).filter(Boolean));
  for (const email of desired) {
    if (have.has(email)) continue;
    try {
      await drive.permissions.create({ fileId: folderId, supportsAllDrives: true, sendNotificationEmail: false, requestBody: { type: "user", role: "reader", emailAddress: email } });
    } catch (error) {
      // An address without a Google account cannot be granted; the evaluator then watches through the admin.
      if (![400, 403, 404].includes(Number((error as { code?: number }).code))) throw error;
    }
  }
}

/** Starts a resumable upload the browser finishes directly with Google (no size limit on our side). */
export async function startUpload(params: { folderId: string; assessmentId: string; slot: string; fileName: string; mimeType: string; size: number; origin?: string | null }) {
  const token = (await auth().getAccessToken()).token;
  if (!token) throw new Error("DRIVE_AUTH_FAILED");
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json; charset=UTF-8",
    "X-Upload-Content-Type": params.mimeType || "application/octet-stream",
    "X-Upload-Content-Length": String(params.size),
  };
  // The session URL is then usable from this browser origin (CORS).
  if (params.origin) headers.Origin = params.origin;
  const response = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,size,mimeType", {
    method: "POST", headers,
    body: JSON.stringify({ name: `${params.slot} — ${params.fileName}`.slice(0, 200), parents: [params.folderId], appProperties: { sulukeraType: "competencyFile", assessmentId: params.assessmentId, slot: params.slot } }),
  });
  const url = response.headers.get("location");
  if (!response.ok || !url) throw new Error(`DRIVE_UPLOAD_INIT_FAILED:${response.status}`);
  return url;
}

/** The uploaded file must be ours, for this candidate and this slot. */
export async function verifyUpload(drive: drive_v3.Drive, fileId: string, assessmentId: string, slot: string) {
  const file = await drive.files.get({ fileId, supportsAllDrives: true, fields: "id,name,size,mimeType,appProperties,trashed" });
  const props = file.data.appProperties || {};
  if (file.data.trashed || props.sulukeraType !== "competencyFile" || props.assessmentId !== assessmentId || props.slot !== slot) throw new Error("DRIVE_FILE_MISMATCH");
  return file.data;
}

export async function deleteFile(drive: drive_v3.Drive, fileId: string) {
  try {
    await drive.files.delete({ fileId, supportsAllDrives: true });
  } catch (error) {
    if (Number((error as { code?: number }).code) !== 404) throw error;
  }
}

/**
 * Can the platform reach the shared drive with its own account? Shown on the
 * admin page so a wrong or missing membership is found before a candidate uploads.
 */
export async function driveStatus() {
  const account = process.env.FIREBASE_CLIENT_EMAIL?.trim() || "";
  try {
    const drive = driveClient();
    const res = await Promise.race([
      drive.drives.get({ driveId: COMPETENCY_DRIVE_ID, fields: "name,capabilities(canAddChildren,canDeleteChildren,canShare)" }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("TIMEOUT")), 8000)),
    ]);
    const caps = res.data.capabilities || {};
    const ok = !!(caps.canAddChildren && caps.canDeleteChildren && caps.canShare);
    return { ok, account, name: res.data.name || "", problem: ok ? "" : "ROLE" };
  } catch (error) {
    const code = Number((error as { code?: number }).code);
    return { ok: false, account, name: "", problem: code === 404 || code === 403 ? "NOT_MEMBER" : (error as Error).message === "TIMEOUT" ? "TIMEOUT" : code === 401 ? "AUTH" : "ERROR" };
  }
}
