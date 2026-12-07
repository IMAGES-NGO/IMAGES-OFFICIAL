import { z } from "zod";

export const EVENT_STATUSES = ["UPCOMING", "ONGOING", "COMPLETED", "CANCELLED"] as const;

const MAX_IMAGE_STRING_LEN = 1024 * 1024; // matches the 413 checks in the routes
const text = (max: number) => z.string().max(max);
const optionalTime = z.string().max(20).nullable().optional();

/** Shape of event create/update bodies. Every field is optional here; the create route checks required ones. */
export const eventInputSchema = z.object({
  title: text(200).optional(),
  description: text(10000).optional(),
  eventType: text(50).optional(),
  images: z.array(z.string().max(MAX_IMAGE_STRING_LEN * 2)).max(50).optional(),
  coverImage: z.string().max(MAX_IMAGE_STRING_LEN * 2).nullable().optional(),
  participantIds: z.array(z.string()).max(5000).optional(),
  requestedParticipantIds: z.array(z.string()).max(5000).optional(),
  eventDate: z.string().max(40).optional(),
  location: text(300).optional(),
  startTime: optionalTime,
  endTime: optionalTime,
  status: z
    .preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() : v), z.enum(EVENT_STATUSES))
    .optional(),
  attendanceMarked: z.boolean().optional(),
});

/** Readable message for the first problem in a body. */
export function eventInputError(error: z.ZodError) {
  const issue = error.issues[0];
  const field = issue?.path.join(".") || "request";
  return `Invalid ${field}: ${issue?.message ?? "check the value"}`;
}
