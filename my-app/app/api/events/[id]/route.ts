import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { devEventsStore } from "@/lib/events-store";
import { devFallbacksEnabled } from "@/lib/dev-fallback";
import { eventForViewer } from "@/lib/event-privacy";
import { eventInputSchema, eventInputError } from "@/lib/validations/event";
import { effectiveStatus, isFutureDay } from "@/lib/event-status";
import { reverseEventPoints } from "@/lib/points";

export const dynamic = "force-dynamic";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const viewer = (await getServerSession(authOptions))?.user;

  if (UUID_REGEX.test(id) && process.env.DATABASE_URL?.trim()) {
    try {
      const event = await db.event.findUnique({
        where: { id },
      });

      if (event) {
        let participants: Array<{ id: string; username: string }> = [];
        let requestedParticipants: Array<{ id: string; username: string }> = [];
        const allIds = [...(event.participantIds || []), ...(event.requestedParticipantIds || [])];
        if (allIds.length > 0) {
          const validUuids = allIds.filter((pid) => UUID_REGEX.test(pid));
          let usersMap = new Map();
          if (validUuids.length > 0) {
            try {
              const users = await db.user.findMany({
                where: { id: { in: validUuids } },
                select: { id: true, username: true },
              });
              usersMap = new Map(users.map((u) => [u.id, u]));
            } catch (err) {
              console.warn("Failed to resolve participants:", err);
            }
          }
          participants = (event.participantIds || []).map(
            (pid) => usersMap.get(pid) || { id: pid, username: "Member" }
          );
          requestedParticipants = (event.requestedParticipantIds || []).map(
            (pid) => usersMap.get(pid) || { id: pid, username: "Member" }
          );
        }

        return NextResponse.json({
          event: eventForViewer(
            { ...event, status: effectiveStatus(event), participants, requestedParticipants, isFromDatabase: true },
            viewer
          ),
        });
      }
    } catch (error) {
      console.warn("Database event query failed:", error);
      if (!devFallbacksEnabled) {
        return NextResponse.json({ error: "Failed to load the event. Please try again." }, { status: 500 });
      }
    }
  }

  if (!devFallbacksEnabled) {
    return NextResponse.json({ error: "Event not found." }, { status: 404 });
  }

  // Development fallback store check
  const devEvent = devEventsStore.find((e) => e.id === id);
  if (devEvent) {
    return NextResponse.json({
      event: eventForViewer({ ...devEvent, status: effectiveStatus(devEvent), isFromDatabase: false }, viewer),
    });
  }

  return NextResponse.json({ error: "Event not found." }, { status: 404 });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized. Please sign in as an administrator to update events." },
      { status: 401 }
    );
  }

  if (session.user?.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Forbidden. Administrator access required." },
      { status: 403 }
    );
  }

  const { id } = await params;

  try {
    const input = eventInputSchema.safeParse(await request.json().catch(() => null));
    if (!input.success) {
      return NextResponse.json({ error: eventInputError(input.error) }, { status: 400 });
    }
    const {
      title,
      description,
      eventType,
      images,
      coverImage,
      participantIds,
      requestedParticipantIds,
      eventDate,
      location,
      startTime,
      endTime,
      status,
      attendanceMarked,
    } = input.data;

    const dataToUpdate: Record<string, unknown> = {};

    if (title !== undefined) dataToUpdate.title = title.trim();
    if (description !== undefined) dataToUpdate.description = description.trim();
    if (eventType !== undefined) dataToUpdate.eventType = eventType.trim().toUpperCase();
    const MAX_IMAGE_STRING_LEN = 1024 * 1024; // 1MB string size guard
    if (coverImage !== undefined) {
      if (typeof coverImage === "string" && coverImage.length > MAX_IMAGE_STRING_LEN) {
        return NextResponse.json(
          { error: "Cover image exceeds maximum allowed data size limit." },
          { status: 413 }
        );
      }
      dataToUpdate.coverImage = coverImage;
    }

    if (images !== undefined) {
      if (
        Array.isArray(images) &&
        images.some((img) => typeof img === "string" && img.length > MAX_IMAGE_STRING_LEN)
      ) {
        return NextResponse.json(
          { error: "One or more gallery images exceed maximum allowed data size limit." },
          { status: 413 }
        );
      }
      dataToUpdate.images = images;
    }
    // Dedupe and keep only real user ids: a duplicate would award points twice in the
    // ledger while the user total only goes up once.
    let nextParticipantIds: string[] | undefined;
    if (participantIds !== undefined) {
      nextParticipantIds = Array.from(new Set(participantIds)).filter((pid) => UUID_REGEX.test(pid));
      dataToUpdate.participantIds = nextParticipantIds;
    }
    if (requestedParticipantIds !== undefined) {
      dataToUpdate.requestedParticipantIds = Array.from(new Set(requestedParticipantIds)).filter((pid) => UUID_REGEX.test(pid));
    }
    if (location !== undefined) dataToUpdate.location = location.trim();
    if (startTime !== undefined) dataToUpdate.startTime = startTime ? startTime.trim() : null;
    if (endTime !== undefined) dataToUpdate.endTime = endTime ? endTime.trim() : null;
    if (status !== undefined) dataToUpdate.status = status;
    if (attendanceMarked !== undefined) dataToUpdate.attendanceMarked = attendanceMarked;

    if (eventDate !== undefined) {
      const parsed = new Date(eventDate);
      if (isNaN(parsed.getTime())) {
        return NextResponse.json({ error: "Invalid date format." }, { status: 400 });
      }
      dataToUpdate.eventDate = parsed;
    }

    if (UUID_REGEX.test(id) && process.env.DATABASE_URL?.trim()) {
      try {
        const existingEvent = await db.event.findUnique({ where: { id } });
        if (!existingEvent) {
          return NextResponse.json({ error: "Event not found in DB." }, { status: 404 });
        }

        // An event moved to a later day has not happened yet.
        const nextDate = dataToUpdate.eventDate as Date | undefined;
        if (
          nextDate &&
          nextDate.getTime() !== existingEvent.eventDate.getTime() &&
          isFutureDay(nextDate) &&
          (dataToUpdate.status === "COMPLETED" || dataToUpdate.status === "ONGOING")
        ) {
          dataToUpdate.status = "UPCOMING";
        }

        // Event update and point changes commit together, so a failure can't leave
        // participants and point totals out of sync.
        const updatedEvent = await db.$transaction(async (tx) => {
          // Lock the row, then read it: a second save waits here and sees the first
          // one's participants, so nobody is awarded points twice.
          await tx.$queryRaw`SELECT id FROM events WHERE id = ${id}::uuid FOR UPDATE`;
          const current = await tx.event.findUnique({
            where: { id },
            select: { participantIds: true },
          });

          // Only approved members can be newly marked present; anyone already listed stays.
          if (nextParticipantIds !== undefined) {
            const requested = nextParticipantIds;
            const before = current?.participantIds || [];
            const added = requested.filter((pid) => !before.includes(pid));
            const approved = new Set(
              (
                await tx.user.findMany({
                  where: { id: { in: added }, status: "APPROVED" },
                  select: { id: true },
                })
              ).map((u) => u.id)
            );
            nextParticipantIds = requested.filter((pid) => before.includes(pid) || approved.has(pid));
            dataToUpdate.participantIds = nextParticipantIds;
          }

          const updated = await tx.event.update({
            where: { id },
            data: dataToUpdate,
          });

          if (nextParticipantIds !== undefined) {
            const finalIds = nextParticipantIds;
            const oldIds = current?.participantIds || [];
            const newIds = finalIds.filter((pid) => !oldIds.includes(pid));
            const removedIds = oldIds.filter((pid) => !finalIds.includes(pid) && UUID_REGEX.test(pid));

            if (newIds.length > 0) {
              const eventTypeObj = await tx.eventType.findFirst({
                where: { name: { equals: updated.eventType, mode: "insensitive" } },
              });
              const pointsPerUser = eventTypeObj?.points ?? 0;
              if (pointsPerUser > 0) {
                await tx.pointTransaction.createMany({
                  data: newIds.map((userId) => ({
                    userId,
                    amount: pointsPerUser,
                    reason: `Attended Event: ${updated.title}`,
                    eventId: id,
                  })),
                });
                await tx.user.updateMany({
                  where: { id: { in: newIds } },
                  data: { points: { increment: pointsPerUser } },
                });
              }
            }

            if (removedIds.length > 0) {
              await reverseEventPoints(tx, id, removedIds);
            }
          }

          return updated;
        });

        let participants: Array<{ id: string; username: string }> = [];
        let requestedParticipants: Array<{ id: string; username: string }> = [];
        const allUpdatedIds = [...(updatedEvent.participantIds || []), ...(updatedEvent.requestedParticipantIds || [])];
        if (allUpdatedIds.length > 0) {
          const validUuids = allUpdatedIds.filter((pid) => UUID_REGEX.test(pid));
          let usersMap = new Map();
          if (validUuids.length > 0) {
            try {
              const users = await db.user.findMany({
                where: { id: { in: validUuids } },
                select: { id: true, username: true },
              });
              usersMap = new Map(users.map((u) => [u.id, u]));
            } catch (err) {
              console.warn("Failed to resolve participants:", err);
            }
          }
          participants = (updatedEvent.participantIds || []).map(
            (pid) => usersMap.get(pid) || { id: pid, username: "Member" }
          );
          requestedParticipants = (updatedEvent.requestedParticipantIds || []).map(
            (pid) => usersMap.get(pid) || { id: pid, username: "Member" }
          );
        }

        return NextResponse.json({
          success: true,
          event: { ...updatedEvent, participants, requestedParticipants, isFromDatabase: true },
        });
      } catch (dbErr) {
        console.warn("Database update event failed:", dbErr);
        // Previously this fell through to the dev store and answered "Event not found",
        // hiding the real failure from the admin.
        if (!devFallbacksEnabled) {
          return NextResponse.json({ error: "Failed to save the event. Please try again." }, { status: 500 });
        }
      }
    }

    if (!devFallbacksEnabled) {
      return NextResponse.json({ error: "Event not found." }, { status: 404 });
    }

    const devIndex = devEventsStore.findIndex((e) => e.id === id);
    if (devIndex !== -1) {
      devEventsStore[devIndex] = {
        ...devEventsStore[devIndex],
        ...dataToUpdate,
        eventDate: dataToUpdate.eventDate
          ? (dataToUpdate.eventDate as Date).toISOString()
          : devEventsStore[devIndex].eventDate,
        updatedAt: new Date().toISOString(),
      } as unknown as typeof devEventsStore[0];

      return NextResponse.json({
        success: true,
        event: { ...devEventsStore[devIndex], isFromDatabase: false },
      });
    }

    return NextResponse.json({ error: "Event not found." }, { status: 404 });
  } catch (error: unknown) {
    console.error("Update event error:", error);
    const message = error instanceof Error ? error.message : "Failed to update event";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized. Please sign in as an administrator to delete events." },
      { status: 401 }
    );
  }

  if (session.user?.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Forbidden. Administrator access required." },
      { status: 403 }
    );
  }

  const { id } = await params;

  try {
    let deleted = false;

    if (UUID_REGEX.test(id) && process.env.DATABASE_URL?.trim()) {
      try {
        await db.$transaction(async (tx) => {
          // Same lock as attendance saves, so points can't be added mid-delete.
          await tx.$queryRaw`SELECT id FROM events WHERE id = ${id}::uuid FOR UPDATE`;
          await reverseEventPoints(tx, id);
          await tx.event.delete({ where: { id } });
        });
        deleted = true;
      } catch (dbErr) {
        if (dbErr instanceof Prisma.PrismaClientKnownRequestError && dbErr.code === "P2025") {
          // Not in the database; may still be a dev-store event below.
        } else {
          console.warn("Database delete event failed:", dbErr);
          if (!devFallbacksEnabled) {
            return NextResponse.json({ error: "Failed to delete the event. Please try again." }, { status: 500 });
          }
        }
      }
    }

    if (!devFallbacksEnabled && !deleted) {
      return NextResponse.json({ error: "Event not found." }, { status: 404 });
    }

    const devIndex = devEventsStore.findIndex((e) => e.id === id);
    if (devIndex !== -1) {
      devEventsStore.splice(devIndex, 1);
      deleted = true;
    }

    if (!deleted) {
      return NextResponse.json({ error: "Event not found." }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: "Event deleted successfully." });
  } catch (error: unknown) {
    console.error("Delete event error:", error);
    const message = error instanceof Error ? error.message : "Failed to delete event";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
