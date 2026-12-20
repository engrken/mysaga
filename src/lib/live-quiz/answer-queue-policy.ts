/**
 * Decide whether a locally queued answer must stay on this device after a
 * failed send. Authentication and temporary transport failures are not proof
 * that the server rejected or received the answer.
 */
export function shouldRetainPendingLiveQuizAnswer(status?: number): boolean {
  return status === undefined ||
    status === 401 ||
    status === 403 ||
    status === 404 ||
    status === 408 ||
    status === 423 ||
    status === 429 ||
    (status !== undefined && status >= 500 && status <= 599);
}

export function pendingLiveQuizAnswerFailureMessage(status?: number): string | null {
  if (status === 401) {
    return "Your sign-in has expired. This answer is still saved on this device; sign back in with the same student account to retry. SAGA has not confirmed receipt.";
  }
  if (status === 403) {
    return "This student account cannot currently submit to this session. Return with the student account that joined the session, or ask your teacher to verify class enrollment. The answer remains saved here; SAGA has not confirmed receipt.";
  }
  if (status === 404) {
    return "This session is not visible to the currently signed-in student account. Return with the original student account that joined this session; the saved answer remains on this device and SAGA has not confirmed receipt.";
  }
  return null;
}
