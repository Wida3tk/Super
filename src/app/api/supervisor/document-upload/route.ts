export const runtime = "nodejs";
export const maxDuration = 60;
import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { readFile, readFileInfo, saveFile } from "@/lib/drive/fileStore";
import {
  getAuthenticatedSupervisor,
  getAuthenticatedTrainee,
  requireAdmin,
} from "@/lib/auth/serverAuth";

const allowed = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

export async function POST(req: NextRequest) {
  try {
    const supervisor = await getAuthenticatedSupervisor();
    if (!supervisor)
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    const form = await req.formData();
    const traineeId = String(form.get("traineeId") || "");
    const file = form.get("file");
    const trainee = await adminDb.collection("trainees").doc(traineeId).get();
    if (
      !trainee.exists ||
      trainee.data()?.currentSupervisorId !== supervisor.id
    )
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    if (
      !(file instanceof File) ||
      file.size < 1 ||
      file.size > 10 * 1024 * 1024 ||
      !allowed.has(file.type)
    )
      return NextResponse.json({ error: "INVALID_FILE" }, { status: 400 });
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
    const path = `supervision-documents/${traineeId}/${Date.now()}-${crypto.randomUUID()}-${safeName}`;
    await saveFile(path, new Uint8Array(await file.arrayBuffer()), {
      contentType: file.type,
      meta: { traineeId, supervisorId: supervisor.id, originalName: file.name },
    });
    return NextResponse.json({ fileName: file.name, fileUrl: path, path });
  } catch (error) {
    console.error("Document upload failed", error);
    return NextResponse.json({ error: "UPLOAD_FAILED" }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  const supervisor = admin ? null : await getAuthenticatedSupervisor();
  const trainee = admin || supervisor ? null : await getAuthenticatedTrainee();
  if (!admin && !supervisor && !trainee)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const path = req.nextUrl.searchParams.get("path") || "";
  if (!path.startsWith("supervision-documents/"))
    return NextResponse.json({ error: "INVALID_PATH" }, { status: 400 });
  const info = await readFileInfo(path);
  if (!info) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const { meta } = info;
  if (supervisor && meta.uploadedByAssistant) {
    const record = await adminDb.collection("trainees").doc(String(meta.traineeId || "invalid")).get();
    if (!record.exists || record.data()?.currentSupervisorId !== supervisor.id) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  if (
    (supervisor && !meta.uploadedByAssistant && meta.supervisorId !== supervisor.id) ||
    (trainee && meta.traineeId !== trainee.id)
  )
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const stored = await readFile(path);
  if (!stored) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  return new NextResponse(Buffer.from(stored.bytes), {
    headers: {
      "Content-Type": info.contentType || "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(meta.originalName || "document")}`,
    },
  });
}
