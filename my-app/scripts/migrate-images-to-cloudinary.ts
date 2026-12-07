/**
 * Moves images stored inside the database as data: URIs to Cloudinary and points the
 * media library and events at the new URLs. Safe to re-run: only data: URIs are touched.
 *
 *   npx tsx --env-file=.env scripts/migrate-images-to-cloudinary.ts          # dry run
 *   npx tsx --env-file=.env scripts/migrate-images-to-cloudinary.ts --apply  # do it
 *
 * Before changing anything, the original rows are written to .data-backups/.
 */
import { mkdirSync, writeFileSync } from "fs";
import { PrismaClient } from "@prisma/client";
import { uploadToCloudinary, type CloudinaryUploadResult } from "../lib/cloudinary";

const apply = process.argv.includes("--apply");
const db = new PrismaClient();

function decode(uri: string) {
  const match = /^data:([^;,]+)(;base64)?,([\s\S]*)$/.exec(uri);
  if (!match) throw new Error("Not a data URI");
  const [, mimeType, base64, payload] = match;
  return { mimeType, buffer: base64 ? Buffer.from(payload, "base64") : Buffer.from(decodeURIComponent(payload)) };
}

async function main() {
  const media = (await db.mediaImage.findMany()).filter((m) => m.url.startsWith("data:"));
  const events = (await db.event.findMany({ select: { id: true, title: true, images: true, coverImage: true } })).filter(
    (e) => e.coverImage?.startsWith("data:") || e.images.some((u) => u.startsWith("data:"))
  );
  const uris = new Set<string>([
    ...media.map((m) => m.url),
    ...events.flatMap((e) => [...e.images, e.coverImage ?? ""]).filter((u) => u.startsWith("data:")),
  ]);
  const totalKb = Math.round([...uris].reduce((n, u) => n + (u.length * 3) / 4, 0) / 1024);
  console.log(`${uris.size} distinct images (${totalKb} KB) in ${media.length} library rows and ${events.length} events.`);
  if (!apply) {
    console.log("Dry run. Re-run with --apply to upload and update.");
    return;
  }
  if (uris.size === 0) return;

  mkdirSync(".data-backups", { recursive: true });
  const backup = `.data-backups/images-before-cloudinary-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(backup, JSON.stringify({ media, events }, null, 2));
  console.log("Backup written to", backup);

  const uploaded = new Map<string, CloudinaryUploadResult>();
  for (const uri of uris) {
    const { mimeType, buffer } = decode(uri);
    const row = media.find((m) => m.url === uri);
    const result = await uploadToCloudinary(buffer, {
      folder: "ngo_images",
      mimeType,
      tags: [(row?.category ?? "events").toLowerCase(), "ngo"],
      context: { category: row?.category ?? "EVENTS", title: encodeURIComponent(row?.title ?? "Event image") },
    });
    uploaded.set(uri, result);
    console.log("Uploaded", row?.title ?? "event image", "->", result.secure_url);
  }

  for (const row of media) {
    const r = uploaded.get(row.url)!;
    await db.mediaImage.update({
      where: { id: row.id },
      data: { url: r.secure_url, publicId: r.public_id, format: r.format, bytes: r.bytes, width: r.width, height: r.height },
    });
  }
  for (const e of events) {
    const swap = (u: string) => uploaded.get(u)?.secure_url ?? u;
    await db.event.update({
      where: { id: e.id },
      data: { images: e.images.map(swap), coverImage: e.coverImage ? swap(e.coverImage) : e.coverImage },
    });
  }
  console.log(`Updated ${media.length} library rows and ${events.length} events.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
