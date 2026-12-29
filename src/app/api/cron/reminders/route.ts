import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerSecret } from '@/lib/security/secrets';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  if (!verifyBearerSecret(authHeader, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { adminDb } = await import('@/lib/firebase/admin');
    const { sendReminderEmail } = await import('@/lib/email/emailService');

    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const tomorrowDate = tomorrow.toISOString().split('T')[0];

    const snap = await adminDb.collection('bookings')
      .where('date', '==', tomorrowDate)
      .where('status', '==', 'confirmed')
      .where('reminderSent', '==', false)
      .get();

    let sent = 0;
    for (const doc of snap.docs) {
      const b = doc.data();
      try {
        const supSnap = await adminDb.collection('supervisors').doc(b.supervisorId).get();
        const supervisorName = supSnap.data()?.name || 'المشرف';

        await sendReminderEmail({
          studentName: b.studentName,
          studentEmail: b.studentEmail,
          supervisorName,
          date: b.date,
          time: b.time,
          meetLink: b.meetLink || '',
          managementToken: b.managementToken,
          locale: 'ar',
        });

        await doc.ref.update({ reminderSent: true });
        sent++;
      } catch (e) {
        console.error('Reminder error:', doc.id, e);
      }
    }

    // Trainees who stopped logging their hours, and months ending short.
    let loggingRemindersSent = 0;
    try {
      const { runLoggingReminders } = await import('@/lib/reminders/runLoggingReminders');
      loggingRemindersSent = (await runLoggingReminders()).sent;
    } catch (e) {
      console.error('Logging reminders failed:', e);
    }

    // Quotes and agreements waiting on the trainee or the supervisor.
    let agreementRemindersSent = 0;
    try {
      const { runAgreementReminders } = await import('@/lib/agreements/server');
      agreementRemindersSent = (await runAgreementReminders()).sent;
    } catch (e) {
      console.error('Agreement reminders failed:', e);
    }

    // Paid interview requests: trainees who have not booked or decided, and late-request summaries.
    let intakeFollowUps = { reminded: 0, summaries: 0 };
    try {
      const { runIntakeFollowUps } = await import('@/lib/onboarding/intakeFollowUpServer');
      intakeFollowUps = await runIntakeFollowUps();
    } catch (e) {
      console.error('Intake follow-ups failed:', e);
    }

    // Trainees coming back from leave tomorrow, and their supervisors.
    let leaveRemindersSent = 0;
    try {
      const { runLeaveReminders } = await import('@/lib/trainee/leaveServer');
      leaveRemindersSent = (await runLeaveReminders()).sent;
    } catch (e) {
      console.error('Leave reminders failed:', e);
    }

    // Supervisors coming back from leave tomorrow.
    let supervisorLeaveRemindersSent = 0;
    try {
      const { runSupervisorLeaveReminders } = await import('@/lib/supervisor/leaveServer');
      supervisorLeaveRemindersSent = (await runSupervisorLeaveReminders()).sent;
    } catch (e) {
      console.error('Supervisor leave reminders failed:', e);
    }

    // Monthly supervisor meetings held tomorrow (and the default schedule kept filled).
    let meetingRemindersSent = 0;
    try {
      const { runMeetingReminders } = await import('@/lib/meetings/server');
      meetingRemindersSent = await runMeetingReminders();
    } catch (e) {
      console.error('Meeting reminders failed:', e);
    }

    // The clinical supervisor's signature, the day after the evaluator signed.
    let secondSignatures = { signed: 0, blocked: 0 };
    try {
      const { runSecondSignatures } = await import('@/lib/competency/secondSign');
      secondSignatures = await runSecondSignatures();
    } catch (e) {
      console.error('Competency second signatures failed:', e);
    }

    // Competency videos are deleted 90 days after completion.
    let competencyVideosRemoved = 0;
    try {
      const { runCompetencyCleanup } = await import('@/lib/competency/cleanup');
      competencyVideosRemoved = (await runCompetencyCleanup()).removed;
    } catch (e) {
      console.error('Competency cleanup failed:', e);
    }

    return NextResponse.json({ success: true, remindersSent: sent, loggingRemindersSent, agreementRemindersSent, leaveRemindersSent, supervisorLeaveRemindersSent, meetingRemindersSent, competencyVideosRemoved, secondSignatures, intakeFollowUps });
  } catch (error) {
    console.error('Reminder cron failed:', error);
    return NextResponse.json({ error: 'REMINDER_JOB_FAILED' }, { status: 500 });
  }
}
