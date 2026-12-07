import { NextResponse } from "next/server";
import { hashOtp, newOtp } from "@/lib/otp";
import { db } from "@/lib/db";
import { forgotPasswordSchema } from "@/lib/validations/auth";
import { sendPasswordResetOtp } from "@/lib/email";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export async function POST(request: Request) {
  try {
    // 1. IP-level rate limiting to prevent Brevo quota exhaustion
    const ip = getClientIp(request);
    const ipLimit = await checkRateLimit(`forgot-ip:${ip}`, 30, 15 * 60 * 1000);
    if (!ipLimit.success) {
      return NextResponse.json(
        { error: "Too many password reset requests from this connection. Please try again in 15 minutes." },
        { status: 429 }
      );
    }

    const body: unknown = await request.json();
    const parsed = forgotPasswordSchema.safeParse(body);
    
    if (!parsed.success) {
      return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
    }

    const email = parsed.data.email.toLowerCase();

    // 2. Email-level rate limiting (max 3 per 15 minutes per email)
    const emailLimit = await checkRateLimit(`forgot-email:${email}`, 3, 15 * 60 * 1000);
    if (!emailLimit.success) {
      return NextResponse.json(
        { error: "Too many reset requests for this email. Please check your inbox or wait 15 minutes." },
        { status: 429 }
      );
    }

    const user = await db.user.findUnique({
      where: { email },
    });

    // Same reply when there is no account, so the response doesn't reveal who has one.
    // Unfinished signups are skipped: a reset code would replace their signup code.
    if (!user || (user.status !== "APPROVED" && user.status !== "PENDING")) {
      return NextResponse.json(
        { message: "If an account with that email exists, we have sent a password reset code." },
        { status: 200 }
      );
    }

    // Generate a new 6-digit OTP
    const otp = newOtp();
    const otpHash = hashOtp("reset", otp);
    const otpExpiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes from now

    await db.user.update({
      where: { id: user.id },
      data: {
        otpHash,
        otpExpiresAt,
      },
    });

    try {
      await sendPasswordResetOtp(email, otp);
    } catch (sendErr) {
      console.error("Failed to send OTP:", sendErr);
      return NextResponse.json({ error: "Unable to send verification code. Please try again." }, { status: 500 });
    }

    return NextResponse.json(
      { message: "If an account with that email exists, we have sent a password reset code." },
      { status: 200 }
    );
  } catch (error) {
    console.error("Forgot password failed", error);
    return NextResponse.json({ error: "Something went wrong. Please try again later." }, { status: 500 });
  }
}
