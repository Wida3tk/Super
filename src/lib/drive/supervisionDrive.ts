import "server-only";

import { Readable } from "node:stream";
import { google, drive_v3 } from "googleapis";

export const SUPERVISION_DRIVE_ROOT_FOLDER_ID =
  process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID?.trim() ||
  "1ryH6iA_o8sSchRH-SNF6I8c-qBghpw2k";

export const DRIVE_CATEGORIES = {
  approvals: "الموافقات والمستندات",
  meeting_minutes: "محاضر الاجتماعات",
  activity_evidence: "أدلة الأنشطة",
  videos: "فيديوهات التطبيق",
} as const;

export type DriveCategory = keyof typeof DRIVE_CATEGORIES;

function authClient(subject?: string) {
  return new google.auth.JWT({
    email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    key: process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.replace(/\\n/g, "\n"),
    scopes: ["https://www.googleapis.com/auth/drive"],
    subject:
      subject ||
      process.env.GOOGLE_DRIVE_IMPERSONATED_EMAIL?.trim() ||
      process.env.GOOGLE_CALENDAR_ORGANIZER_EMAIL?.trim(),
  });
}

/** Acts as the platform's Drive account, or as another account of the organisation. */
export function getDriveClient(subject?: string) {
  return google.drive({ version: "v3", auth: authClient(subject) });
}

