import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";

export async function GET(request: NextRequest) {
  try {
    const eventTypes = await db.eventType.findMany({
      orderBy: { createdAt: "asc" },
    });
    return NextResponse.json(eventTypes);
  } catch (error) {
    console.error("Failed to fetch event types:", error);
    return NextResponse.json({ error: "Failed to fetch event types" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || session.user?.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const { points } = body;

    if (!name || name.length > 50 || typeof points !== "number" || !Number.isInteger(points) || points < 0) {
      return NextResponse.json(
        { error: "Enter a name of up to 50 characters and a whole number of points, 0 or more." },
        { status: 400 }
      );
    }

    // Events store the type in capitals, so "Gbm" and "GBM" would be the same type.
    const clash = await db.eventType.findFirst({ where: { name: { equals: name, mode: "insensitive" } } });
    if (clash) {
      return NextResponse.json({ error: "An event type with that name already exists." }, { status: 409 });
    }

    const eventType = await db.eventType.create({
      data: { name, points },
    });

    return NextResponse.json(eventType, { status: 201 });
  } catch (error) {
    console.error("Failed to create event type:", error);
    return NextResponse.json({ error: "Failed to create event type" }, { status: 500 });
  }
}
