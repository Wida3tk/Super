/** Browser side: the server opens a Drive upload, the browser sends the file straight to Google, then the server checks it. */
export async function uploadCompetencyFile(slot: string, file: File, onProgress?: (percent: number) => void) {
  const post = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/competency", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP_${res.status}`);
    return data;
  };
  const mimeType = file.type || (/\.(mov)$/i.test(file.name) ? "video/quicktime" : /\.(mp4|m4v)$/i.test(file.name) ? "video/mp4" : "application/octet-stream");
  const send = async () => {
    const { uploadUrl } = await post({ action: "initiate", slot, fileName: file.name, mimeType, size: file.size });
    return new Promise<{ id: string }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", uploadUrl);
      xhr.setRequestHeader("Content-Type", mimeType);
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100)); };
      xhr.onerror = () => reject(new Error("UPLOAD_CONNECTION_FAILED"));
      xhr.onload = () => {
        if (xhr.status < 200 || xhr.status >= 300) return reject(new Error(`UPLOAD_FAILED_${xhr.status}`));
        try { resolve(JSON.parse(xhr.responseText)); } catch { reject(new Error("UPLOAD_RESPONSE_INVALID")); }
      };
      xhr.send(file);
    });
  };
  let uploaded: { id: string };
  // A dropped connection gets one fresh attempt before the candidate is asked to retry.
  try { uploaded = await send(); }
  catch (error) {
    if ((error as Error).message !== "UPLOAD_CONNECTION_FAILED") throw error;
    onProgress?.(0);
    uploaded = await send();
  }
  return post({ action: "complete", slot, fileId: uploaded.id });
}

export const UPLOAD_ERRORS: Record<string, string> = {
  VIDEO_ONLY: "هذه الخانة للفيديو فقط.",
  VIDEO_TOO_LARGE: "الفيديو أكبر من 300 ميجا. صوّره بجودة 720p أو قصّره ثم أعد المحاولة.",
  DOC_TYPE: "الملف يكون PDF أو صورة أو Word أو Excel.",
  DOC_TOO_LARGE: "الملف أكبر من 25 ميجا.",
  SLOT_CLOSED: "لا يمكن تعديل هذه الخانة الآن.",
  EXPIRED: "انتهت مهلة الخدمة. تواصل مع الإدارة للتجديد.",
  DRIVE_FAILED: "تعذّر بدء الرفع. حاول مجددًا بعد قليل.",
  UPLOAD_CONNECTION_FAILED: "انقطع الاتصال أثناء الرفع. تأكد من الإنترنت وأعد المحاولة.",
  FILE_NOT_VERIFIED: "لم نتمكن من التحقق من الملف المرفوع. أعد رفعه.",
};
