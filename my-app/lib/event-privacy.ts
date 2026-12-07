type Person = { id: string; username: string };

interface EventWithPeople {
  participantIds: string[];
  requestedParticipantIds?: string[];
  participants?: Person[];
  requestedParticipants?: Person[];
}

/**
 * Limits who-is-taking-part details by viewer:
 *   admins       everything
 *   members      confirmed participants, and only their own pending request
 *   signed out   the number of participants, no identities
 */
export function eventForViewer<T extends EventWithPeople>(
  event: T,
  viewer?: { id: string; role: string } | null
) {
  const participantCount = event.participantIds?.length ?? 0;
  if (viewer?.role === "ADMIN") return { ...event, participantCount };

  return {
    ...event,
    participantCount,
    participantIds: viewer ? event.participantIds : [],
    participants: viewer ? event.participants : [],
    requestedParticipantIds: (event.requestedParticipantIds ?? []).filter((id) => id === viewer?.id),
    requestedParticipants: (event.requestedParticipants ?? []).filter((p) => p.id === viewer?.id),
  };
}
