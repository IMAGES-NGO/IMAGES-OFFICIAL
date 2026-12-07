/**
 * Event status follows the calendar, so nobody has to flip it by hand.
 * Dates are stored as midnight UTC of the chosen day; "today" is the club's day in India.
 */
export const todayInIndia = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

const dayOf = (date: Date | string) => new Date(date).toISOString().slice(0, 10);

export const isFutureDay = (date: Date | string) => dayOf(date) > todayInIndia();

export function effectiveStatus(event: { status: string; eventDate: Date | string }) {
  // An admin's explicit "completed" or "cancelled" always stands.
  if (event.status === "CANCELLED" || event.status === "COMPLETED") return event.status;
  const day = dayOf(event.eventDate);
  const today = todayInIndia();
  if (day < today) return "COMPLETED";
  if (day === today) return "ONGOING";
  return event.status;
}

export function registrationOpen(event: {
  status: string;
  eventDate: Date | string;
  attendanceMarked?: boolean;
}) {
  const status = effectiveStatus(event);
  return !event.attendanceMarked && status !== "COMPLETED" && status !== "CANCELLED";
}
