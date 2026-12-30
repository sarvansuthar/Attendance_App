/**
 * Check the permitted institute domain. This is not a complete email address
 * validator or proof of mailbox ownership; registration must also validate the
 * address and verify the numeric OTP before creating an account.
 */
export function hasAllowedStudentEmailDomain(email: string): boolean {
  if (email !== email.trim() || /\s/.test(email)) return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  return Boolean(local) && domain?.toLowerCase() === 'iitrpr.ac.in';
}
