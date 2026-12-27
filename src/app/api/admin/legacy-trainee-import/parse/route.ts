import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { parseTraineeTracker, TRACKER_ERRORS } from "@/lib/imports/traineeTracker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!(await requireAdmin())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const form = await request.formData();
    const file = form.get("file");
    const license = String(form.get("license") || "");
    if (!(file instanceof File) || !["QASP-S", "QBA"].includes(license)) {
      return NextResponse.json({ error: "INVALID_FILE_OR_LICENSE" }, { status: 400 });
    }
    if (file.size > 12 * 1024 * 1024) {
      return NextResponse.json({ error: "FILE_TOO_LARGE" }, { status: 413 });
    }

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await file.arrayBuffer()) as never);
    const { name, email, startDate, activities } = parseTraineeTracker(workbook);
    const totalSupervision = activities
      .filter((row) => String(row.activityType).startsWith("supervision_"))
      .reduce((sum, row) => sum + Number(row.duration), 0);

    return NextResponse.json({
      trainees: [
        {
          info: { name, email, supervisionStartDate: startDate },
          supervisorSummary: { license, totalSupervision },
          activities,
        },
      ],
      summary: {
        name,
        email,
        license,
        activityCount: activities.length,
        fieldworkHours: activities
          .filter((row) => ["direct", "indirect"].includes(String(row.activityType)))
          .reduce((sum, row) => sum + Number(row.duration), 0),
        supervisionHours: totalSupervision,
      },
    });
  } catch (error) {
    if (error instanceof Error && TRACKER_ERRORS.includes(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("Tracker parse failed", error);
    return NextResponse.json({ error: "TRACKER_PARSE_FAILED" }, { status: 400 });
  }
}
