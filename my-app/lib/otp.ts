import { createHash, randomInt } from "crypto";

/**
 * Signup and password-reset codes share one column, so each hash includes its purpose:
 * a signup code can never be used to reset a password, or the other way round.
 */
export type OtpPurpose = "signup" | "reset";

export const newOtp = () => randomInt(100000, 1000000).toString();

export const hashOtp = (purpose: OtpPurpose, otp: string) =>
  createHash("sha256").update(`${purpose}:${otp}`).digest("hex");
