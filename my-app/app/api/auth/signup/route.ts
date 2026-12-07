import { NextResponse } from "next/server";
import { hashOtp, newOtp } from "@/lib/otp";
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { signupSchema } from "@/lib/validations/auth";
import { sendSignupOtp } from "@/lib/email";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export async function POST(request: Request) {
  try {
    // 1. IP-level rate limiting to prevent automated Brevo quota abuse
    const ip = getClientIp(request);
    const ipLimit = await checkRateLimit(`signup-ip:${ip}`, 40, 15 * 60 * 1000);
    if (!ipLimit.success) {
      return NextResponse.json(
        { error: "Too many signup attempts from this connection. Please try again in 15 minutes." },
        { status: 429 }
      );
    }

    const body: unknown = await request.json();
    const parsed = signupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Please check the form fields." }, { status: 400 });
    }

    const email = parsed.data.email.toLowerCase();
    const username = parsed.data.username.toLowerCase();

    // 2. Email-level rate limiting (max 3 signup attempts per 15 mins for the same email)
    const emailLimit = await checkRateLimit(`signup-email:${email}`, 3, 15 * 60 * 1000);
    if (!emailLimit.success) {
      return NextResponse.json(
        { error: "Too many signup verification attempts for this email. Please check your inbox or wait 15 minutes." },
        { status: 429 }
      );
    }

    // Signups never verified within a week stop holding their email and username.
    await db.user.deleteMany({
      where: { status: "UNVERIFIED", createdAt: { lt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } },
    });

    const [byEmail, byUsername] = await Promise.all([
      db.user.findUnique({ where: { email } }),
      db.user.findFirst({ where: { username: { equals: username, mode: "insensitive" } } }),
    ]);

    if (byEmail?.status === "APPROVED") {
      return NextResponse.json({ error: "An account with that email already exists. Please log in." }, { status: 409 });
    }
    if (byEmail?.status === "PENDING") {
      return NextResponse.json({ error: "A signup request with that email is already pending administrator approval." }, { status: 409 });
    }
    if (byEmail?.status === "REJECTED") {
      return NextResponse.json(
        { error: "A registration request with that email was previously declined. Contact an admin to have it reviewed." },
        { status: 409 }
      );
    }

    if (byUsername && byUsername.id !== byEmail?.id) {
      // An unfinished signup whose code has expired gives the name up.
      const abandoned =
        byUsername.status === "UNVERIFIED" && (!byUsername.otpExpiresAt || byUsername.otpExpiresAt < new Date());
      if (!abandoned) {
        return NextResponse.json({ error: "That username is already taken. Please choose another." }, { status: 409 });
      }
      await db.user.delete({ where: { id: byUsername.id } });
    }

    const otp = newOtp();
    const otpHash = hashOtp("signup", otp);
    const otpExpiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes
    const passwordHash = await bcrypt.hash(parsed.data.password, 12);

    if (byEmail) {
      await db.user.update({
        where: { id: byEmail.id },
        data: { username, passwordHash, role: "MEMBER", otpHash, otpExpiresAt, verifiedAt: null },
      });
    } else {
      await db.user.create({
        data: { username, email, passwordHash, role: "MEMBER", status: "UNVERIFIED", otpHash, otpExpiresAt, verifiedAt: null },
      });
    }

    try {
      await sendSignupOtp(email, otp);
    } catch (emailErr) {
      console.error("Failed to send signup verification OTP:", emailErr);
      return NextResponse.json(
        { error: "Unable to send verification email. Please check the email address or try again later." },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        message: "Verification code sent to your email.",
        email,
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "That email or username is already in use." }, { status: 409 });
    }
    console.error("Signup failed", error);
    return NextResponse.json({ error: "Unable to process your signup right now." }, { status: 500 });
  }
}
