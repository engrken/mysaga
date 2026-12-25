import { sendPortalEmail } from "@/lib/mailer";
import { emailChallengeBindingHash, emailChallengeCodeHash, generateEmailVerificationCode, opaqueChallengeId } from "@/lib/email-verification";
import { withPublicEmailChallengeContextInTransaction, withPublicRegistrationContextTransaction } from "@/lib/tenant-context";

export async function issuePublicRegistrationEmailChallenge(binding: string[], email: string): Promise<string> {
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(normalizedEmail)) throw new Error("A valid registration email is required.");
  const bindingHash = emailChallengeBindingHash(binding);
  const code = generateEmailVerificationCode();
  const id = opaqueChallengeId();
  const codeHash = emailChallengeCodeHash(id, code);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await withPublicRegistrationContextTransaction(bindingHash, async tx =>
    withPublicEmailChallengeContextInTransaction(tx, { id, bindingHash }, challengeTx =>
      challengeTx.emailVerificationChallenge.create({ data: { id, bindingHash, codeHash, expiresAt } })
    )
  );
  try {
    await sendPortalEmail({ to: normalizedEmail, subject: "Your SAGA email verification code", text: `Enter this verification code in SAGA: ${code}\n\nThe code expires in 10 minutes. If you did not request it, you can ignore this email.` });
  } catch (error) {
    await withPublicRegistrationContextTransaction(bindingHash, async tx =>
      withPublicEmailChallengeContextInTransaction(tx, { id, bindingHash }, challengeTx =>
        challengeTx.emailVerificationChallenge.deleteMany({ where: { id, bindingHash } })
      )
    );
    throw error;
  }
  return id;
}
