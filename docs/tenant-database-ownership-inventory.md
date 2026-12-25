# SAGA tenant ownership inventory

**Status:** static Prisma-schema inventory for the tenant-isolation foundation. This document is not a Production database audit and does not enable RLS.

**Source:** `prisma/schema.prisma` on `main`, schema baseline following PR #354 (school-scoped foreign-key integrity). This inventory was produced from GitHub source only; no Neon connection or SQL query was used.

## Summary

The schema contains **58 models**:

| Classification | Models | Interpretation |
|---|---:|---|
| Direct tenant key | 19 | Model has a required `schoolId` column. |
| Relation-inherited tenant | 36 | No direct `schoolId`; ownership must be derived through one or more related records. |
| Root / auth / system review | 3 | Must be classified intentionally; do not assume tenant-owned or globally readable. |

## Direct `schoolId` models (19)

`TenantPayment`, `User`, `TenantInvitation`, `TenantInvoice`, `StudentDirectoryRequest`, `StudentDirectory`, `StudentSchoolRemoval`, `Subject`, `GoogleChatConnection`, `GoogleDriveConnection`, `GoogleDriveStudentConnection`, `GoogleIdentity`, `GoogleDriveFilePermission`, `GoogleChatSpace`, `GoogleChatMembershipSync`, `Announcement`, `SchoolAnnouncement`, `LmsLiveQuizSession`, and `LmsLiveQuizFeedback`.

## Relation-inherited models (36)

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
| `LmsLiveQuizParticipant` | session → LmsLiveQuizSession; student → User |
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

The merged migration adds 19 school-scoped relationship constraints for the following links:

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

This is a substantial improvement, but it does **not** mean every tenant-bearing relationship in the schema is now school-constrained. In particular, inherited LMS/gradebook/chat rows, Live Quiz participants/answers/events/outbox, and Drive permissions linked to ClassActivity/LmsActivity/ActivitySubmission still need explicit same-school review.

## Scalar identifiers requiring application-path review

These fields are not declared as Prisma relations in the current schema and therefore do not appear in the relationship graph:

- `StudentDirectoryRequest.reviewedById`; `StudentSchoolRemoval.removedById` / `restoredById`
- `AuditEvent.entityId` (polymorphic entity reference)
- `ClassActivity.categoryId` and `LmsActivity.categoryId`
- `GoogleDriveFilePermission.fileId`, `permissionId`, and `entitlementKey`
- `LmsQuizResponse.questionId`
- Other opaque object/file keys such as `fileKey` and Live Quiz `questionKey` / `idempotencyKey` are identifiers, not tenant relationships by themselves.

Review the corresponding handlers and service code before designing policies. Do not invent foreign-key targets for opaque IDs or infer a tenant from a caller-supplied identifier.

## Required next foundation

1. Re-run the guarded catalog posture audit only when an authorized restricted Production runtime credential and database capacity are available.
2. Build a path inventory for Prisma queries, raw SQL, nested writes, background/cron work, and tenant/global-administrator entry points.
3. Define a fail-closed transaction API that sets `app.current_school_id` transaction-locally on the same PostgreSQL connection as the protected queries.
4. Adapt tenant data-access paths to receive the transaction client; handle global tenant administration, auth, health, and background work explicitly.
5. Add disposable-PostgreSQL tests for at least two synthetic schools: missing context, cross-school read/write, multi-parent mismatch, nested writes, raw SQL, rollback, and pooled-connection reuse.
6. Only then prepare additive, table-by-table RLS policies with matching `USING` and `WITH CHECK` expressions. Review owner bypass and `FORCE ROW LEVEL SECURITY` separately.

## Safety boundary

No Production database access, Neon branch/compute, migration, DDL/DML, role or grant change, RLS policy, environment change, merge, or deployment is included in this inventory.
