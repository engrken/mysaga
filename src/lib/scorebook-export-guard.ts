/**
 * Keep scorebook exports behind both debounced save queues.
 *
 * Flush sequentially to avoid starting an export while either queue still has
 * writes in flight. Each callback owns its batching, retry and error reporting.
 */
export async function ensureScorebookExportReady(
  flushWorkbook: () => Promise<boolean>,
  flushAttendance: () => Promise<boolean>
): Promise<boolean> {
  if (!await flushWorkbook()) return false;
  if (!await flushAttendance()) return false;
  return true;
}
