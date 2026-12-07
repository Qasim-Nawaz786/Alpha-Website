import { v2 as cloudinary } from "cloudinary";

const MAX_BYTES = 5 * 1024 * 1024;

function configured() {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
      process.env.CLOUDINARY_API_KEY?.trim() &&
      process.env.CLOUDINARY_API_SECRET?.trim()
  );
}

export function assertCloudinaryConfigured() {
  if (!configured()) {
    throw new Error(
      "Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET."
    );
  }
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

export function isAllowedImageMime(mime: string) {
  return /^image\/(jpeg|png|webp|gif)$/i.test(mime);
}

export function maxImageBytes() {
  return MAX_BYTES;
}

export function uploadProductImage(
  buffer: Buffer,
  filename: string
): Promise<{ url: string; publicId: string }> {
  assertCloudinaryConfigured();
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "alpha-polymers/products",
        resource_type: "image",
        filename_override: filename.replace(/\.[^.]+$/, "").slice(0, 80) || undefined,
        use_filename: true,
        unique_filename: true,
      },
      (err, result) => {
        if (err || !result?.secure_url || !result.public_id) {
          const detail =
            err && typeof err === "object" && "message" in err
              ? String((err as { message?: string }).message || "")
              : "";
          if (/invalid signature/i.test(detail)) {
            reject(
              new Error(
                "Cloudinary rejected the upload (Invalid Signature). Check CLOUDINARY_API_SECRET in backend/.env — it must be different from the API key. Then restart the backend."
              )
            );
            return;
          }
          reject(
            detail
              ? new Error(detail)
              : new Error("Cloudinary upload failed")
          );
          return;
        }
        resolve({ url: result.secure_url, publicId: result.public_id });
      }
    );
    stream.end(buffer);
  });
}

function publicIdFromCloudinaryUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.includes("cloudinary.com")) return null;
    const parts = parsed.pathname.split("/").filter(Boolean);
    const uploadIdx = parts.indexOf("upload");
    if (uploadIdx < 0) return null;
    let rest = parts.slice(uploadIdx + 1);
    if (rest[0] && /^v\d+$/i.test(rest[0])) rest = rest.slice(1);
    if (!rest.length) return null;
    return rest.join("/").replace(/\.[^.]+$/, "");
  } catch {
    return null;
  }
}

/** Best-effort delete; ignores local /products/... paths and missing assets. */
export async function destroyCloudinaryUrl(url: string) {
  const publicId = publicIdFromCloudinaryUrl(url);
  if (!publicId || !configured()) return;
  try {
    assertCloudinaryConfigured();
    await cloudinary.uploader.destroy(publicId, { resource_type: "image" });
  } catch (err) {
    console.warn("Cloudinary destroy skipped:", err);
  }
}
