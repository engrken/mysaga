# AI Study Sets: foundation handoff

Branch: `feature/study-foundation` (branched from the default branch; **not** deployed, because `vercel.json` only deploys `main` and `qa-preview`).

Student-only, Gizmo-style study feature: AI-generated flashcards and quizzes from a lesson, pasted notes, or an extracted file, with spaced repetition.

## IMPORTANT: nothing here has been executed

The foundation was written without access to a shell, `npm`, a database, or the TypeScript compiler. **Nothing has been type-checked, linted, migrated, or run.** Treat step 1 below as mandatory before building on it.

## What exists

| Path | Purpose |
|---|---|
| `prisma/schema.prisma` | Adds `StudySourceType`, `StudySet`, `StudyItem`, `StudyProgress`, `StudyUsage`, and `School.studyAiEnabled` (default `false`) plus back-relations on `School` and `User` |
| `prisma/migrations/20261206000200_study_foundation/migration.sql` | Hand-written, additive migration for the above |
| `src/lib/study/flags.ts` | `SAGA_STUDY_ENABLED`, `SAGA_STUDY_DRIVE_ENABLED`, AI config check, daily limits |
| `src/lib/study/access.ts` | `requireStudyStudent()` guard; `findPublishedStudentLesson()`; `listStudentStudyLessons()` |
| `src/lib/study/quota.ts` | Atomic per-student daily quota (`consumeStudyQuota`, `refundStudyQuota`, `readStudyQuota`) |
| `src/lib/study/ai.ts` | Gemini REST wrapper `generateStudyItems()` (plain `fetch`, no new dependency), prompt builder, output parser, error classes |
| `src/lib/study/text.ts` | `htmlToPlainText`, `normalizeStudyText`, `studySourceHash`, `splitStudyText`, size constants |
| `src/lib/study/schedule.ts` | Leitner `nextReview()` and Manila-time `studyDayKey()` |
| `src/lib/study/schemas.ts` | Zod 4 request schemas (generate, item create/update, progress) |
| `src/app/api/study/status/route.ts` | `GET /api/study/status`, proving the flag + role + school opt-in wiring |
| `tests/study-foundation.test.mjs` | Unit tests for schedule, text, and AI wrapper (mocked fetch) |
| `.env.example` | New `SAGA_STUDY_*` and `GEMINI_API_KEY` entries |

## Step 1: verify (do this first)

1. `git diff main -- prisma/schema.prisma` must show **additions only** (the file was re-sent in full). Any removed or changed existing line is a bug; restore it.
2. `npx prisma validate` and `npx prisma generate`.
3. Confirm the migration matches the schema with no drift:
   `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --shadow-database-url "$SHADOW_DATABASE_URL" --exit-code`
   Fix the SQL if it reports differences. Never edit migrations that already shipped.
4. `npx tsc --noEmit` (imports like `activityEnrollmentIdentity` and `LmsStudentIdentity` were copied from `lms-quiz-access.ts` usage; confirm names and signatures).
5. `node --experimental-strip-types --test tests/study-foundation.test.mjs`
6. `npm run lint` on the new files.

## Step 2: wire into the repo pipeline (deliberately not done yet)

Only after step 1 is green, edit `package.json`:

- Add `"test:study": "node --experimental-strip-types --test tests/study-foundation.test.mjs"` (match the flags used by the other `test:*` scripts).
- Append `&& npm run test:study` to both the `test` and `build` scripts.
- Add `src/lib/study`, `src/app/api/study`, and later the study UI paths to the explicit `lint` file list (it runs with `--max-warnings=0`).
- Check whether `npm run version:feature` and the footer-version test expect a release bump.

## Rules

- Tested modules (`schedule.ts`, `text.ts`, `ai.ts`) must stay **leaf modules**: no local imports. `tsconfig` has no `allowImportingTsExtensions`, so Node's strip-types runner cannot resolve extensionless local imports.
- Study data is private per student. Every query scopes by `studentId` and `schoolId`. Never touch grade, `Lms*` quiz, or `QuizAttempt` tables.
- `requireStudyStudent()` returns 404 when the feature is off globally or the school has not opted in, and 403 for teachers, logged-out users, and demo sessions.
- Send only study-material text to the model: no names, student numbers, emails, or IDs. Never log source text or the API key.
- Migrations must stay additive: the production build runs `prisma migrate deploy`.
- Develop and test on `qa-preview` or a PR targeting it; do not merge to `main` until the privacy items below are cleared.

## Next phases

1. `POST /api/study/generate`: Zod-validate with `generateStudySetSchema`; for `lesson` source load text server-side via `findPublishedStudentLesson` + `htmlToPlainText`; cap size; `studySourceHash`; reuse an existing set for the same `(schoolId, lessonId, sourceHash)` by cloning its items without consuming quota; otherwise `consumeStudyQuota("generate")` (429 `daily_limit` when denied), call `generateStudyItems`, `refundStudyQuota` on failure, save `StudySet` + `StudyItem` rows in one transaction. Set `export const maxDuration = 60` and keep calls to 10 to 15 cards.
2. CRUD for sets and items, scoped to the owner.
3. `GET /api/study/review/due` and `POST /api/study/progress` using `nextReview()`.
4. Student UI under the existing student portal: Study home, Pick source, generating state, edit, flashcards, quiz, review. Reuse existing components and Bootstrap styling.
5. Client-side file extraction (`pdfjs-dist`, `mammoth`, JSZip; client-only, dynamically imported) so no file passes through a function body (4.5 MB limit on Hobby). This needs new dependencies and a lockfile update.
6. "Explain simply" (`explain` quota) and answer grading.
7. Drive source behind `SAGA_STUDY_DRIVE_ENABLED`, reusing the existing server-side student Drive helpers and `drive.file` scope only. No new OAuth scopes.

## Open decisions and caveats

- **Privacy gate (blocking for production):** sending lesson or notes text to Gemini is a new data flow. Free-tier content may be used by Google to improve its products. Run the same privacy review as COGNIX, update the privacy page and in-app notice, and keep `School.studyAiEnabled` off by default. A UI to toggle it per school (tenant admin) is not built yet.
- `StudySet.lessonId` is a plain string, not a foreign key, to avoid coupling to `LmsLesson`; stale ids are harmless, but decide whether to add a nullable FK with `SetNull`.
- Lesson prerequisite locking (`LmsLesson.prerequisiteId`) is not evaluated; only `isLocked` is respected.
- `LmsLesson.content` is assumed to be rich-text HTML; confirm with real data.
- `SAGA_STUDY_MODEL` has no default on purpose. Pick a current Gemini Flash model and check its free-tier limits in Google AI Studio.
- Not inspected while building this: `src/app` route and page structure, student portal components, `src/lib/plans.ts`, existing tests, `.github` workflows, and the Python `api/` folder.
