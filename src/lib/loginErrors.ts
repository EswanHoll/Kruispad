/** Map Supabase Auth errors to user-facing copy (invite-only vs bad password). */

export function mapLoginErrorMessage(message: string, mode: "password" | "magic"): string {
  const lower = message.toLowerCase();

  // Wrong password / invalid credentials for an existing account — never claim "no invite".
  if (
    mode === "password" &&
    (/invalid login credentials|invalid email or password|email not confirmed/i.test(lower) ||
      /invalid.?credentials/i.test(lower))
  ) {
    return "Incorrect email or password.";
  }

  // Magic-link / OTP paths where Auth refuses to create a user (invite-only).
  if (
    /signups not allowed|user not found|unable to validate email|otp.?disabled/i.test(lower)
  ) {
    return "No invite for this email. Ask an admin to invite you first.";
  }

  // Password mode: some Auth configs still return "Invalid login credentials" for missing users.
  // Prefer a credentials message; invite-only is covered by RequireAuth after a successful sign-in
  // without a profile.
  if (mode === "password" && /invalid login/i.test(lower)) {
    return "Incorrect email or password.";
  }

  return message;
}
