export const TENANT_CONTEXT_SETTING_NAMES = Object.freeze({
  school: "app.current_school_id",
  organization: "app.current_organization_id",
  liveQuizOutboxWorker: "app.current_live_quiz_outbox_worker",
  tenantBillingReminderWorker: "app.current_tenant_billing_reminder_worker",
  tenantManagerIdentity: "app.current_tenant_manager_identity",
  publicLoginSchool: "app.current_public_login_school_id",
  publicTenantInvitationHash: "app.current_public_tenant_invitation_hash",
  publicPasswordResetTokenHash: "app.current_public_password_reset_token_hash",
  publicPasswordResetUserId: "app.current_public_password_reset_user_id",
  publicPasswordResetSchoolId: "app.current_public_password_reset_school_id",
  publicPasswordRecoverySchoolId: "app.current_public_password_recovery_school_id",
  publicPasswordRecoveryEmail: "app.current_public_password_recovery_email",
  publicPasswordRecoveryUserId: "app.current_public_password_recovery_user_id",
  publicClassInvitationHash: "app.current_public_class_invitation_hash",
  publicClassInvitationSchoolId: "app.current_public_class_invitation_school_id",
  publicClassInvitationEmail: "app.current_public_class_invitation_email",
  publicClassInvitationStudentNumber: "app.current_public_class_invitation_student_number",
  publicClassInvitationUserId: "app.current_public_class_invitation_user_id",
  publicEmailChallengeId: "app.current_public_email_challenge_id",
  publicEmailChallengeBindingHash: "app.current_public_email_challenge_binding_hash",
  publicQuickCheckSchoolId: "app.current_public_quick_check_school_id",
  publicQuickCheckStudentNumber: "app.current_public_quick_check_student_number",
  publicQuickCheckEmail: "app.current_public_quick_check_email",
  publicStudentDirectoryRequestSchoolId: "app.current_public_student_directory_request_school_id",
  publicStudentDirectoryRequestStudentNumber: "app.current_public_student_directory_request_student_number",
  publicStudentDirectoryRequestEmail: "app.current_public_student_directory_request_email",
  publicAccountRegistrationSchoolId: "app.current_public_account_registration_school_id",
  publicAccountRegistrationRole: "app.current_public_account_registration_role",
  publicAccountRegistrationEmail: "app.current_public_account_registration_email",
  publicAccountRegistrationStudentNumber: "app.current_public_account_registration_student_number",
  publicAccountRegistrationFacultyId: "app.current_public_account_registration_faculty_id",
  publicAccountRegistrationSchoolName: "app.current_public_account_registration_school_name",
  publicAccountRegistrationSchoolSlug: "app.current_public_account_registration_school_slug",
  publicAccountRegistrationUserId: "app.current_public_account_registration_user_id"
} as const);

export type TenantContextSettingName =
  typeof TENANT_CONTEXT_SETTING_NAMES[keyof typeof TENANT_CONTEXT_SETTING_NAMES];

export type TenantContextTransaction = {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
};

export type TenantContextTransactionRunner<Tx extends TenantContextTransaction> =
  <TResult>(work: (transaction: Tx) => Promise<TResult>) => Promise<TResult>;

/**
 * Installs tenant context only for the lifetime of the current interactive
 * transaction. Every protected query must use the transaction client passed
 * to the callback; using the root Prisma client escapes this context.
 *
 * This is plumbing for future RLS policies, not an application query filter
 * and not an isolation boundary until policies are installed.
 */
export async function withTransactionLocalTenantContext<
  Tx extends TenantContextTransaction,
  TResult
>(
  runTransaction: TenantContextTransactionRunner<Tx>,
  tenantId: string,
  settingName: TenantContextSettingName,
  operation: (transaction: Tx) => Promise<TResult>
): Promise<TResult> {
  const normalizedTenantId = typeof tenantId === "string" ? tenantId.trim() : "";

  if (!normalizedTenantId) {
    throw new Error("A non-empty tenant identifier is required.");
  }

  if (normalizedTenantId.length > 255) {
    throw new Error("Tenant identifier exceeds the supported length.");
  }

  if (!Object.values(TENANT_CONTEXT_SETTING_NAMES).includes(settingName)) {
    throw new Error("Unsupported transaction-local tenant context setting.");
  }

  return runTransaction(async transaction => {
    // Both arguments are bound values; no caller-controlled SQL is interpolated.
    const configuredRows = await transaction.$queryRawUnsafe<Array<{ tenant_id: string }>>(
      "SELECT set_config($1, $2, true) AS tenant_id",
      settingName,
      normalizedTenantId
    );

    if (configuredRows[0]?.tenant_id !== normalizedTenantId) {
      throw new Error("PostgreSQL did not confirm the transaction-local tenant context.");
    }

    const verificationRows = await transaction.$queryRawUnsafe<Array<{ tenant_id: string | null }>>(
      "SELECT current_setting($1, true) AS tenant_id",
      settingName
    );

    if (verificationRows[0]?.tenant_id !== normalizedTenantId) {
      throw new Error("PostgreSQL did not retain tenant context in the active transaction.");
    }

    return operation(transaction);
  });
}
