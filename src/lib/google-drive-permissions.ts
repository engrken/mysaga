import { withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { googleDriveAccessToken, googleDriveRequest } from "@/lib/google-drive";
import {
  claimGoogleDrivePermissionLease,
  releaseGoogleDrivePermissionLease,
  retainGoogleDrivePermissionLeaseForRecovery,
  updateGoogleDrivePermissionLease
} from "@/lib/google-drive-permission-lease";

type PermissionPurpose = "CLASS_MATERIAL" | "STUDENT_SUBMISSION";

type DirectPermissionResult = {
  permissionId: string;
  managedBySaga: boolean;
};

type GrantRecordInput = {
  schoolId: string;
  fileId: string;
  ownerUserId: string;
  ownerGoogleSubject: string;
  recipientUserId: string;
  recipientGoogleSubject: string;
  recipientGoogleEmail: string;
  subjectId: string;
  activityId?: string | null;
  lmsActivityId?: string | null;
  submissionId?: string | null;
  purpose: PermissionPurpose;
};

function normalizedEmail(value: string) {
  return value.trim().toLowerCase();
}

function buildEntitlementKey(input: GrantRecordInput) {
  if (input.purpose === "STUDENT_SUBMISSION") {
    return input.submissionId
      ? `submission:${input.submissionId}`
      : `activity:${input.activityId ?? "unknown"}:recipient:${input.recipientUserId}`;
  }
  if (input.activityId) return `class-activity:${input.activityId}`;
  if (input.lmsActivityId) return `lms-activity:${input.lmsActivityId}`;
  return `subject:${input.subjectId}`;
}

async function ensureDirectReaderPermission(
  accessToken: string,
  fileId: string,
  email: string
): Promise<DirectPermissionResult> {
  const targetEmail = normalizedEmail(email);
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({
      pageSize: "100",
      supportsAllDrives: "true",
      fields: "nextPageToken,permissions(id,type,role,emailAddress)"
    });
    if (pageToken) query.set("pageToken", pageToken);
    const page = await googleDriveRequest<{
      permissions?: Array<{ id: string; type?: string; role?: string; emailAddress?: string }>;
      nextPageToken?: string;
    }>(
      accessToken,
      "files/" + encodeURIComponent(fileId) + "/permissions?" + query.toString()
    );
    const existing = page.permissions?.find(permission =>
      permission.type === "user" &&
      normalizedEmail(permission.emailAddress || "") === targetEmail
    );
    if (existing?.id) {
      // Never rewrite or downgrade a permission created outside SAGA.
      // Existing writer/owner access is visible to the owner but is not altered here.
      return { permissionId: existing.id, managedBySaga: false };
    }
    pageToken = page.nextPageToken;
  } while (pageToken);

  const query = new URLSearchParams({
    supportsAllDrives: "true",
    sendNotificationEmail: "false",
    fields: "id,type,role,emailAddress"
  });
  const created = await googleDriveRequest<{
    id?: string;
    type?: string;
    role?: string;
    emailAddress?: string;
  }>(
    accessToken,
    "files/" + encodeURIComponent(fileId) + "/permissions?" + query.toString(),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "user",
        role: "reader",
        emailAddress: targetEmail
      })
    }
  );
  if (!created?.id) throw new Error("Google Drive did not return a permission ID.");
  return { permissionId: created.id, managedBySaga: true };
}

function permissionOwnerPrincipal(input: GrantRecordInput) {
  return {
    id: input.ownerUserId,
    schoolId: input.schoolId,
    role: input.purpose === "CLASS_MATERIAL" ? "TEACHER" as const : "STUDENT" as const
  };
}

