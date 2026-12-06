# SAGA Live Quiz teaser release

This release adds an informational teaser card to the teacher Class Learning workspace and student Lessons and Quizzes workspace.

- The teaser is controlled by `NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER`.
- Local/development defaults to off.
- Production visibility is enabled by the Production-scoped Vercel environment variable.
- `SAGA_LIVE_QUIZ_ENABLED` remains false.
- No live-session APIs, WebSocket transport, PIN join flow, session database models, or database migrations are included in this release.
- The existing LMS question bank, individual quiz attempts, and gradebook behavior are unchanged.

Actual Live Quiz development continues independently on `feature/live-quiz-foundation-20261206` and its draft pull request. Do not merge or deploy that development branch as part of this teaser release.
