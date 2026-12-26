# SAGA tenant ownership inventory

**Status:** static Prisma-schema inventory reflecting merged PR #357's selected tenant-context migration and Live Quiz relationship integrity. This is not a Production database audit and does not mean RLS is enabled.

**Source:** `prisma/schema.prisma` on `main`, schema baseline following PR #354 and PR #357 (school-scoped foreign keys, transaction context, and Live Quiz participant integrity). This inventory was produced from GitHub source only; no Neon connection or SQL query was used.

## Summary

The schema contains **58 models**:

| Classification | Models | Interpretation |
|---|---:|---|
| Direct tenant key | 20 | Model has a required `schoolId` column. |
| Relation-inherited tenant | 35 | No direct `schoolId`; ownership must be derived through one or more related records. |
| Root / auth / system review | 3 | Must be classified intentionally; do not assume tenant-owned or globally readable. |

## Direct `schoolId` models (20)

`TenantPayment`, `User`, `TenantInvitation`, `TenantInvoice`, `StudentDirectoryRequest`, `StudentDirectory`, `StudentSchoolRemoval`, `Subject`, `GoogleChatConnection`, `GoogleDriveConnection`, `GoogleDriveStudentConnection`, `GoogleIdentity`, `GoogleDriveFilePermission`, `GoogleChatSpace`, `GoogleChatMembershipSync`, `Announcement`, `SchoolAnnouncement`, `LmsLiveQuizSession`, `LmsLiveQuizParticipant`, and `LmsLiveQuizFeedback`.

## Relation-inherited models (35)

| Model | Ownership path(s) in the Prisma schema |
|---|---|
| `TenantInvoiceReminder` | invoice → TenantInvoice |
| `GradeBand` | subject → Subject |
| `Enrollment` | subject → Subject; student → User |
| `GradeChangeHistory` | enrollment → Enrollment; actor → User |
| `GradeCategory` | subject → Subject; parent → GradeCategory |
| `Assessment` | subject → Subject; category → GradeCategory |
| `Score` | enrollment → Enrollment; assessment → Assessment |
| `GradeVerificationEmailDelivery` | subject → Subject; enrollment → Enrollment |
| `AuditEvent` | actor → User |
| `PasswordResetToken` | user → User |
| `EmailChangeToken` | user → User |
| `SecurityOtp` | user → User |
| `BankQuestion` | teacher → User |
| `ClassActivity` | subject → Subject; assessment → Assessment |
| `ClassActivityAttachment` | activity → ClassActivity |
| `ActivitySubmission` | activity → ClassActivity; enrollment → Enrollment |
| `ActivityRubricEvaluation` | submission → ActivitySubmission |
| `ActivitySubmissionFile` | submission → ActivitySubmission |
| `QuizAttempt` | activity → ClassActivity; enrollment → Enrollment |
| `LmsModule` | subject → Subject |
| `LmsActivity` | module → LmsModule; assessment → Assessment |
| `LmsLesson` | activity → LmsActivity; prerequisite → LmsLesson |
| `LmsLessonAttachment` | lesson → LmsLesson |
| `LmsLessonProgress` | student → User; lesson → LmsLesson |
| `LmsLessonNote` | student → User; lesson → LmsLesson |
| `LmsQuiz` | activity → LmsActivity |
| `LmsQuizQuestion` | quiz → LmsQuiz |
| `LmsQuizAttempt` | quiz → LmsQuiz; student → User; enrollment → Enrollment |
| `LmsQuizResponse` | attempt → LmsQuizAttempt; sourceQuestion → LmsQuizQuestion |
| `AnnouncementRead` | announcement → Announcement; student → User |
| `ClassChatMessage` | subject → Subject; author → User |
| `ClassChatReadReceipt` | subject → Subject; user → User |
| `LmsLiveQuizAnswer` | session → LmsLiveQuizSession; participant → LmsLiveQuizParticipant |
| `LmsLiveQuizEvent` | session → LmsLiveQuizSession |
| `LmsLiveQuizOutbox` | session → LmsLiveQuizSession |