async function verifyPermissionOwnerScope(
  tx: import("@/generated/prisma/client").Prisma.TransactionClient,
  input: GrantRecordInput
) {
  if (input.purpose === "CLASS_MATERIAL") {
    const [subject, connection] = await Promise.all([
      tx.subject.findFirst({
        where: { id: input.subjectId, schoolId: input.schoolId, teacherId: input.ownerUserId },
        select: { id: true }
      }),
      tx.googleDriveConnection.findUnique({
        where: { schoolId_teacherId: { schoolId: input.schoolId, teacherId: input.ownerUserId } },
        select: { googleSubject: true }
      })
    ]);
    if (!subject || !connection || connection.googleSubject !== input.ownerGoogleSubject) {
      throw new Error("The class owner Google Drive connection changed. Reconnect Drive and retry.");
    }
    const recipientEnrollment = await tx.enrollment.findFirst({
      where: {
        subjectId: input.subjectId,
        studentUserId: input.recipientUserId,
        subject: { schoolId: input.schoolId, teacherId: input.ownerUserId },
        student: {
          is: {
            id: input.recipientUserId,
            schoolId: input.schoolId,
            role: "STUDENT",
            emailVerifiedAt: { not: null },
            disabledAt: null,
            googleIdentity: {
              is: {
                schoolId: input.schoolId,
                googleSubject: input.recipientGoogleSubject
              }
            }
          }
        }
      },
      select: { id: true }
    });
    if (!recipientEnrollment) {
      throw new Error("The Drive recipient is no longer an active same-school student with the linked Google identity.");
    }
    if (input.activityId) {
      const attachment = await tx.classActivityAttachment.findFirst({
        where: {
          activityId: input.activityId,
          driveFileId: input.fileId,
          storageProvider: "GOOGLE_DRIVE",
          activity: {
            subjectId: input.subjectId,
            subject: { schoolId: input.schoolId, teacherId: input.ownerUserId }
          }
        },
        select: { id: true }
      });
      if (!attachment) throw new Error("The Drive file is no longer attached to this class activity.");
    }
    if (input.lmsActivityId) {
      const attachment = await tx.lmsLessonAttachment.findFirst({
        where: {
          driveFileId: input.fileId,
          storageProvider: "GOOGLE_DRIVE",
          lesson: {
            activityId: input.lmsActivityId,
            activity: {
              type: "LESSON",
              isPublished: true,
              module: {
                classId: input.subjectId,
                isPublished: true,
                subject: { schoolId: input.schoolId, teacherId: input.ownerUserId }
              }
            }
          }
        },
        select: { id: true }
      });
      if (!attachment) throw new Error("The Drive file is no longer attached to this published LMS lesson.");
    }
    return;
  }

  const connection = await tx.googleDriveStudentConnection.findUnique({
    where: { schoolId_studentId: { schoolId: input.schoolId, studentId: input.ownerUserId } },
    select: { googleSubject: true }
  });
  if (!connection || connection.googleSubject !== input.ownerGoogleSubject) {
    throw new Error("The student Google Drive connection changed. Reconnect Drive and retry.");
  }
  if (input.submissionId) {
    const submission = await tx.activitySubmission.findFirst({
      where: {
        id: input.submissionId,
        ...(input.activityId ? { activityId: input.activityId } : {}),
        activity: { subjectId: input.subjectId, subject: { schoolId: input.schoolId } },
        enrollment: { subjectId: input.subjectId, studentUserId: input.ownerUserId }
      },
      select: { id: true }
    });
    if (!submission) throw new Error("The student submission no longer belongs to this class account.");
    const fileAttachment = await tx.activitySubmissionFile.findFirst({
      where: {
        submissionId: input.submissionId,
        driveFileId: input.fileId,
        storageProvider: "GOOGLE_DRIVE"
      },
      select: { id: true }
    });
    if (!fileAttachment) throw new Error("The Drive file is no longer attached to this exact submission.");
    const [recipient, recipientConnection] = await Promise.all([
      tx.user.findFirst({
        where: {
          id: input.recipientUserId,
          schoolId: input.schoolId,
          role: "TEACHER",
          emailVerifiedAt: { not: null },
          disabledAt: null
        },
        select: {
          googleIdentity: { select: { schoolId: true, googleSubject: true, emailVerifiedAt: true } }
        }
      }),
      tx.googleDriveConnection.findUnique({
        where: {
          schoolId_teacherId: {
            schoolId: input.schoolId,
            teacherId: input.recipientUserId
          }
        },
        select: { googleSubject: true }
      })
    ]);
    const teacherIdentityMatches =
      recipient?.googleIdentity?.schoolId === input.schoolId &&
      recipient.googleIdentity.googleSubject === input.recipientGoogleSubject &&
      Boolean(recipient.googleIdentity.emailVerifiedAt);
    const teacherConnectionMatches = recipientConnection?.googleSubject === input.recipientGoogleSubject;
    if (!teacherIdentityMatches && !teacherConnectionMatches) {
      throw new Error("The submission recipient is no longer a verified Google account owned by this class teacher.");
    }
  } else {
    const enrollment = await tx.enrollment.findFirst({
      where: { subjectId: input.subjectId, studentUserId: input.ownerUserId, subject: { schoolId: input.schoolId } },
      select: { id: true }
    });
    if (!enrollment) throw new Error("The student is no longer enrolled in this class.");
  }
}