function escapeQuery(value: string) {
  return value.replace(/'/g, "\\'");
}

async function findOrCreateFolder(
  drive: drive_v3.Drive,
  parentId: string,
  name: string,
  appProperties: Record<string, string>,
) {
  const found = await drive.files.list({
    q: `'${escapeQuery(parentId)}' in parents and name='${escapeQuery(name)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    fields: "files(id,name)",
    pageSize: 1,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  const existing = found.data.files?.[0]?.id;
  if (existing) return existing;

  const created = await drive.files.create({
    supportsAllDrives: true,
    fields: "id",
    requestBody: {
      name,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentId],
      appProperties,
    },
  });
  if (!created.data.id) throw new Error("DRIVE_FOLDER_CREATE_FAILED");
  return created.data.id;
}

export async function ensureTraineeDriveFolder(params: {
  traineeId: string;
  traineeName: string;
  category: DriveCategory;
}) {
  const drive = getDriveClient();
  const safeName = params.traineeName.replace(/[\\/:*?"<>|]/g, "-").trim();
  const traineeFolder = await findOrCreateFolder(
    drive,
    SUPERVISION_DRIVE_ROOT_FOLDER_ID,
    `${safeName || "متدرب"} — ${params.traineeId.slice(0, 8)}`,
    { sulukeraType: "trainee", traineeId: params.traineeId },
  );
  const categoryFolder = await findOrCreateFolder(
    drive,
    traineeFolder,
    DRIVE_CATEGORIES[params.category],
    {
      sulukeraType: "category",
      traineeId: params.traineeId,
      category: params.category,
    },
  );
  return { drive, traineeFolder, categoryFolder };
}

export async function createResumableDriveUpload(params: {
  traineeId: string;
  traineeName: string;
  category: DriveCategory;
  fileName: string;
  mimeType: string;
  size: number;
  uploaderId: string;
  uploaderRole: string;
  readerEmails: Array<string | undefined>;
}) {
  const { drive, traineeFolder, categoryFolder } =
    await ensureTraineeDriveFolder(params);
  await syncTraineeFolderReaders(drive, traineeFolder, params.readerEmails);
  const tokenResult = await authClient().getAccessToken();
  const token = typeof tokenResult === "string" ? tokenResult : tokenResult?.token;
  if (!token) throw new Error("DRIVE_AUTH_FAILED");

  const response = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,size,webViewLink,webContentLink",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": params.mimeType,
        "X-Upload-Content-Length": String(params.size),
      },
      body: JSON.stringify({
        name: params.fileName,
        parents: [categoryFolder],
        appProperties: {
          sulukeraType: "traineeFile",
          traineeId: params.traineeId,
          category: params.category,
          uploaderId: params.uploaderId,
          uploaderRole: params.uploaderRole,
        },
      }),
    },
  );
  const uploadUrl = response.headers.get("location");
  if (!response.ok || !uploadUrl) {
    throw new Error(`DRIVE_UPLOAD_INIT_FAILED:${response.status}`);
  }
  return uploadUrl;
}

/**
 * Keeps each trainee folder private to the trainee, their current supervisor,
 * and the Workspace owner. Direct reader permissions left by a previous
 * supervisor assignment are removed. Inherited/owner permissions are never
 * touched.
 */
export async function syncTraineeFolderReaders(
  drive: drive_v3.Drive,
  folderId: string,
  emails: Array<string | undefined>,
) {
  const desired = new Set(
    emails
      .map((email) => email?.trim().toLowerCase())
      .filter(Boolean) as string[],
  );
  const current = await drive.permissions.list({
    fileId: folderId,
    supportsAllDrives: true,
    fields:
      "permissions(id,type,role,emailAddress,permissionDetails(inherited))",
  });
  const directUserPermissions = (current.data.permissions || []).filter(
    (permission) =>
      permission.id &&
      permission.type === "user" &&
      permission.role === "reader" &&
      !permission.permissionDetails?.some((detail) => detail.inherited),
  );

  await Promise.all(
    directUserPermissions
      .filter(
        (permission) =>
          permission.emailAddress &&
          !desired.has(permission.emailAddress.toLowerCase()),
      )
      .map((permission) =>
        drive.permissions.delete({
          fileId: folderId,
          permissionId: permission.id!,
          supportsAllDrives: true,
        }),
      ),
  );

  const existing = new Set(
    (current.data.permissions || [])
      .map((permission) => permission.emailAddress?.toLowerCase())
      .filter(Boolean),
  );
  await Promise.all(
    [...desired]
      .filter((email) => !existing.has(email))
      .map(async (email) => {
        try {
          await drive.permissions.create({
            fileId: folderId,
            supportsAllDrives: true,
            sendNotificationEmail: false,
            requestBody: { type: "user", role: "reader", emailAddress: email },
          });
        } catch (error: any) {
          if (![400, 409].includes(Number(error?.code))) throw error;
        }
      }),
  );
}

export async function getVerifiedDriveFile(fileId: string, traineeId: string) {
  const drive = getDriveClient();
  const result = await drive.files.get({
    fileId,
    supportsAllDrives: true,
    fields:
      "id,name,mimeType,size,webViewLink,webContentLink,appProperties,createdTime,modifiedTime",
  });
  if (
    result.data.appProperties?.sulukeraType !== "traineeFile" ||
    result.data.appProperties?.traineeId !== traineeId
  ) {
    throw new Error("DRIVE_FILE_MISMATCH");
  }
  return { drive, file: result.data };
}

export async function grantDriveFileReaders(
  drive: drive_v3.Drive,
  fileId: string,
  emails: Array<string | undefined>,
) {
  const unique = [...new Set(emails.map((email) => email?.trim().toLowerCase()).filter(Boolean))] as string[];
  await Promise.all(
    unique.map(async (email) => {
      try {
        await drive.permissions.create({
          fileId,
          supportsAllDrives: true,
          sendNotificationEmail: false,
          requestBody: { type: "user", role: "reader", emailAddress: email },
        });
      } catch (error: any) {
        if (![400, 403, 409].includes(Number(error?.code))) throw error;
      }
    }),
  );
}

/**
 * Creates a file with its content in one request. Sent with fetch rather than the
 * googleapis media upload, which needs a Node stream that is missing in the deployed bundle.
 */
async function createDriveFile(resource: { name: string; parents: string[]; mimeType: string; appProperties: Record<string, string> }, bytes: Uint8Array) {
  const tokenResult = await authClient().getAccessToken();
  const token = typeof tokenResult === "string" ? tokenResult : tokenResult?.token;
  if (!token) throw new Error("DRIVE_AUTH_FAILED");
  const boundary = `sulukera-${crypto.randomUUID()}`;
  const response = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` },
    body: Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(resource)}\r\n--${boundary}\r\nContent-Type: ${resource.mimeType}\r\n\r\n`),
      Buffer.from(bytes),
      Buffer.from(`\r\n--${boundary}--`),
    ]),
  });
  if (!response.ok) throw new Error(`DRIVE_UPLOAD_FAILED:${response.status}`);
  const created = (await response.json()) as { id?: string; webViewLink?: string };
  if (!created.id) throw new Error("DRIVE_UPLOAD_FAILED");
  return { id: created.id, link: created.webViewLink || "" };
}

const AGREEMENTS_FOLDER = "اتفاقيات الإشراف";

/** Saves a signed quote or agreement PDF in «اتفاقيات الإشراف» under the supervision Drive root. */
export async function saveAgreementPdf(params: { fileName: string; pdf: Uint8Array; offerId: string; kind: "quote" | "agreement" }) {
  const drive = getDriveClient();
  const folder = await findOrCreateFolder(drive, SUPERVISION_DRIVE_ROOT_FOLDER_ID, AGREEMENTS_FOLDER, { sulukeraType: "agreements" });
  return createDriveFile({
      name: params.fileName.replace(/[\\/:*?"<>|]/g, "-"),
      parents: [folder],
      mimeType: "application/pdf",
      appProperties: { sulukeraType: params.kind, offerId: params.offerId },
    }, params.pdf);
}

/** Saves a PDF into a named folder under the supervision root (e.g. «المخالصات المالية»). */
export async function saveSupervisionPdf(params: { folder: string; fileName: string; pdf: Uint8Array; appProperties: Record<string, string> }) {
  const drive = getDriveClient();
  const folder = await findOrCreateFolder(drive, SUPERVISION_DRIVE_ROOT_FOLDER_ID, params.folder, { sulukeraType: params.appProperties.sulukeraType || "documents" });
  return createDriveFile({ name: params.fileName.replace(/[\\/:*?"<>|]/g, "-"), parents: [folder], mimeType: "application/pdf", appProperties: params.appProperties }, params.pdf);
}

const PLATFORM_FILES_FOLDER = "ملفات المنصة";

/** Stores a private platform file (see fileStore.ts) and returns its Drive id. */
export async function savePlatformFile(params: { name: string; bytes: Uint8Array; contentType: string }) {
  const drive = getDriveClient();
  const folder = await findOrCreateFolder(drive, SUPERVISION_DRIVE_ROOT_FOLDER_ID, PLATFORM_FILES_FOLDER, { sulukeraType: "platformFiles" });
  return (await createDriveFile({ name: params.name.replace(/[\\/:*?"<>|]/g, "-"), parents: [folder], mimeType: params.contentType, appProperties: { sulukeraType: "platformFile" } }, params.bytes)).id;
}

export async function readDriveFile(fileId: string) {
  const result = await getDriveClient().files.get({ fileId, alt: "media", supportsAllDrives: true }, { responseType: "arraybuffer" });
  return new Uint8Array(result.data as unknown as ArrayBuffer);
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const GOOGLE_SHEET = "application/vnd.google-apps.spreadsheet";
export type HoursFile = { id: string; name: string; mimeType: string; modifiedTime: string; owner?: string };

/** Trainee trackers (by title) and supervisor workbooks (by their main sheet) changed since a day. */
export async function listHoursFiles(since: string): Promise<HoursFile[]> {
  const drive = getDriveClient();
  const base = `trashed=false and modifiedTime > '${since}T00:00:00Z' and (mimeType='${XLSX}' or mimeType='${GOOGLE_SHEET}')`;
  const files = new Map<string, HoursFile>();
  for (const match of ["name contains 'تتبع الساعات'", `fullText contains '"لوحة المعلومات الرئيسية"'`]) {
    let pageToken: string | undefined;
    do {
      const page: { data: drive_v3.Schema$FileList } = await drive.files.list({
        q: `${base} and ${match}`, fields: "nextPageToken,files(id,name,mimeType,modifiedTime,owners(emailAddress))", pageSize: 200, pageToken,
        supportsAllDrives: true, includeItemsFromAllDrives: true,
      });
      for (const f of page.data.files || []) if (f.id) files.set(f.id, { id: f.id, name: f.name || "", mimeType: f.mimeType || "", modifiedTime: f.modifiedTime || "", owner: f.owners?.[0]?.emailAddress || "" });
      pageToken = page.data.nextPageToken || undefined;
    } while (pageToken);
  }
  return [...files.values()];
}

/** Whether the file's owner account can lock it. Reads only. */
export async function canLockFile(file: Pick<HoursFile, "id" | "owner">) {
  if (!file.owner) return false;
  const result = await getDriveClient(file.owner).files.get({ fileId: file.id, supportsAllDrives: true, fields: "capabilities(canModifyOwnerContentRestriction)" });
  return result.data.capabilities?.canModifyOwnerContentRestriction === true;
}

/** View only for everyone, sharing unchanged. Only the owner can unlock it, from Drive. */
export async function lockFile(file: Pick<HoursFile, "id" | "owner">, reason: string) {
  if (!file.owner) throw new Error("DRIVE_OWNER_UNKNOWN");
  const result = await getDriveClient(file.owner).files.update({
    fileId: file.id, supportsAllDrives: true, fields: "contentRestrictions",
    requestBody: { contentRestrictions: [{ readOnly: true, ownerRestricted: true, reason }] },
  });
  if (!result.data.contentRestrictions?.some((item) => item.readOnly)) throw new Error("DRIVE_LOCK_FAILED");
}

/** The file as xlsx bytes; a Google Sheet is exported first. */
export async function readSpreadsheet(file: Pick<HoursFile, "id" | "mimeType">) {
  if (file.mimeType !== GOOGLE_SHEET) return readDriveFile(file.id);
  const result = await getDriveClient().files.export({ fileId: file.id, mimeType: XLSX }, { responseType: "arraybuffer" });
  return new Uint8Array(result.data as unknown as ArrayBuffer);
}

export async function deleteDriveFile(fileId: string) {
  try {
    await getDriveClient().files.delete({ fileId, supportsAllDrives: true });
  } catch (error) {
    if (Number((error as { code?: number }).code) !== 404) throw error;
  }
}
