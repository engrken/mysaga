export type LiveQuizStreamSession = {
  id: string;
  status: string;
  currentQuestionIndex: number;
  eventSequence: number;
};

export type LiveQuizStreamSnapshot = LiveQuizStreamSession & {
  participantCount: number;
  connectedParticipantCount: number;
};

export type LiveQuizStreamStore = {
  countParticipants(sessionId: string): Promise<number>;
  countConnectedParticipants(sessionId: string, presenceCutoff: Date): Promise<number>;
  findSession(sessionId: string, schoolId: string): Promise<LiveQuizStreamSession | null>;
  subscribe?(sessionId: string, schoolId: string, signal: AbortSignal, onHint: () => void): Promise<void>;
};

type StreamTiming = {
  windowMs?: number;
  pollMs?: number;
  presenceRefreshMs?: number;
  heartbeatMs?: number;
};

const DEFAULT_TIMING: Required<StreamTiming> = {
  windowMs: 22_000,
  pollMs: 1_500,
  presenceRefreshMs: 15_000,
  heartbeatMs: 30_000
};

const TERMINAL_STATUSES = new Set(["COMPLETED", "CANCELLED"]);

function waitForPoll(
  milliseconds: number,
  signal: AbortSignal,
  setWake: (wake: (() => void) | null) => void
) {
  return new Promise<void>(resolve => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      setWake(null);
      resolve();
    };
    const timer = setTimeout(finish, milliseconds);
    setWake(finish);
    if (signal.aborted) finish();
    else signal.addEventListener("abort", finish, { once: true });
  });
}

/**
 * Creates the short-lived SSE notification bridge used by the authenticated
 * events route. The stream intentionally publishes only session snapshots;
 * clients fetch allowlisted event payloads through the JSON replay endpoint.
 */
