export interface EventPhotoFields {
  coverImage?: string | null;
  images?: readonly string[] | null;
}

/**
 * Returns the ordered, deduplicated list of photos for an event with the cover image first.
 * Shared across event cards, modals, and exports so photo counts never disagree.
 */
export function getEventPhotos(event: EventPhotoFields): string[] {
  const seen = new Set<string>();
  const add = (value?: string | null) => {
    const trimmed = value?.trim();
    if (trimmed) seen.add(trimmed);
  };

  add(event.coverImage);
  if (Array.isArray(event.images)) {
    for (const img of event.images) {
      add(img);
    }
  }

  return Array.from(seen);
}
