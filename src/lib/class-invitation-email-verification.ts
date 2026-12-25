import { sendPortalEmail } from "@/lib/mailer";
import {
  emailChallengeBindingHash,
  emailChallengeCodeHash,
  generateEmailVerificationCode,
  opaqueChallengeId
} from "@/lib/email-verification";
import {
  withPublicClassInvitationUserContextTransaction,
  withPublicEmailChallengeContextInTransaction,
  type PublicClassInvitationScope
} from "@/lib/tenant-context";

/**
 * Issues an invitation-bound email OTP in the exact invitation/school/email/user
 * context. The challenge row itself is additionally restricted by opaque ID and
 * its keyed binding hash. Email delivery happens after the row is committed.
 */
export async function issueClassInvitationEmailChallenge(
  binding: string[],
  email: string,
  scope: PublicClassInvitationScope
): Promise<string> {
  const code = generateEmailVerificationCode();
  const id = opaqueChallengeId();
  const bindingHash = emailChallengeBindingHash(binding);
  const codeHash = emailChallengeCodeHash(id, code);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  await withPublicClassInvitationUserContextTransaction(scope, async tx =>
    withPublicEmailChallengeContextInTransaction(tx, { id, bindingHash }, challengeTx =>
      challengeTx.emailVerificationChallenge.create({
        data: { id, bindingHash, codeHash, expiresAt }
      })
    )
  );

  try {
    await sendPortalEmail({
      to: email,
      subject: "Your SAGA email verification code",
      text: `Enter this verification code in SAGA: ${code}\n\nThe code expires in 10 minutes. If you did not request it, you can ignore this email.`
    });
  } catch (error) {
    await withPublicClassInvitationUserContextTransaction(scope, async tx =>
      withPublicEmailChallengeContextInTransaction(tx, { id, bindingHash }, challengeTx =>
        challengeTx.emailVerificationChallenge.deleteMany({ where: { id, bindingHash } })
      )
    );
    throw error;
  }
  return id;
}
