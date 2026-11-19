// English text the server sends that the translated screens show (plan descriptions, bill titles, error messages).
// The screens pass it through t(), so each language file translates it like any other text; listing it here lets
// `npm run i18n:check` find it. Keep it in step with the backend (backend/lib/plans.py, lib/billing.py,
// lib/bill_rules.py, routers/auth.py, lib/user_mfa.py, lib/passkeys.py, routers/billing.py, routers/finance.py, models/auth.py).
// Messages with numbers or names inside them (plan limits, "Verification email sent to …") stay English for now.
// Nothing imports this file; it isn't part of the app bundle.
import { msg } from "@/lib/i18n";

export const SERVER_TEXT = [
  // Plans (lib/plans.py)
  msg("Run the basics, free forever"),
  msg("For solo owners & freelancers"),
  msg("For growing teams"),
  msg("For multi-team businesses"),
  msg("Customers, leads & follow-ups"),
  msg("GST invoices, payments & expenses"),
  msg("Payment reminders ready to send on WhatsApp or email"),
  msg("Payment page for every invoice: UPI QR, bank details & \"I've paid\""),
  msg("AI Business Manager"),
  msg("AI Finance & Customer Managers"),
  msg("AI-drafted, fact-checked payment reminders"),
  msg("Team roles (Admin, Staff, Accountant)"),
  msg("AI Sales Analyst"),
  msg("Sales analytics, forecasts & at-risk customers"),
  msg("Priority support"),
  msg("Automatic payment reminder & thank-you emails"),
  msg("Automatic payment reminders on WhatsApp, from your own number"),
  msg("Online payments recorded automatically"),
  msg("Weekly business summary by email"),

  // Bills (lib/bill_rules.py)
  msg("Tax invoice"),
  msg("Payment receipt"),
  msg("Credit note"),
  msg("Refund receipt"),

  // Trial and plan changes (lib/billing.py, routers/billing.py)
  msg("This business has already used its free trial."),
  msg("You've already used a free trial on another business."),
  msg("Free trials are only available on the Free plan."),
  msg("Only the business owner can start a trial."),
  msg("A payment is overdue. Once it goes through you can change plans."),
  msg("Plan changes are for paid plans. Use \"Set up autopay\" to choose a plan."),
  msg("A plan change is already waiting. Cancel it first to choose a different one."),
  msg("You're already on this plan."),
  msg("We couldn't find your current billing period. Please contact support to change plans."),
  msg("You already have a paid plan. Use \"Change plan\" to switch."),
  msg("Your last payment is still being confirmed. Please check back in a few minutes."),
  msg("Autopay is already set up for this plan."),
  msg("We couldn't verify this payment authorisation. No changes were made."),
  msg("Choose Starter, Professional or Business."),
  msg("There's no plan change to cancel."),
  msg("There's no autopay or paid plan to cancel."),

  // Signing in and signing up (routers/auth.py, models/auth.py, lib/security.py)
  msg("Email or password is incorrect"),
  // Two-step sign-in (lib/user_mfa.py, routers/auth.py)
  msg("That code didn't match. Check your authenticator app and try again."),
  msg("That recovery code isn't valid or was already used."),
  msg("That code was already used. Wait for the next one."),
  msg("Your sign-in step expired. Please enter your email and password again."),
  msg("Too many wrong codes. Please sign in again."),
  msg("An account with this email already exists. Try logging in."),
  msg("Too many attempts. Please wait 15 minutes or reset your password."),
  msg("New sign-ups are paused for a short while. Please try again later — existing accounts and team invitations still work."),
  msg("This account has been disabled. Contact MAXIMUMOS support."),
  msg("No business membership is available. Contact your business owner."),
  msg("Use 8+ characters with upper & lower case and a number"),
  msg("This password is one of the first ones attackers try. Pick something less common, such as three unrelated words and a number"),
  // Leaked passwords and the sign-up bot check (lib/pwned.py, lib/turnstile.py)
  msg("This password has appeared in a data breach on another website, so attackers already have it. Please choose a different password."),
  msg("The security check didn't finish. Please wait for it to complete and try again."),
  // Passkeys (lib/passkeys.py)
  msg("This passkey request expired. Please try again."),
  msg("Your passkey couldn't be checked. Please try again, or sign in with your password."),
  msg("This passkey isn't saved to a MAXIMUMOS account. Sign in with your password, then add a passkey in Settings → Security."),
  msg("GSTIN format looks wrong"),
  msg("Please accept the Terms of Service and Privacy Policy to create an account"),
  msg("Your email is already verified."),
  msg("We couldn't send another email right now. Please try again in an hour."),
  msg("Too many attempts. Please try again later."),
  msg("Your session has expired. Please log in again."),
  msg("Your business access has changed. Please log in again."),
  msg("Security token expired. Refresh the page and try again."),
  msg("This business is suspended by MAXIMUMOS. Contact support from the Help page to resolve it."),

  // Invoices (routers/finance.py, models/finance.py)
  msg("Customer not found"),
  msg("Inactive customers cannot receive a new invoice"),
  msg("Enter a 6-digit SAC code"),
  msg("Due date cannot be before issue date"),
];