export type GoogleDrivePermissionGrantInput = GrantRecordInput;

export async function verifyGoogleDrivePermissionGrantOwnerScope(
  tx: import("@/generated/prisma/client").Prisma.TransactionClient,
  input: GoogleDrivePermissionGrantInput
) {
  await verifyPermissionOwnerScope(tx, input);
}

async function withPermissionOwnerTransaction<TResult>(
  input: GrantRecordInput,
  operation: (tx: import("@/generated/prisma/client").Prisma.TransactionClient) => Promise<TResult>
) {
  return withSchoolPrincipalContextTransaction(permissionOwnerPrincipal(input), operation);
}

async function recordDrivePermission(input: GrantRecordInput, accessToken: string) {
  const entitlementKey = buildEntitlementKey(input);
  const unique = {
    schoolId_fileId_googleSubject_entitlementKey: {
      schoolId: input.schoolId,
      fileId: input.fileId,
      googleSubject: input.recipientGoogleSubject,
      entitlementKey
    }
  };
  const leaseInput = {
    schoolId: input.schoolId,
    fileId: input.fileId,
    googleSubject: input.recipientGoogleSubject,
    action: "GRANT" as const,
    ownerUserId: input.ownerUserId,
    recipientUserId: input.recipientUserId,
    recipientGoogleEmail: normalizedEmail(input.recipientGoogleEmail),
    ownerGoogleSubject: input.ownerGoogleSubject,
    subjectId: input.subjectId,
    activityId: input.activityId ?? null,
    lmsActivityId: input.lmsActivityId ?? null,
    submissionId: input.submissionId ?? null,
    purpose: input.purpose,
    entitlementKey
  };

  // Claim the same durable file/recipient slot used by revocation before
  // inspecting or creating the provider permission.
  const claim = await withPermissionOwnerTransaction(input, async tx => {
    await verifyPermissionOwnerScope(tx, input);
    const operationToken = await claimGoogleDrivePermissionLease(tx, leaseInput);
    const previouslyManagedPermissions = await tx.googleDriveFilePermission.findMany({
      where: {
        schoolId: input.schoolId,
        fileId: input.fileId,
        googleSubject: input.recipientGoogleSubject,
        managedBySaga: true,
        ownerGoogleSubject: input.ownerGoogleSubject,
        permissionId: { not: null }
      },
      select: { permissionId: true }
    });
    return { operationToken, previouslyManagedPermissions };
  });

  let permission: DirectPermissionResult | null = null;
  try {
    permission = await ensureDirectReaderPermission(
      accessToken,
      input.fileId,
      input.recipientGoogleEmail
    );
    // One Google Drive permission can authorize several independent SAGA entitlements.
    // Carry ownership only when the provider permission is newly created by SAGA
    // or matches an exact permission ID already proven to be SAGA-managed.
    const managedBySaga = permission.managedBySaga ||
      claim.previouslyManagedPermissions.some(record => record.permissionId === permission!.permissionId);

    // Revalidate the exact owner and attachment/submission before persisting.
    // The lease and entitlement write commit together; a grant cannot overlap a revoke.
    return await withPermissionOwnerTransaction(input, async tx => {
      await verifyPermissionOwnerScope(tx, input);
      const record = await tx.googleDriveFilePermission.upsert({
        where: unique,
        create: {
          schoolId: input.schoolId,
          fileId: input.fileId,
          permissionId: permission!.permissionId,
          googleSubject: input.recipientGoogleSubject,
          googleEmail: normalizedEmail(input.recipientGoogleEmail),
          entitlementKey,
          ownerUserId: input.ownerUserId,
          ownerGoogleSubject: input.ownerGoogleSubject,
          recipientUserId: input.recipientUserId,
          subjectId: input.subjectId,
          activityId: input.activityId ?? null,
          lmsActivityId: input.lmsActivityId ?? null,
          submissionId: input.submissionId ?? null,
          purpose: input.purpose,
          status: "ACTIVE",
          managedBySaga,
          grantedAt: new Date(),
          revokedAt: null,
          lastVerifiedAt: new Date(),
          lastError: null
        },
        update: {
          permissionId: permission!.permissionId,
          googleEmail: normalizedEmail(input.recipientGoogleEmail),
          ownerUserId: input.ownerUserId,
          ownerGoogleSubject: input.ownerGoogleSubject,
          recipientUserId: input.recipientUserId,
          subjectId: input.subjectId,
          activityId: input.activityId ?? null,
          lmsActivityId: input.lmsActivityId ?? null,
          submissionId: input.submissionId ?? null,
          purpose: input.purpose,
          status: "ACTIVE",
          managedBySaga,
          grantedAt: new Date(),
          revokedAt: null,
          lastVerifiedAt: new Date(),
          lastError: null
        }
      });
      await updateGoogleDrivePermissionLease(tx, leaseInput, claim.operationToken, {
        permissionRecordId: record.id,
        permissionId: permission!.permissionId,
        managedBySaga,
        status: "ACTIVE",
        lastError: null
      });
      await releaseGoogleDrivePermissionLease(tx, leaseInput, claim.operationToken);
      return record;
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Google Drive permission could not be provisioned.";
    // The provider outcome may be ambiguous (including a timeout after Google
    // accepted a create). Retain the claim for explicit recovery rather than
    // allowing a concurrent revocation or grant to race an unrecorded permission.
    try {
      await withPermissionOwnerTransaction(input, async tx => {
        await verifyPermissionOwnerScope(tx, input);
        const managedBySaga = Boolean(permission && (
          permission.managedBySaga ||
          claim.previouslyManagedPermissions.some(record => record.permissionId === permission!.permissionId)
        ));
        const failedRecord = await tx.googleDriveFilePermission.upsert({
          where: unique,
          create: {
            schoolId: input.schoolId,
            fileId: input.fileId,
            permissionId: permission?.permissionId ?? null,
            googleSubject: input.recipientGoogleSubject,
            googleEmail: normalizedEmail(input.recipientGoogleEmail),
            entitlementKey,
            ownerUserId: input.ownerUserId,
            ownerGoogleSubject: input.ownerGoogleSubject,
            recipientUserId: input.recipientUserId,
            subjectId: input.subjectId,
            activityId: input.activityId ?? null,
            lmsActivityId: input.lmsActivityId ?? null,
            submissionId: input.submissionId ?? null,
            purpose: input.purpose,
            status: "FAILED",
            managedBySaga,
            lastError: message.slice(0, 1000)
          },
          update: {
            status: "FAILED",
            ...(permission ? { permissionId: permission.permissionId, managedBySaga } : {}),
            lastVerifiedAt: new Date(),
            lastError: message.slice(0, 1000)
          }
        });
        await updateGoogleDrivePermissionLease(tx, leaseInput, claim.operationToken, {
          status: "RECOVERY_REQUIRED",
          permissionRecordId: failedRecord.id,
          ...(permission ? { permissionId: permission.permissionId, managedBySaga } : {}),
          lastError: message
        });
      });
    } catch {
      // A stale/invalid owner cannot be used to write failure telemetry. The
      // original durable claim remains present and continues to block changes.
    }
    throw cause;
  }
}

export async function grantGoogleDriveFileReaderAccess(input: GrantRecordInput & {
  accessToken: string;
}) {
  const { accessToken, ...record } = input;
  return recordDrivePermission(record, accessToken);
}

export async function grantClassMaterialDriveAccess(input: {
  accessToken: string;
  files: Array<{
    fileId: string;
    activityId?: string | null;
    lmsActivityId?: string | null;
  }>;
  schoolId: string;
  subjectId: string;
  teacherId: string;
  ownerGoogleSubject: string;
}) {
  const files = input.files.filter(file => file.fileId);
  if (!files.length) return { granted: 0, pending: 0, failed: 0 };

  // Resolve the active class roster and confirm the Drive owner in one
  // teacher-principal transaction. Provider permission calls happen later.
  const enrollments = await withSchoolPrincipalContextTransaction({
    id: input.teacherId,
    schoolId: input.schoolId,
    role: "TEACHER"
  }, async tx => {
    const [subject, connection] = await Promise.all([
      tx.subject.findFirst({
        where: { id: input.subjectId, schoolId: input.schoolId, teacherId: input.teacherId },
        select: { id: true }
      }),
      tx.googleDriveConnection.findUnique({
        where: { schoolId_teacherId: { schoolId: input.schoolId, teacherId: input.teacherId } },
        select: { googleSubject: true }
      })
    ]);
    if (!subject || !connection || connection.googleSubject !== input.ownerGoogleSubject) {
      throw new Error("The class owner Google Drive connection or class ownership could not be verified.");
    }
    return tx.enrollment.findMany({
      where: {
        subjectId: input.subjectId,
        studentUserId: { not: null },
        subject: {
          schoolId: input.schoolId,
          teacherId: input.teacherId,
          teacher: { is: { schoolId: input.schoolId, role: "TEACHER", disabledAt: null } }
        },
        student: {
          is: {
            schoolId: input.schoolId,
            role: "STUDENT",
            emailVerifiedAt: { not: null },
            disabledAt: null
          }
        }
      },
      select: {
        student: {
          select: {
            id: true,
            googleIdentity: { select: { schoolId: true, googleSubject: true, googleEmail: true, emailVerifiedAt: true } }
          }
        }
      }
    });
  });

  const identities = new Map<string, {
    userId: string;
    googleSubject: string;
    googleEmail: string;
  }>();
  const pendingStudentIds = new Set<string>();
  for (const row of enrollments) {
    const student = row.student;
    if (!student) continue;
    const identity = student.googleIdentity;
    if (
      !identity ||
      identity.schoolId !== input.schoolId ||
      !identity.emailVerifiedAt ||
      !identity.googleSubject ||
      !identity.googleEmail
    ) {
      pendingStudentIds.add(student.id);
      continue;
    }
    const existing = identities.get(identity.googleSubject);
    if (existing && existing.userId !== student.id) {
      throw new Error("A Google account is linked to more than one student account in this school. Ask the school administrator to review the duplicate identity.");
    }
    identities.set(identity.googleSubject, {
      userId: student.id,
      googleSubject: identity.googleSubject,
      googleEmail: identity.googleEmail
    });
  }

  let granted = 0;
  let failed = 0;
  for (const file of files) {
    for (const identity of identities.values()) {
      try {
        await recordDrivePermission({
          schoolId: input.schoolId,
          fileId: file.fileId,
          ownerUserId: input.teacherId,
          ownerGoogleSubject: input.ownerGoogleSubject,
          recipientUserId: identity.userId,
          recipientGoogleSubject: identity.googleSubject,
          recipientGoogleEmail: identity.googleEmail,
          subjectId: input.subjectId,
          activityId: file.activityId ?? null,
          lmsActivityId: file.lmsActivityId ?? null,
          purpose: "CLASS_MATERIAL"
        }, input.accessToken);
        granted += 1;
      } catch {
        failed += 1;
      }
    }
  }
  return { granted, pending: pendingStudentIds.size * files.length, failed };
}

export async function syncStudentClassMaterialDrivePermissions(input: {
  studentId: string;
  schoolId: string;
  googleSubject: string;
  googleEmail: string;
}) {
  let granted = 0;
  let pending = 0;
  let failed = 0;
  const now = new Date();

  // The signed Google identity must still belong to this exact active student.
  // Resolve the student and all eligible classes/materials in one principal transaction.
  const subjects = await withSchoolPrincipalContextTransaction({
    id: input.studentId,
    schoolId: input.schoolId,
    role: "STUDENT"
  }, async tx => {
    const identity = await tx.googleIdentity.findUnique({
      where: { userId: input.studentId },
      select: { schoolId: true, googleSubject: true, googleEmail: true, emailVerifiedAt: true }
    });
    if (
      !identity ||
      identity.schoolId !== input.schoolId ||
      identity.googleSubject !== input.googleSubject ||
      normalizedEmail(identity.googleEmail) !== normalizedEmail(input.googleEmail) ||
      !identity.emailVerifiedAt
    ) return [];

    return tx.subject.findMany({
      where: {
        schoolId: input.schoolId,
        enrollments: {
          some: {
            studentUserId: input.studentId,
            student: {
              is: {
                id: input.studentId,
                schoolId: input.schoolId,
                role: "STUDENT",
                emailVerifiedAt: { not: null },
                disabledAt: null
              }
            }
          }
        },
        teacher: {
          is: { schoolId: input.schoolId, role: "TEACHER", disabledAt: null }
        }
      },
      select: {
        id: true,
        teacherId: true,
        teacher: {
          select: {
            googleDriveConnections: {
              where: { schoolId: input.schoolId },
              select: {
                id: true,
                schoolId: true,
                teacherId: true,
                googleSubject: true,
                encryptedAccessToken: true,
                encryptedRefreshToken: true,
                accessTokenExpiresAt: true
              },
              take: 1
            }
          }
        },
        activities: {
          where: {
            status: "OPEN",
            AND: [
              { OR: [{ publishAt: null }, { publishAt: { lte: now } }] },
              { OR: [{ availableAt: null }, { availableAt: { lte: now } }] }
            ]
          },
          select: {
            id: true,
            attachments: {
              where: { storageProvider: "GOOGLE_DRIVE", driveFileId: { not: null } },
              select: { driveFileId: true }
            }
          }
        },
        lmsModules: {
          where: { isPublished: true },
          select: {
            activities: {
              where: {
                isPublished: true,
                OR: [{ availableAt: null }, { availableAt: { lte: now } }]
              },
              select: {
                id: true,
                lesson: {
                  select: {
                    attachments: {
                      where: { storageProvider: "GOOGLE_DRIVE", driveFileId: { not: null } },
                      select: { driveFileId: true }
                    }
                  }
                }
              }
            }
          }
        }
      }
    });
  });
  for (const subject of subjects) {
    const classFiles = subject.activities.flatMap(activity =>
      activity.attachments.map(file => ({
        fileId: file.driveFileId,
        activityId: activity.id,
        lmsActivityId: null as string | null
      }))
    );
    const lmsFiles = subject.lmsModules.flatMap(module =>
      module.activities.flatMap(activity =>
        (activity.lesson?.attachments ?? []).map(file => ({
          fileId: file.driveFileId,
          activityId: null as string | null,
          lmsActivityId: activity.id
        }))
      )
    );
    const files = [...classFiles, ...lmsFiles].flatMap(file => {
      if (!file.fileId) return [];
      return [{ ...file, fileId: file.fileId }];
    });
    if (!files.length) continue;

    const connection = subject.teacher.googleDriveConnections[0];
    if (!connection) {
      pending += files.length;
      continue;
    }

    let accessToken: string;
    try {
      accessToken = await googleDriveAccessToken(connection);
    } catch {
      failed += files.length;
      continue;
    }

    for (const file of files) {
      try {
        await recordDrivePermission({
          schoolId: input.schoolId,
          fileId: file.fileId,
          ownerUserId: subject.teacherId,
          ownerGoogleSubject: connection.googleSubject,
          recipientUserId: input.studentId,
          recipientGoogleSubject: input.googleSubject,
          recipientGoogleEmail: input.googleEmail,
          subjectId: subject.id,
          activityId: file.activityId,
          lmsActivityId: file.lmsActivityId,
          purpose: "CLASS_MATERIAL"
        }, accessToken);
        granted += 1;
      } catch {
        failed += 1;
      }
    }
  }
  return { granted, pending, failed };
}

export async function grantStudentSubmissionFilesToTeacher(input: {
  accessToken: string;
  studentId: string;
  schoolId: string;
  subjectId: string;
  activityId: string;
  submissionId: string;
  fileIds: string[];
  ownerGoogleSubject: string;
}) {
  const prepared = await withSchoolPrincipalContextTransaction({
    id: input.studentId,
    schoolId: input.schoolId,
    role: "STUDENT"
  }, async tx => {
    const [studentConnection, submission] = await Promise.all([
      tx.googleDriveStudentConnection.findUnique({
        where: { schoolId_studentId: { schoolId: input.schoolId, studentId: input.studentId } },
        select: { googleSubject: true }
      }),
      tx.activitySubmission.findFirst({
        where: {
          id: input.submissionId,
          activityId: input.activityId,
          activity: {
            subjectId: input.subjectId,
            subject: { schoolId: input.schoolId }
          },
          enrollment: {
            subjectId: input.subjectId,
            studentUserId: input.studentId
          }
        },
        select: { id: true }
      })
    ]);
    if (!studentConnection || studentConnection.googleSubject !== input.ownerGoogleSubject || !submission) {
      throw new Error("The student Drive owner or submitted assignment could not be verified.");
    }
    const subject = await tx.subject.findFirst({
      where: {
        id: input.subjectId,
        schoolId: input.schoolId,
        enrollments: { some: { subjectId: input.subjectId, studentUserId: input.studentId } }
      },
      select: {
        teacherId: true,
        teacher: {
          select: {
            googleIdentity: { select: { googleSubject: true, googleEmail: true } },
            googleDriveConnections: {
              where: { schoolId: input.schoolId },
              select: { googleSubject: true, googleEmail: true },
              take: 1
            }
          }
        }
      }
    });
    if (!subject) throw new Error("The assignment class could not be verified.");
    return subject;
  });
  const accounts = new Map<string, { googleSubject: string; googleEmail: string }>();
  const add = (identity: { googleSubject: string; googleEmail: string } | null | undefined) => {
    if (identity?.googleSubject && identity.googleEmail) {
      accounts.set(identity.googleSubject, {
        googleSubject: identity.googleSubject,
        googleEmail: identity.googleEmail
      });
    }
  };
  add(prepared.teacher.googleIdentity);
  add(prepared.teacher.googleDriveConnections[0]);
  if (!accounts.size) {
    throw new Error("Your teacher has not linked a Google account for private submission access yet. Keep your submission open and ask your teacher to sign in with Google or connect Drive.");
  }

  for (const fileId of [...new Set(input.fileIds)]) {
    for (const account of accounts.values()) {
      await recordDrivePermission({
        schoolId: input.schoolId,
        fileId,
        ownerUserId: input.studentId,
        ownerGoogleSubject: input.ownerGoogleSubject,
        recipientUserId: prepared.teacherId,
        recipientGoogleSubject: account.googleSubject,
        recipientGoogleEmail: account.googleEmail,
        subjectId: input.subjectId,
        activityId: input.activityId,
        submissionId: input.submissionId,
        purpose: "STUDENT_SUBMISSION"
      }, input.accessToken);
    }
  }
}
