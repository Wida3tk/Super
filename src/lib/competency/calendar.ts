import "server-only";

import { createCalendarEvent, updateCalendarEvent } from "@/lib/calendar/googleCalendar";
import { recordOperationalFailure } from "@/lib/operations/monitoring";

/**
 * Puts a competency interview in Google Calendar, the same way initial
 * interview bookings are: an event on the organisation's calendar with the
 * evaluator and the candidate invited, so it lands in the evaluator's own
 * (Gmail) calendar, with a Meet link. Never blocks the booking: a failure is
 * logged in the operations monitor and the interview stands.
 */
export async function syncInterviewEvent(params: {
  assessmentId: string; candidateName: string; candidateEmail: string; evaluatorName: string; evaluatorEmail?: string;
  at: string; existingEventId?: string | null;
}) {
  const start = `${params.at}:00+03:00`;
  const end = new Date(Date.parse(start) + 30 * 60 * 1000).toISOString();
  try {
    if (params.existingEventId) {
      await updateCalendarEvent(params.existingEventId, start, end, "Asia/Riyadh");
      return { eventId: params.existingEventId, meetLink: "" };
    }
    const event = await createCalendarEvent({
      summary: `مقابلة تقييم الكفاءة — ${params.candidateName}`,
      description: `مقابلة تقييم الكفاءة (30 دقيقة) عبر واجهة الإشراف الموحدة | سلوكيرا مع ${params.evaluatorName}.`,
      startDateTime: start,
      endDateTime: end,
      attendeeEmails: [params.candidateEmail, params.evaluatorEmail].filter((e): e is string => !!e),
      timeZone: "Asia/Riyadh",
    });
    return { eventId: event.googleEventId, meetLink: event.meetLink };
  } catch (error) {
    console.error("competency calendar", error);
    await recordOperationalFailure({
      service: "google_calendar", operation: params.existingEventId ? "update_competency_interview" : "create_competency_interview",
      entityType: "competencyAssessment", entityId: params.assessmentId, error, retryPayload: { assessmentId: params.assessmentId },
    }).catch(() => undefined);
    return null;
  }
}
