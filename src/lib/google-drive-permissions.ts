import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { googleDriveAccessToken, googleDriveRequest } from "@/lib/google-drive";

type PermissionPurpose = "CLASS_MATERIAL" | "STUDENT_SUBMISSION";

export type DirectPermissionResult = {
  permissionId: string;
  managedBySaga: boolean;
};

export type GrantRecordInput = {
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

export async function findPreviouslyManagedDrivePermissionIds(
  transaction: Prisma.TransactionClient,
  input: GrantRecordInput
): Promise<string[]> {
  const rows = await transaction.googleDriveFilePermission.findMany({
    where: {
      schoolId: input.schoolId,
      fileId: input.fileId,
      googleSubject: input.recipientGoogleSubject,
      ownerGoogleSubject: input.ownerGoogleSubject,
      managedBySaga: true,
      permissionId: { not: null }
    },
    select: { permissionId: true }
  });
  return rows.flatMap(row => row.permissionId ? [row.permissionId] : []);
}

export function ensureGoogleDriveDirectReaderPermission(
  accessToken: string,
  fileId: string,
  email: string
): Promise<DirectPermissionResult> {
  return ensureDirectReaderPermission(accessToken, fileId, email);
}

export async function recordGoogleDrivePermissionGrant(
  transaction: Prisma.TransactionClient,
  input: GrantRecordInput,
  permission: DirectPermissionResult,
  previouslyManagedPermissionIds: string[]
) {
  const entitlementKey = buildEntitlementKey(input);
  const unique = {
    schoolId_fileId_googleSubject_entitlementKey: {
      schoolId: input.schoolId,
      fileId: input.fileId,
      googleSubject: input.recipientGoogleSubject,
      entitlementKey
    }
  };
  const managedBySaga = permission.managedBySaga ||
    previouslyManagedPermissionIds.includes(permission.permissionId);
  return transaction.googleDriveFilePermission.upsert({
    where: unique,
    create: {
      schoolId: input.schoolId,
      fileId: input.fileId,
      permissionId: permission.permissionId,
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
      permissionId: permission.permissionId,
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
}

export async function recordGoogleDrivePermissionFailure(
  transaction: Prisma.TransactionClient,
  input: GrantRecordInput,
  message: string
) {
  const entitlementKey = buildEntitlementKey(input);
  const unique = {
    schoolId_fileId_googleSubject_entitlementKey: {
      schoolId: input.schoolId,
      fileId: input.fileId,
      googleSubject: input.recipientGoogleSubject,
      entitlementKey
    }
  };
  const safeMessage = message.slice(0, 1000);
  return transaction.googleDriveFilePermission.upsert({
    where: unique,
    create: {
      schoolId: input.schoolId,
      fileId: input.fileId,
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
      managedBySaga: false,
      lastError: safeMessage
    },
    update: {
      status: "FAILED",
      lastError: safeMessage,
      lastVerifiedAt: new Date()
    }
  });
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
  const previouslyManagedPermissions = await prisma.googleDriveFilePermission.findMany({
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

  try {
    const permission = await ensureDirectReaderPermission(
      accessToken,
      input.fileId,
      input.recipientGoogleEmail
    );
    // One Google Drive permission can authorize several independent SAGA entitlements.
    // Carry ownership to a new entitlement row only when the provider permission ID
    // matches a permission previously created by SAGA for this file and recipient.
    const managedBySaga = permission.managedBySaga ||
      previouslyManagedPermissions.some(record => record.permissionId === permission.permissionId);
    return await prisma.googleDriveFilePermission.upsert({
      where: unique,
      create: {
        schoolId: input.schoolId,
        fileId: input.fileId,
        permissionId: permission.permissionId,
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
        permissionId: permission.permissionId,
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
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Google Drive permission could not be provisioned.";
    await prisma.googleDriveFilePermission.upsert({
      where: unique,
      create: {
        schoolId: input.schoolId,
        fileId: input.fileId,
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
        managedBySaga: false,
        lastError: message.slice(0, 1000)
      },
      update: {
        status: "FAILED",
        lastError: message.slice(0, 1000),
        lastVerifiedAt: new Date()
      }
    });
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

  // Resolve the active class roster once for the whole published activity.
  // A single lesson/activity may contain many Drive attachments; do not repeat
  // the same roster query once per file (Neon query/compute budget).
  const enrollments = await prisma.enrollment.findMany({
    where: {
      subjectId: input.subjectId,
      studentUserId: { not: null },
      subject: {
        schoolId: input.schoolId,
        teacherId: input.teacherId,
        teacher: { is: { schoolId: input.schoolId, role: "TEACHER", disabledAt: null } }
      },
      student: { is: { schoolId: input.schoolId, role: "STUDENT", disabledAt: null } }
    },
    select: {
      student: {
        select: {
          id: true,
          googleIdentity: { select: { googleSubject: true, googleEmail: true } }
        }
      }
    }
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
    if (!identity) {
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
  // Fetch the student's active, same-school classes and published materials in one
  // relational query. Avoid one subject lookup per class during Google sign-in.
  let granted = 0;
  let pending = 0;
  let failed = 0;
  const now = new Date();
  const subjects = await prisma.subject.findMany({
    where: {
      schoolId: input.schoolId,
      enrollments: {
        some: {
          studentUserId: input.studentId,
          student: {
            is: { schoolId: input.schoolId, role: "STUDENT", disabledAt: null }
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
  const subject = await prisma.subject.findFirst({
    where: { id: input.subjectId, schoolId: input.schoolId },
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
  const accounts = new Map<string, { googleSubject: string; googleEmail: string }>();
  const add = (identity: { googleSubject: string; googleEmail: string } | null | undefined) => {
    if (identity?.googleSubject && identity.googleEmail) {
      accounts.set(identity.googleSubject, {
        googleSubject: identity.googleSubject,
        googleEmail: identity.googleEmail
      });
    }
  };
  add(subject.teacher.googleIdentity);
  add(subject.teacher.googleDriveConnections[0]);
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
        recipientUserId: subject.teacherId,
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
