/**
 * A month closes when the supervisor has approved it and the trainee has acknowledged it, or
 * when the administration locks it: `monthlyApprovals/{traineeId}_{month}.locked`. Only the
 * administration can open it again. Old `monthlySnapshots.lockedAt` values are not used here,
 * because no screen can clear them.
 */
export const MONTH_LOCKED_MESSAGE = "هذا الشهر مقفل بعد اعتماده. لتعديله تواصل مع الإدارة لفتحه.";
