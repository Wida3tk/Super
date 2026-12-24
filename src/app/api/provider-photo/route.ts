export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { deleteFile, readFile, saveFile } from "@/lib/drive/fileStore";
import { cookies } from "next/headers";
import { normalizeProviderPhotoUrl } from "@/lib/providerPhoto";

const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);

export async function POST(req: NextRequest) {
  const session = (await cookies()).get("__session")?.value;
  if (!session)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const decoded = await adminAuth
    .verifySessionCookie(session, true)
    .catch(() => null);
  if (
    !decoded ||
    decoded.email?.toLowerCase() !== process.env.ADMIN_EMAIL?.toLowerCase()
  )
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const form = await req.formData();
  const providerId = String(form.get("providerId") || "");
  const file = form.get("file");
  const provider = await adminDb
    .collection("supervisors")
    .doc(providerId)
    .get();
  if (!provider.exists)
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (
    !(file instanceof File) ||
    !allowed.has(file.type) ||
    file.size < 1 ||
    file.size > 5 * 1024 * 1024
  )
    return NextResponse.json({ error: "INVALID_IMAGE" }, { status: 400 });
  const ext =
    file.type === "image/png"
      ? "png"
      : file.type === "image/webp"
        ? "webp"
        : "jpg";
  const path = `provider-photos/${providerId}/${Date.now()}.${ext}`;
  try {
    await saveFile(path, new Uint8Array(await file.arrayBuffer()), { contentType: file.type });
  } catch (error) {
    console.error("[provider-photo] save", error);
    return NextResponse.json({ error: "UPLOAD_FAILED" }, { status: 503 });
  }
  const previous = String(provider.data()?.photoPath || "");
  // The version makes browsers drop the photo they cached before.
  const photo = `/api/provider-photo?id=${encodeURIComponent(providerId)}&v=${Date.now()}`;
  await provider.ref.update({
    photo,
    photoPath: path,
    updatedAt: new Date().toISOString(),
  });
  if (previous) await deleteFile(previous).catch((error) => console.error("[provider-photo] old photo", error));
  return NextResponse.json({ success: true, photo });
}

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") || "";
  const provider = await adminDb.collection("supervisors").doc(id).get();
  if (!provider.exists || provider.data()?.isActive === false)
    return new NextResponse(null, { status: 404 });
  if (!provider.data()?.photoPath) {
    const photoUrl = normalizeProviderPhotoUrl(provider.data()?.photo);
    let parsed: URL;
    try {
      parsed = new URL(photoUrl);
    } catch {
      return new NextResponse(null, { status: 404 });
    }
    if (
      parsed.protocol !== "https:" ||
      !["drive.google.com", "drive.usercontent.google.com"].includes(
        parsed.hostname,
      )
    )
      return new NextResponse(null, { status: 404 });
    const upstream = await fetch(parsed, { redirect: "follow" });
    const contentType = upstream.headers.get("content-type") || "";
    if (!upstream.ok || !contentType.startsWith("image/"))
      return new NextResponse(null, { status: 404 });
    return new NextResponse(new Uint8Array(await upstream.arrayBuffer()), {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
      },
    });
  }
  const stored = await readFile(String(provider.data()!.photoPath));
  if (!stored) return new NextResponse(null, { status: 404 });
  return new NextResponse(Buffer.from(stored.bytes), {
    headers: {
      "Content-Type": stored.contentType || "image/jpeg",
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