export function createLiveQuizEventStreamResponse(
  request: Request,
  input: {
    sessionId: string;
    schoolId: string;
    initialSession: LiveQuizStreamSession;
    store: LiveQuizStreamStore;
    timing?: StreamTiming;
  }
): Response {
  const timing = { ...DEFAULT_TIMING, ...input.timing };
  const headers = {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "private, no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no"
  };

  let cancelled = false;
  let wakeCurrentPoll: (() => void) | null = null;
  let providerWakePending = false;
  let providerEnded = false;
  const streamAbort = new AbortController();
  const abortFromRequest = () => streamAbort.abort();
  if (request.signal.aborted) streamAbort.abort();
  else request.signal.addEventListener("abort", abortFromRequest, { once: true });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      let lastHeartbeatAt = Date.now();
      const emit = (value: string) => {
        if (cancelled || streamAbort.signal.aborted) return;
        controller.enqueue(encoder.encode(value));
      };
      const emitSnapshot = (snapshot: LiveQuizStreamSnapshot) => {
        emit(`id: ${snapshot.eventSequence}\ndata: ${JSON.stringify({
          session: snapshot,
          serverNow: new Date().toISOString()
        })}\n\n`);
        lastHeartbeatAt = Date.now();
      };

      const run = async () => {
        try {
          emit("retry: 2000\n\n");
          const presenceCutoff = () => new Date(Date.now() - 90_000);
          const [participantCount, connectedParticipantCount] = await Promise.all([
            input.store.countParticipants(input.sessionId),
            input.store.countConnectedParticipants(input.sessionId, presenceCutoff())
          ]);

          let lastSnapshot: LiveQuizStreamSnapshot = {
            ...input.initialSession,
            participantCount,
            connectedParticipantCount
          };
          emitSnapshot(lastSnapshot);

          if (TERMINAL_STATUSES.has(lastSnapshot.status)) return;

          // Pub/Sub is a wake-up hint only. PostgreSQL remains the source of
          // truth. In Production, the browser's authenticated JSON replay poll
          // is the recovery path if a provider wake-up is missed; the 1.5s
          // database-poll mode is reserved for unconfigured dev/test.
          if (input.store.subscribe) {
            void input.store.subscribe(input.sessionId, input.schoolId, streamAbort.signal, () => {
              providerWakePending = true;
              wakeCurrentPoll?.();
            }).catch(() => {
              // A failed subscriber is recovered by the client's durable JSON
              // replay loop; never hold this short-lived stream beyond its window.
            }).finally(() => {
              providerEnded = true;
              wakeCurrentPoll?.();
            });
          }

          const deadline = Date.now() + timing.windowMs;
          const finalPollMarginMs = Math.min(1_000, Math.max(250, Math.floor(timing.windowMs / 10)));
          let nextPresenceRefreshAt = Date.now() + timing.presenceRefreshMs;

          while (
            !cancelled &&
            !streamAbort.signal.aborted &&
            Date.now() + finalPollMarginMs < deadline
          ) {
            const remainingPollWindowMs = Math.max(0, deadline - Date.now() - finalPollMarginMs);
            if (input.store.subscribe) {
              // A configured provider is the wake-up source. Do not poll the
              // session row while it is idle; PostgreSQL is read only after a
              // sequence hint, while the browser's JSON replay remains the
              // recovery path for a missed hint or provider outage.
              if (!providerWakePending && !providerEnded) {
                await waitForPoll(
                  Math.min(timing.heartbeatMs, remainingPollWindowMs),
                  streamAbort.signal,
                  wake => { wakeCurrentPoll = wake; }
                );
              }
              if (cancelled || streamAbort.signal.aborted) break;
              if (providerWakePending) {
                providerWakePending = false;
              } else if (providerEnded) {
                break;
              } else {
                if (Date.now() - lastHeartbeatAt >= timing.heartbeatMs) {
                  emit(": keep-alive\\n\\n");
                  lastHeartbeatAt = Date.now();
                }
                continue;
              }
            } else {
              // Without a shared provider, retain the bounded development/test
              // PostgreSQL polling fallback.
              await waitForPoll(
                Math.min(timing.pollMs, remainingPollWindowMs),
                streamAbort.signal,
                wake => { wakeCurrentPoll = wake; }
              );
              if (cancelled || streamAbort.signal.aborted) break;
            }
            // Never begin another database query so close to the stream deadline
            // that the query could overrun the serverless function's maxDuration.
            if (Date.now() + finalPollMarginMs >= deadline) break;

            const current = await input.store.findSession(input.sessionId, input.schoolId);
            if (!current) break;

            let nextParticipantCount = lastSnapshot.participantCount;
            let nextConnectedParticipantCount = lastSnapshot.connectedParticipantCount;
            if (Date.now() >= nextPresenceRefreshAt) {
              const [total, connected] = await Promise.all([
                input.store.countParticipants(input.sessionId),
                input.store.countConnectedParticipants(input.sessionId, presenceCutoff())
              ]);
              nextParticipantCount = total;
              nextConnectedParticipantCount = connected;
              nextPresenceRefreshAt = Date.now() + timing.presenceRefreshMs;
            }

            const nextSnapshot: LiveQuizStreamSnapshot = {
              ...current,
              participantCount: nextParticipantCount,
              connectedParticipantCount: nextConnectedParticipantCount
            };
            const changed =
              nextSnapshot.eventSequence !== lastSnapshot.eventSequence ||
              nextSnapshot.status !== lastSnapshot.status ||
              nextSnapshot.currentQuestionIndex !== lastSnapshot.currentQuestionIndex ||
              nextSnapshot.participantCount !== lastSnapshot.participantCount ||
              nextSnapshot.connectedParticipantCount !== lastSnapshot.connectedParticipantCount;

            if (changed) {
              emitSnapshot(nextSnapshot);
              lastSnapshot = nextSnapshot;
            } else if (Date.now() - lastHeartbeatAt >= timing.heartbeatMs) {
              emit(": keep-alive\n\n");
              lastHeartbeatAt = Date.now();
            }

            if (TERMINAL_STATUSES.has(nextSnapshot.status)) break;
          }
        } catch {
          emit(": stream-reconnect\n\n");
        } finally {
          streamAbort.abort();
          request.signal.removeEventListener("abort", abortFromRequest);
          if (!cancelled) {
            try { controller.close(); } catch {}
          }
        }
      };

      void run();
    },
    cancel() {
      cancelled = true;
      streamAbort.abort();
      wakeCurrentPoll?.();
    }
  });

  return new Response(stream, { status: 200, headers });
}
