import Image, { type ImageProps } from "next/image";

/**
 * next/image that only resizes our own and Cloudinary files. Admins can paste links
 * from any site, and those load straight from the source, so the server cannot be
 * used to fetch and resize arbitrary URLs. Keep in step with next.config.ts.
 */
export default function SafeImage({ src, alt, ...props }: ImageProps) {
  const external =
    typeof src === "string" && !src.startsWith("/") && !src.startsWith("https://res.cloudinary.com/");
  return <Image src={src} alt={alt} unoptimized={external} {...props} />;
}
