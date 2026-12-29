import { NextResponse } from "next/server";
import { getAuthenticatedSupervisor } from "@/lib/auth/serverAuth";
import { offersSupervision } from "@/lib/admin/accountType";
import { CERTIFICATE_TEMPLATE } from "@/lib/meetings/model";
import { certificatesCol, listMeetings } from "@/lib/meetings/server";

export const dynamic = "force-dynamic";

/** The meetings a supervisor is invited to, whether they attended, and their certificates. */
export async function GET() {
  const supervisor = await getAuthenticatedSupervisor();
  if (!supervisor) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  if (!offersSupervision(supervisor as { accountType?: unknown })) return NextResponse.json({ meetings: [], certificates: [] });
  const [meetings, certificates] = await Promise.all([listMeetings(), certificatesCol().where("supervisorId", "==", supervisor.id).get()]);
  return NextResponse.json({
    meetings: meetings.filter((m) => m.status === "scheduled").map((m) => ({ id: m.id, title: m.title, date: m.date, time: m.time, meetLink: m.meetLink, attended: m.attendees.includes(supervisor.id), attendanceSaved: !!m.attendanceSavedAt })),
    certificates: certificates.docs.filter((d) => d.data().status === "issued").map((d) => ({ id: d.id, title: String(d.data().meetingTitle || d.data().title), presenter: d.data().kind === "presenter", ready: d.data().template === CERTIFICATE_TEMPLATE, date: String(d.data().date), number: String(d.data().number), hours: Number(d.data().hours) }))
      .sort((a, b) => b.date.localeCompare(a.date)),
  }, { headers: { "Cache-Control": "no-store" } });
}
