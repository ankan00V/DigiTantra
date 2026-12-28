// Copyright (c) 2026 Ankan Ghosh
// All rights reserved.

export const EMAIL_AUTH_SESSION_COOKIE_NAME = "digitantra_email_session";
export const AUTH_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export const EMAIL_AUTH_OTP_LENGTH = 6;

export type EmailAuthOtpMode = "signup" | "password-reset";

export interface EmailAuthUser {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  provider: "email-password";
  emailVerifiedAt: string | null;
  createdAt: string;
  lastLoginAt: string | null;
}
