/**
 * What a trainee may correct or delete themselves: hours they recorded that nobody has decided on
 * yet. Approved hours need the administration to return them first; sessions recorded by the
 * supervisor and imported hours are never the trainee's to change.
 */
export function canChangeOwnEntry(row: Record<string, any> | null | undefined): boolean {
  return Boolean(row) &&
    ["draft", "submitted", "revision_requested"].includes(row!.status) &&
    !String(row!.activityType || "").startsWith("supervision_") &&
    !row!.sessionId && !row!.priorCreditId && !row!.importGap;
}
