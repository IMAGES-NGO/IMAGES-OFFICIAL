import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { createHash } from "crypto";
import { db } from "@/lib/db";
import { loginSchema } from "@/lib/validations/auth";
import { checkRateLimit, peekRateLimit, resetRateLimit, getClientIp } from "@/lib/rate-limit";

const unusablePasswordHash = "$2b$12$C6UzMDM.H6dfI/f/IKcEe.7HqG5QZgP7f3V6yQmJ4r9r7H3Qp7G3K";

/** Changes whenever the password does, so older sessions can be told apart. */
const passwordVersion = (passwordHash: string) =>
  createHash("sha256").update(passwordHash).digest("hex").slice(0, 16);

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt", maxAge: 24 * 60 * 60 }, // 24 hours
  secret: process.env.NEXTAUTH_SECRET,
  providers: [
    CredentialsProvider({
      name: "Email and password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, req) {
        const parsed = loginSchema.safeParse(credentials);
        if (!parsed.success) return null;

        const normalizedEmail = parsed.data.email.toLowerCase();

        // Counting per email and IP means a stranger's wrong guesses can't lock the owner out.
        // The wider limits slow down one IP trying many accounts, or many IPs trying one.
        // The per-IP limit counts failures only: students on campus Wi-Fi share one IP.
        const ip = getClientIp(req);
        const attemptKey = `login:${normalizedEmail}:${ip}`;
        const failedFromIpKey = `login-fail-ip:${ip}`;
        const [attempt, perEmail, failedFromIp] = await Promise.all([
          checkRateLimit(attemptKey, 5, 15 * 60 * 1000),
          checkRateLimit(`login-email:${normalizedEmail}`, 100, 60 * 60 * 1000),
          peekRateLimit(failedFromIpKey),
        ]);
        if (!attempt.success || !perEmail.success || failedFromIp >= 50) {
          throw new Error("Too many login attempts. Please try again later.");
        }
        const recordFailure = () => checkRateLimit(failedFromIpKey, 50, 15 * 60 * 1000);

        try {
          const user = await db.user.findUnique({
            where: { email: normalizedEmail },
          });
          const passwordMatches = await bcrypt.compare(
            parsed.data.password,
            user?.passwordHash ?? unusablePasswordHash,
          );
          if (!user || !passwordMatches) {
            await recordFailure();
            return null;
          }

          if (user.status !== "APPROVED") {
            return null;
          }

          // Reset rate limiting counter upon successful authentication
          await resetRateLimit(attemptKey);

          return {
            id: user.id,
            name: user.username,
            email: user.email,
            role: user.role,
            passwordVersion: passwordVersion(user.passwordHash),
          };
        } catch (dbError) {
          console.warn("Database lookup error during authentication:", dbError);
          return null;
        }
      },
    }),
  ],
  pages: { signIn: "/login" },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.role = user.role;
        token.id = user.id;
        token.passwordVersion = user.passwordVersion;
        return token;
      }
      if (!token.id) return token;

      // The token is only a snapshot from login, so compare it with the database.
      let account;
      try {
        account = await db.user.findUnique({
          where: { id: token.id },
          select: { role: true, status: true, passwordHash: true },
        });
      } catch (dbError) {
        // A database blip should not sign everyone out.
        console.warn("Could not re-check the session account:", dbError);
        return token;
      }

      const version = account && passwordVersion(account.passwordHash);
      if (
        !account ||
        account.status !== "APPROVED" ||
        (token.passwordVersion && token.passwordVersion !== version)
      ) {
        // Throwing makes NextAuth clear the cookie and report no session.
        throw new Error("Session is no longer valid");
      }

      token.role = account.role;
      token.passwordVersion = version ?? undefined;
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.role = token.role as "ADMIN" | "MEMBER";
        session.user.id = (token.id as string) || token.sub || "";
      }
      return session;
    },
  },
};
