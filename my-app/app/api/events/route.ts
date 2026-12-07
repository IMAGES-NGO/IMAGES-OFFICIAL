import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

import { devEventsStore } from "@/lib/events-store";
import { devFallbacksEnabled } from "@/lib/dev-fallback";
import { eventForViewer } from "@/lib/event-privacy";
import { eventInputSchema, eventInputError } from "@/lib/validations/event";
import { effectiveStatus } from "@/lib/event-status";

/** Most events a visitor or member gets in one request. Admin screens still load all. */
const MAX_PAGE_SIZE = 100;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const type = searchParams.get("type");
  const status = searchParams.get("status");
  const search = searchParams.get("search")?.toLowerCase();
  const withImages = searchParams.get("withImages") === "1";
  const from = DAY.test(searchParams.get("from") ?? "") ? new Date(searchParams.get("from")!) : null;
  const to = DAY.test(searchParams.get("to") ?? "") ? new Date(`${searchParams.get("to")}T23:59:59.999Z`) : null;
  const viewer = (await getServerSession(authOptions))?.user;

  const requested = Math.floor(Number(searchParams.get("limit"))) || 0;
  const limit =
    requested > 0
      ? Math.min(requested, MAX_PAGE_SIZE)
      : viewer?.role === "ADMIN" ? undefined : MAX_PAGE_SIZE;
  const page = Math.max(1, Math.floor(Number(searchParams.get("page"))) || 1);
  const start = limit ? (page - 1) * limit : 0;
  const wantedStatus = status && status !== "ALL" ? status.toUpperCase() : null;

  try {
    if (!process.env.DATABASE_URL || !process.env.DATABASE_URL.trim()) {
      throw new Error("DATABASE_URL is not configured.");
    }

    const filters: Prisma.EventWhereInput[] = [];
    if (type && type !== "ALL") filters.push({ eventType: type.toUpperCase() });
    if (from) filters.push({ eventDate: { gte: from } });
    if (to) filters.push({ eventDate: { lte: to } });
    if (withImages) filters.push({ OR: [{ coverImage: { not: null } }, { images: { isEmpty: false } }] });
    if (search) {
      filters.push({
        OR: [
          { title: { contains: search, mode: "insensitive" } },
          { description: { contains: search, mode: "insensitive" } },
          { location: { contains: search, mode: "insensitive" } },
        ],
      });
    }
    const where: Prisma.EventWhereInput = { AND: filters };
    const orderBy: Prisma.EventOrderByWithRelationInput[] = [{ eventDate: "desc" }, { id: "asc" }];

    let events;
    let total: number;
    if (wantedStatus) {
      // Status depends on today's date, so it is filtered here before cutting the page.
      const all = (await db.event.findMany({ where, orderBy })).filter(
        (e) => effectiveStatus(e) === wantedStatus
      );
      total = all.length;
      events = all.slice(start, limit ? start + limit : undefined);
    } else {
      [events, total] = await Promise.all([
        db.event.findMany({ where, orderBy, skip: start, take: limit }),
        db.event.count({ where }),
      ]);
    }
    const [totalAll, upcoming] = await Promise.all([
      db.event.count(),
      db.event.count({ where: { eventDate: { gt: new Date() } } }),
    ]);

    const allParticipantIds = Array.from(
      new Set(events.flatMap((e) => [
        ...(e.participantIds || []),
        ...(e.requestedParticipantIds || [])
      ]))
    );

    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const validUuids = allParticipantIds.filter((id) => UUID_REGEX.test(id));

    let usersMap = new Map<string, { id: string; username: string }>();
    if (validUuids.length > 0) {
      try {
        const users = await db.user.findMany({
          where: { id: { in: validUuids } },
          select: { id: true, username: true },
        });
        usersMap = new Map(users.map((u) => [u.id, u]));
      } catch (err) {
        console.warn("Failed to batch resolve participants from users table:", err);
      }
    }

    const enrichedEvents = events.map((event) => ({
      ...event,
      status: effectiveStatus(event),
      participants: (event.participantIds || []).map(
        (id) => usersMap.get(id) || { id, username: "Member" }
      ),
      requestedParticipants: (event.requestedParticipantIds || []).map(
        (id) => usersMap.get(id) || { id, username: "Member" }
      ),
      isFromDatabase: true,
    }));

    return NextResponse.json({
      events: enrichedEvents.map((e) => eventForViewer(e, viewer)),
      total,
      totalAll,
      upcoming,
      hasMore: start + events.length < total,
      databaseConnected: true,
    });
  } catch (dbErr) {
    console.warn("Database events query failed:", dbErr);

    if (!devFallbacksEnabled) {
      return NextResponse.json({ error: "Failed to load events. Please try again." }, { status: 500 });
    }

    const filtered = devEventsStore.filter((e) => {
      const date = new Date(e.eventDate);
      return (
        (!type || type === "ALL" || e.eventType.toUpperCase() === type.toUpperCase()) &&
        (!wantedStatus || effectiveStatus(e) === wantedStatus) &&
        (!from || date >= from) &&
        (!to || date <= to) &&
        (!withImages || Boolean(e.coverImage) || e.images.length > 0) &&
        (!search ||
          [e.title, e.description, e.location].some((v) => v.toLowerCase().includes(search)))
      );
    });
    const pageItems = filtered.slice(start, limit ? start + limit : undefined);

    return NextResponse.json({
      events: pageItems.map((e) =>
        eventForViewer(
          {
            ...e,
            status: effectiveStatus(e),
            participants: (e.participants || []).map((p) => ({ id: p.id, username: p.username })),
            requestedParticipants: (e.requestedParticipants || []).map((p) => ({ id: p.id, username: p.username })),
            isFromDatabase: false,
          },
          viewer
        )
      ),
      total: filtered.length,
      totalAll: devEventsStore.length,
      upcoming: devEventsStore.filter((e) => new Date(e.eventDate) > new Date()).length,
      hasMore: start + pageItems.length < filtered.length,
      databaseConnected: false,
    });
  }
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized. Please sign in as an administrator to create events." },
      { status: 401 }
    );
  }

  if (session.user?.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Forbidden. Administrator access required." },
      { status: 403 }
    );
  }

  try {
    const input = eventInputSchema.safeParse(await request.json().catch(() => null));
    if (!input.success) {
      return NextResponse.json({ error: eventInputError(input.error) }, { status: 400 });
    }
    const {
      title,
      description,
      eventType = "COMMUNITY",
      images = [],
      coverImage,
      eventDate,
      location,
      startTime,
      endTime,
      status = "UPCOMING",
    } = input.data;

    // Validate required fields according to Issue #6
    if (!title || typeof title !== "string" || !title.trim()) {
      return NextResponse.json({ error: "Event title is required." }, { status: 400 });
    }

    if (!description || typeof description !== "string" || !description.trim()) {
      return NextResponse.json({ error: "Event description is required." }, { status: 400 });
    }

    if (!eventDate) {
      return NextResponse.json({ error: "Event date is required." }, { status: 400 });
    }

    if (!location || typeof location !== "string" || !location.trim()) {
      return NextResponse.json({ error: "Event location is required." }, { status: 400 });
    }

    const cleanImages = Array.isArray(images)
      ? images.filter((img) => typeof img === "string" && img.trim().length > 0)
      : [];

    const MAX_IMAGE_STRING_LEN = 1024 * 1024; // 1MB string size guard
    if (coverImage && typeof coverImage === "string" && coverImage.length > MAX_IMAGE_STRING_LEN) {
      return NextResponse.json(
        { error: "Cover image exceeds maximum allowed data size limit." },
        { status: 413 }
      );
    }

    if (cleanImages.some((img) => img.length > MAX_IMAGE_STRING_LEN)) {
      return NextResponse.json(
        { error: "One or more gallery images exceed maximum allowed data size limit." },
        { status: 413 }
      );
    }

    const parsedDate = new Date(eventDate);
    if (isNaN(parsedDate.getTime())) {
      return NextResponse.json({ error: "Invalid event date format." }, { status: 400 });
    }

    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    try {
      if (!process.env.DATABASE_URL || !process.env.DATABASE_URL.trim()) {
        throw new Error("DATABASE_URL is not configured.");
      }

      let finalEventType = eventType.trim().toUpperCase();
      const eventTypeCount = await db.eventType.count();
      if (eventTypeCount === 0) {
        finalEventType = "NULL";
      }

      const createdEvent = await db.event.create({
        data: {
          title: title.trim(),
          description: description.trim(),
          eventType: finalEventType,
          images: cleanImages,
          coverImage: coverImage || null,
          participantIds: [],
          requestedParticipantIds: [],
          eventDate: parsedDate,
          location: location.trim(),
          startTime: startTime?.trim() || null,
          endTime: endTime?.trim() || null,
          status: status.trim().toUpperCase(),
        },
      });

      const participants: Array<{ id: string; username: string }> = [];
      const requestedParticipants: Array<{ id: string; username: string }> = [];

      return NextResponse.json(
        {
          success: true,
          event: { ...createdEvent, participants, requestedParticipants, isFromDatabase: true },
          databaseConnected: true,
        },
        { status: 201 }
      );
    } catch (dbErr) {
      console.warn("Database create event failed:", dbErr);

      // In production, report the failure instead of "saving" to memory and losing it.
      if (!devFallbacksEnabled) {
        return NextResponse.json({ error: "Failed to save the event. Please try again." }, { status: 500 });
      }

      const newDevEvent = {
        id: "evt-local-" + Date.now(),
        title: title.trim(),
        description: description.trim(),
        eventType: eventType.trim().toUpperCase(),
        images: cleanImages,
        coverImage: coverImage || null,
        participantIds: [],
        requestedParticipantIds: [],
        participants: [],
        requestedParticipants: [],
        eventDate: parsedDate.toISOString(),
        location: location.trim(),
        startTime: startTime?.trim() || null,
        endTime: endTime?.trim() || null,
        status: status.trim().toUpperCase(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        isFromDatabase: false,
      };

      devEventsStore.unshift(newDevEvent);

      return NextResponse.json(
        {
          success: true,
          event: newDevEvent,
          databaseConnected: false,
        },
        { status: 201 }
      );
    }
  } catch (error: unknown) {
    console.error("Create event handler error:", error);
    const message = error instanceof Error ? error.message : "Failed to create event";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
