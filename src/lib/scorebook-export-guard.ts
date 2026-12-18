/**
 * Keep scorebook exports behind both debounced save queues.
 *
 * Flush sequentially to avoid starting an export while either queue still has
 * writes in flight. Recheck after both flushes because another edit can arrive
 * while the second queue is being saved. Each callback owns its batching,
 * retry and error reporting.
 */
export async function ensureScorebookExportReady(
  flushWorkbook: () => Promise<boolean>,
  flushAttendance: () => Promise<boolean>,
  areQueuesEmpty: () => boolean
): Promise<boolean> {
  while (true) {
    if (!await flushWorkbook()) return false;
    if (!await flushAttendance()) return false;
    if (areQueuesEmpty()) return true;
  }
}
