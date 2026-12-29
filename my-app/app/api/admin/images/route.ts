import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { configureCloudinary, uploadToCloudinary } from "@/lib/cloudinary";
import { devFallbacksEnabled } from "@/lib/dev-fallback";
import fs from "node:fs/promises";
import path from "node:path";

export const dynamic = "force-dynamic";

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
/** Largest data URI string kept inside the database when Cloudinary refuses an upload (matches events API 1MB string guard). */
const DATABASE_FALLBACK_MAX_CHARS = 1024 * 1024;
// No SVG: it can carry scripts, and the image optimizer refuses it anyway.
const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

function detectImageMimeType(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  const gifHeader = buffer.subarray(0, 6).toString("ascii");
  if (gifHeader === "GIF87a" || gifHeader === "GIF89a") return "image/gif";
  return null;
}

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized. Please sign in to access media." },
      { status: 401 }
    );
  }

  if (session.user?.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Forbidden. Administrator access required." },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(request.url);
  const category = searchParams.get("category");

  try {
    if (!process.env.DATABASE_URL || !process.env.DATABASE_URL.trim()) {
      throw new Error("DATABASE_URL is not configured.");
    }

    const images = await db.mediaImage.findMany({
      where: category && category !== "ALL" ? { category } : undefined,
      orderBy: { createdAt: "desc" },
    });

    // Database query succeeded - return database records
    return NextResponse.json({
      images: images.map((img) => ({ ...img, isFromDatabase: true })),
      databaseConnected: true,
    });
  } catch (error) {
    console.warn("Database query failed (DATABASE_URL may not be configured yet):", error);
  }

  // Fallback: Query Cloudinary directly so uploaded images are visible even without DB
  try {
    const { cloudinary } = configureCloudinary();
    const result = await cloudinary.api.resources({
      type: "upload",
      prefix: "ngo_images",
      tags: true,
      context: true,
      max_results: 50,
    });

    let fallbackImages = (result.resources || []).map((res: {
      public_id: string;
      secure_url: string;
      format: string;
      bytes: number;
      width: number;
      height: number;
      created_at: string;
      tags?: string[];
      context?: { custom?: { category?: string; title?: string } };
    }) => {
      const cleanTitle = res.context?.custom?.title
        ? decodeURIComponent(res.context.custom.title)
        : res.public_id.replace(/^ngo_images\//, "").replace(/[-_]/g, " ");

      const tagCategory = (res.tags || []).find((t: string) =>
        ["general", "highlights", "events", "about"].includes(t.toLowerCase())
      );
      const cat =
        res.context?.custom?.category || (tagCategory ? tagCategory.toUpperCase() : "GENERAL");

      return {
        id: res.public_id,
        title: cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1),
        url: res.secure_url,
        publicId: res.public_id,
        category: cat,
        format: res.format,
        bytes: res.bytes,
        width: res.width,
        height: res.height,
        createdAt: res.created_at,
        isFromDatabase: false,
      };
    });

    // Apply category filtering in fallback mode
    if (category && category !== "ALL") {
      fallbackImages = fallbackImages.filter(
        (img: { category: string }) => img.category.toUpperCase() === category.toUpperCase()
      );
    }

    return NextResponse.json({ images: fallbackImages, databaseConnected: false });
  } catch (cloudinaryErr) {
    console.warn("Cloudinary direct fetch error:", cloudinaryErr);
    return NextResponse.json({ images: [], databaseConnected: false });
  }
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized. Please sign in to upload images." },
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
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    const title = (formData.get("title") as string)?.trim() || "Untitled Image";
    const category = (formData.get("category") as string)?.trim().toUpperCase() || "GENERAL";

    if (!file) {
      return NextResponse.json({ error: "No image file provided." }, { status: 400 });
    }

    if (!ALLOWED_MIME_TYPES.includes(file.type)) {
      return NextResponse.json(
        { error: "Invalid file type. Supported types: JPG, PNG, WEBP, GIF." },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: `File exceeds maximum size limit of ${Math.round(MAX_FILE_SIZE / (1024 * 1024))}MB.` },
        { status: 413 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const detectedMime = detectImageMimeType(buffer);
    if (!detectedMime || !ALLOWED_MIME_TYPES.includes(detectedMime)) {
      return NextResponse.json(
        { error: "Invalid image file contents. Supported types: JPG, PNG, WEBP, GIF." },
        { status: 400 }
      );
    }

    const { cloudName, apiKey, apiSecret } = configureCloudinary();
    const hasCredentials = Boolean(
      cloudName &&
      cloudName !== "your_cloud_name" &&
      apiKey &&
      apiSecret
    );

    let uploadResult: {
      secure_url: string;
      public_id: string;
      format: string;
      bytes: number;
      width: number;
      height: number;
    } | null = null;

    let cloudinaryError = "Cloudinary is not configured.";

    // 1. Primary: Upload to Cloudinary if credentials are configured
    if (hasCredentials) {
      try {
        uploadResult = await uploadToCloudinary(buffer, {
          folder: "ngo_images",
          tags: [category.toLowerCase(), "ngo"],
          context: { category, title: encodeURIComponent(title) },
          mimeType: file.type,
        });
      } catch (cloudErr) {
        console.warn("Cloudinary upload rejected or failed:", cloudErr);
        const message = cloudErr instanceof Error ? cloudErr.message : "";
        cloudinaryError =
          /missing permissions/i.test(message) || /\b403\b|forbidden/i.test(message)
            ? "Cloudinary rejected the upload (403 Forbidden). Check that the API key has upload rights and the account credentials are valid (Settings, API Keys)."
            : message || "Cloudinary rejected the upload.";
      }
    }

    let warning: string | undefined;

    // 2. Live site: a server's disk is wiped or never served, so as a stopgap keep small
    // images inside the database and tell the admin. scripts/migrate-images-to-cloudinary.ts
    // moves them to Cloudinary once uploads work again.
    if (!uploadResult && !devFallbacksEnabled) {
      const dataUri = `data:${file.type};base64,${buffer.toString("base64")}`;
      if (dataUri.length > DATABASE_FALLBACK_MAX_CHARS) {
        return NextResponse.json({ error: `Image upload failed. ${cloudinaryError}` }, { status: 502 });
      }
      const ext = file.type.split("/")[1] || "jpg";
      uploadResult = {
        secure_url: dataUri,
        public_id: `data_${Date.now()}`,
        format: ext,
        bytes: file.size,
        width: 0,
        height: 0,
      };
      warning = `Saved, but only as a stopgap inside the database. ${cloudinaryError}`;
    }

    // 3. Development: keep working without Cloudinary
    if (!uploadResult) {
      const parts = file.name.split(".");
      const ext = (parts.length > 1 ? parts.pop() : "png") || "png";
      const baseName = parts.join(".");
      const safeBaseName = baseName.replace(/[^a-zA-Z0-9_-]/g, "_");
      const fileName = `${Date.now()}-${safeBaseName}.${ext}`;

      try {
        const uploadsDir = path.join(process.cwd(), "public", "uploads");
        await fs.mkdir(uploadsDir, { recursive: true });
        const filePath = path.join(uploadsDir, fileName);
        await fs.writeFile(filePath, buffer);

        uploadResult = {
          secure_url: `/uploads/${fileName}`,
          public_id: `local_${fileName}`,
          format: ext,
          bytes: file.size,
          width: 1200,
          height: 800,
        };
      } catch (fsErr) {
        console.warn("Filesystem write fallback failed:", fsErr);
        if (buffer.length <= 500 * 1024) {
          uploadResult = {
            secure_url: `data:${file.type};base64,${buffer.toString("base64")}`,
            public_id: `data_${Date.now()}`,
            format: ext,
            bytes: file.size,
            width: 1200,
            height: 800,
          };
        } else {
          return NextResponse.json(
            {
              error:
                "Image storage is currently unavailable and file is too large for memory fallback. Please check Cloudinary configuration or storage permissions.",
            },
            { status: 500 }
          );
        }
      }
    }

    if (!uploadResult) {
      return NextResponse.json(
        { error: "Failed to upload or process image." },
        { status: 500 }
      );
    }

    // Save metadata to Prisma database (with fallback for testing before DB is provisioned)
    let savedImage;
    let isFromDatabase = false;
    try {
      if (!process.env.DATABASE_URL || !process.env.DATABASE_URL.trim()) {
        throw new Error("DATABASE_URL is not configured.");
      }

      savedImage = await db.mediaImage.create({
        data: {
          title,
          url: uploadResult.secure_url,
          publicId: uploadResult.public_id,
          category,
          format: uploadResult.format,
          bytes: uploadResult.bytes,
          width: uploadResult.width,
          height: uploadResult.height,
        },
      });
      isFromDatabase = true;
    } catch (dbErr) {
      console.warn("Database save skipped or failed (DATABASE_URL may not be active yet):", dbErr);
      // In production, don't report success for an image the media library won't remember.
      if (!devFallbacksEnabled) {
        return NextResponse.json({ error: "Image uploaded but could not be saved. Please try again." }, { status: 500 });
      }
      savedImage = {
        id: "temp-" + Date.now(),
        title,
        url: uploadResult.secure_url,
        publicId: uploadResult.public_id,
        category,
        format: uploadResult.format,
        bytes: uploadResult.bytes,
        width: uploadResult.width,
        height: uploadResult.height,
        createdAt: new Date().toISOString(),
      };
      isFromDatabase = false;
    }

    return NextResponse.json(
      {
        success: true,
        image: { ...savedImage, isFromDatabase },
        databaseConnected: isFromDatabase,
        warning,
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    console.error("Upload handler error:", error);
    const errObj = error as { message?: string; error?: { message?: string } };
    const message =
      errObj?.error?.message ||
      errObj?.message ||
      (error instanceof Error ? error.message : "Failed to upload image");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
