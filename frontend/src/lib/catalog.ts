import { api, productImageList, type Product } from "@/lib/api";
import { sortProductsByDose } from "@/lib/productSort";

type ProductRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  price: number;
  compareAt: number | null;
  imageUrl: string;
  imageUrls?: string[] | null;
  category: string;
  featured: boolean;
  inStock: boolean;
};

function mapProduct(row: ProductRow): Product {
  const imageUrls = productImageList(row);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    price: row.price,
    compareAt: row.compareAt,
    imageUrl: imageUrls[0] || row.imageUrl,
    imageUrls,
    category: row.category,
    featured: row.featured,
    inStock: row.inStock !== false,
  };
}

export type CatalogQuery = {
  featured?: boolean;
  category?: string;
  search?: string;
  sort?: string;
};

async function listFromApi(query: CatalogQuery): Promise<Product[]> {
  const params = new URLSearchParams();
  if (query.featured) params.set("featured", "true");
  if (query.category) params.set("category", query.category);
  if (query.search?.trim()) params.set("search", query.search.trim());
  if (query.sort) params.set("sort", query.sort);
  const qs = params.toString();
  const data = await api<{ products: ProductRow[] }>(
    `/api/products${qs ? `?${qs}` : ""}`
  );
  const products = data.products.map(mapProduct);
  if (
    !query.sort ||
    query.sort === "default" ||
    !["price-asc", "price-desc", "latest", "name"].includes(query.sort)
  ) {
    return sortProductsByDose(products);
  }
  return products;
}

async function getFromApi(
  slug: string
): Promise<{ product: Product; related: Product[] } | null> {
  try {
    const data = await api<{ product: ProductRow; related: ProductRow[] }>(
      `/api/products/${encodeURIComponent(slug)}`
    );
    return {
      product: mapProduct(data.product),
      related: sortProductsByDose(data.related.map(mapProduct)).slice(0, 4),
    };
  } catch {
    return null;
  }
}

/** Catalog reads go through the API (local backend or Render). */
export async function listProducts(query: CatalogQuery = {}): Promise<Product[]> {
  return listFromApi(query);
}

export async function getProductBySlug(
  slug: string
): Promise<{ product: Product; related: Product[] } | null> {
  return getFromApi(slug);
}
