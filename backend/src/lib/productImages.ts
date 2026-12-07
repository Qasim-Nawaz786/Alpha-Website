const MAX_IMAGES = 4;

export const PLACEHOLDER_PRODUCT_IMAGE =
  "https://placehold.co/800x800/png?text=Product";

export function maxProductImages() {
  return MAX_IMAGES;
}

/** Prefer saved gallery; fall back to legacy single imageUrl. */
export function productGallery(product: {
  imageUrl: string;
  imageUrls?: string[] | null;
}): string[] {
  const fromGallery = (product.imageUrls || []).map((u) => u.trim()).filter(Boolean);
  if (fromGallery.length) return fromGallery.slice(0, MAX_IMAGES);
  const cover = product.imageUrl?.trim();
  return cover ? [cover] : [];
}

export function syncProductImages(urls: string[]) {
  const cleaned = urls.map((u) => u.trim()).filter(Boolean).slice(0, MAX_IMAGES);
  if (!cleaned.length) {
    throw new Error("At least one product image is required");
  }
  return {
    imageUrls: cleaned,
    imageUrl: cleaned[0],
  };
}
