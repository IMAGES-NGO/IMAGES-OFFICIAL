import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { deleteFromCloudinary } from "@/lib/cloudinary";
import fs from "node:fs/promises";
import path from "node:path";

export const dynamic = "force-dynamic";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string | string[] }> }
) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized. Please sign in to delete images." },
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
    const { id } = await params;
    const fullId = Array.isArray(id) ? id.join("/") : id;
    let publicId = fullId;
    let existingImageId: string | null = null;

    // Look up database record first when DATABASE_URL is configured.
    if (process.env.DATABASE_URL?.trim()) {
      let existingImage;
      try {
        existingImage = await db.mediaImage.findUnique({
          where: { id: fullId },
        });
      } catch (dbErr) {
        console.error("Database image lookup failed:", dbErr);
        return NextResponse.json(
          { error: "Failed to look up image. Please try again." },
          { status: 500 }
        );
      }

      if (existingImage) {
        const inUse = await db.event.count({
          where: { OR: [{ coverImage: existingImage.url }, { images: { has: existingImage.url } }] },
        });
        if (inUse > 0) {
          return NextResponse.json(
            { error: `This image is used by ${inUse} event${inUse === 1 ? "" : "s"}. Remove it from them first.` },
            { status: 409 }
          );
        }
        publicId = existingImage.publicId;
        existingImageId = existingImage.id;
      } else if (UUID_REGEX.test(fullId)) {
        // Avoid forwarding a missing database UUID as a Cloudinary public ID.
        return NextResponse.json({ error: "Image not found." }, { status: 404 });
      }
    }

    // Delete backing asset before removing the DB record so failures leave state retryable.
    if (publicId.startsWith("local_")) {
      try {
        const fileName = path.basename(publicId.replace("local_", ""));
        const filePath = path.join(process.cwd(), "public", "uploads", fileName);
        await fs.unlink(filePath);
      } catch (fsErr) {
        const code = (fsErr as NodeJS.ErrnoException)?.code;
        if (code !== "ENOENT") {
          console.error("Failed to delete local image file:", fsErr);
          return NextResponse.json(
            { error: "Failed to delete local image file." },
            { status: 500 }
          );
        }
      }
    } else if (!publicId.startsWith("data_")) {
      try {
        const result = (await deleteFromCloudinary(publicId)) as { result?: string } | undefined;
        if (result?.result && result.result !== "ok" && result.result !== "not found") {
          console.error("Unexpected Cloudinary delete response:", result);
          return NextResponse.json(
            { error: "Failed to delete image from Cloudinary." },
            { status: 502 }
          );
        }
      } catch (cloudinaryError) {
        console.error("Cloudinary delete failed:", cloudinaryError);
        return NextResponse.json(
          { error: "Failed to delete image from Cloudinary. Please try again." },
          { status: 502 }
        );
      }
    }

    if (existingImageId) {
      await db.mediaImage.delete({ where: { id: existingImageId } });
    }

    return NextResponse.json({ success: true, message: "Image deleted successfully." });
  } catch (error) {
    console.error("Failed to delete image:", error);
    const message = error instanceof Error ? error.message : "Failed to delete image";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
