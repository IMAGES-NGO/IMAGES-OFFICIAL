import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const users = await db.user.findMany({
      where: {
        status: "APPROVED",
      },
      select: {
        id: true,
        username: true,
        points: true,
      },
      orderBy: [{ points: "desc" }, { username: "asc" }],
      take: 100 // Top 100 members
    });

    return NextResponse.json(users);
  } catch (error) {
    console.error("Failed to fetch leaderboard:", error);
    return NextResponse.json({ error: "Failed to fetch leaderboard" }, { status: 500 });
  }
}