Every relation path above needs a policy design that resolves the tenant from authoritative parent rows. Where a model has multiple parent paths, all relevant parents must agree on the same school; choosing just one path may leave a cross-school link possible.

## Root, authentication and system models (3)

| Model | Initial classification question |
|---|---|
| `School` | Tenant registry/control-plane root. Define which public school metadata may be read without tenant context and which management operations require a platform or school-manager authorization. |
| `AuthThrottle` | Authentication/rate-limit state. Confirm whether keys are intentionally global, school-qualified, or identity-qualified; apply a privacy-safe retention policy. |
| `EmailVerificationChallenge` | Identity verification state. Determine whether the binding hash identifies a school/account and whether challenge lookup is intentionally independent of tenant context. |

These are not automatically exempt from protection. They require explicit control-plane/authentication policy.

## Relationship integrity already added by PR #354

PR #354 added 19 school-scoped relationship constraints for the following links:

- TenantInvitation → User (creator)
- Subject → User (teacher)
- GoogleChatConnection / GoogleDriveConnection → User (teacher)
- GoogleDriveStudentConnection → User (student)
- GoogleIdentity → User
- GoogleDriveFilePermission → User (owner and recipient), and Subject
- GoogleChatSpace → Subject and User (teacher)
- GoogleChatMembershipSync → Subject and Enrollment
- Announcement → Subject and User (author)
- SchoolAnnouncement → User (author)
- LmsLiveQuizSession → User (host teacher)
- LmsLiveQuizFeedback → LmsLiveQuizSession and User

PR #357 additionally persists `schoolId` on `LmsLiveQuizParticipant` and adds composite foreign keys that constrain participants to a same-school session and student, and answers to their participant/session pair. It also adds the matching disposable-PostgreSQL migration preflight and tests. These changes do **not** mean every tenant-bearing relationship is now school-constrained: inherited LMS/gradebook/chat rows, Live Quiz answers/events/outbox, and Drive permissions linked to ClassActivity/LmsActivity/ActivitySubmission still need explicit same-school review.

## Scalar identifiers requiring application-path review

These fields are not declared as Prisma relations in the current schema and therefore do not appear in the relationship graph:

- `StudentDirectoryRequest.reviewedById`; `StudentSchoolRemoval.removedById` / `restoredById`
- `AuditEvent.entityId` (polymorphic entity reference)
- `ClassActivity.categoryId` and `LmsActivity.categoryId`
- `GoogleDriveFilePermission.fileId`, `permissionId`, and `entitlementKey`
- `LmsQuizResponse.questionId`
- Other opaque object/file keys such as `fileKey` and Live Quiz `questionKey` / `idempotencyKey` are identifiers, not tenant relationships by themselves.

Review the corresponding handlers and service code before designing policies. Do not invent foreign-key targets for opaque IDs or infer a tenant from a caller-supplied identifier.

## Remaining isolation work after PR #357

1. Run the catalog posture audit only when an authorized restricted Production runtime credential and sufficient database capacity are available; it has not been run as part of this source work.
2. Finish the 128-route/access-path review, including any Server Actions/page-local handlers, callbacks, raw SQL, nested writes, workers, and cross-school platform operations.
3. Scope public registration and remaining pre-session identity flows; complete all parent relationship chains and Drive/object-storage ownership review.
4. Expand two-school disposable-PostgreSQL tests using restricted runtime roles to cover missing context, cross-school read/write, all multi-parent mismatches, nested writes, raw SQL, rollback, pooling, public registration, and workers.
5. Design table-by-table RLS policies (`USING` and `WITH CHECK`) only after every relevant access path uses the transaction client; separately review table ownership, `FORCE ROW LEVEL SECURITY`, and least-privilege runtime grants.

## Safety boundary

No Production database access, Neon branch/compute, migration, DDL/DML, role or grant change, RLS policy, environment change, or deployment is included in this inventory update. PR #357 was merged as a source/CI foundation only.
