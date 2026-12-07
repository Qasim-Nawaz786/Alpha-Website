"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { adminApi, formatPrice, productImageList } from "@/lib/api";
import { CATEGORY_ORDER } from "@/lib/productSort";

type ProductRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  price: number;
  category: string;
  imageUrl: string;
  imageUrls?: string[];
  inStock: boolean;
  updatedAt: string;
};

type CreateDraft = {
  name: string;
  description: string;
  price: string;
  category: string;
  featured: boolean;
  inStock: boolean;
};

const emptyCreateDraft = (): CreateDraft => ({
  name: "",
  description: "",
  price: "",
  category: CATEGORY_ORDER[0] || "Peptides",
  featured: false,
  inStock: true,
});

function normalizePriceInput(value: string) {
  const cleaned = value.replace(/[^0-9.]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

export default function DashboardProductsPage() {
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});
  const [descriptionDrafts, setDescriptionDrafts] = useState<
    Record<string, string>
  >({});
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [createDraft, setCreateDraft] = useState<CreateDraft>(emptyCreateDraft);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const loadProducts = useCallback(() => {
    setLoading(true);
    adminApi<{ products: ProductRow[] }>("/api/admin/products")
      .then((data) => {
        setProducts(data.products);
        setPriceDrafts(
          Object.fromEntries(data.products.map((p) => [p.id, String(p.price)]))
        );
        setNameDrafts(
          Object.fromEntries(data.products.map((p) => [p.id, p.name]))
        );
        setDescriptionDrafts(
          Object.fromEntries(
            data.products.map((p) => [p.id, p.description || ""])
          )
        );
        setError("");
        setRowError({});
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Failed to load products")
      )
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const categories = useMemo(() => {
    const set = new Set([
      ...(CATEGORY_ORDER as readonly string[]),
      ...products.map((p) => p.category),
    ]);
    return Array.from(set);
  }, [products]);

  const createCategoryOptions = useMemo(() => {
    const set = new Set([
      ...(CATEGORY_ORDER as readonly string[]),
      ...products.map((p) => p.category),
    ]);
    return Array.from(set);
  }, [products]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q)
    );
  }, [products, filter]);

  function markSaved(productId: string) {
    setSavedId(productId);
    window.setTimeout(() => {
      setSavedId((id) => (id === productId ? null : id));
    }, 1600);
  }

  async function patchProduct(
    product: ProductRow,
    body: {
      name?: string;
      description?: string;
      price?: number;
      inStock?: boolean;
    },
    failMessage: string
  ) {
    setSavingId(product.id);
    setRowError((prev) => {
      const copy = { ...prev };
      delete copy[product.id];
      return copy;
    });

    try {
      const data = await adminApi<{ product: ProductRow }>(
        `/api/admin/products/${product.id}`,
        {
          method: "PATCH",
          body: JSON.stringify(body),
        }
      );
      setProducts((prev) =>
        prev.map((p) => (p.id === product.id ? { ...p, ...data.product } : p))
      );
      setPriceDrafts((prev) => ({
        ...prev,
        [product.id]: String(data.product.price),
      }));
      setNameDrafts((prev) => ({
        ...prev,
        [product.id]: data.product.name,
      }));
      setDescriptionDrafts((prev) => ({
        ...prev,
        [product.id]: data.product.description || "",
      }));
      markSaved(product.id);
    } catch (err) {
      setRowError((prev) => ({
        ...prev,
        [product.id]: err instanceof Error ? err.message : failMessage,
      }));
    } finally {
      setSavingId(null);
    }
  }

  async function savePrice(product: ProductRow) {
    const next = normalizePriceInput(priceDrafts[product.id] ?? "");
    if (next === null) {
      setRowError((prev) => ({
        ...prev,
        [product.id]: "Enter a valid price",
      }));
      return;
    }

    if (next === product.price) {
      setPriceDrafts((prev) => ({ ...prev, [product.id]: String(product.price) }));
      setRowError((prev) => {
        const copy = { ...prev };
        delete copy[product.id];
        return copy;
      });
      return;
    }

    await patchProduct(product, { price: next }, "Could not save price");
  }

  async function saveName(product: ProductRow) {
    const next = (nameDrafts[product.id] ?? "").trim();
    if (!next) {
      setRowError((prev) => ({
        ...prev,
        [product.id]: "Name cannot be empty",
      }));
      return;
    }
    if (next === product.name) {
      setNameDrafts((prev) => ({ ...prev, [product.id]: product.name }));
      setRowError((prev) => {
        const copy = { ...prev };
        delete copy[product.id];
        return copy;
      });
      return;
    }
    await patchProduct(product, { name: next }, "Could not save name");
  }

  async function saveDescription(product: ProductRow) {
    const next = (descriptionDrafts[product.id] ?? "").trim();
    if (!next) {
      setRowError((prev) => ({
        ...prev,
        [product.id]: "Description cannot be empty",
      }));
      return;
    }
    if (next === (product.description || "").trim()) {
      setDescriptionDrafts((prev) => ({
        ...prev,
        [product.id]: product.description || "",
      }));
      setRowError((prev) => {
        const copy = { ...prev };
        delete copy[product.id];
        return copy;
      });
      return;
    }
    await patchProduct(
      product,
      { description: next },
      "Could not save description"
    );
  }

  async function uploadImage(product: ProductRow, file: File) {
    const gallery = productImageList(product);
    if (gallery.length >= 4) {
      setRowError((prev) => ({
        ...prev,
        [product.id]: "Maximum 4 images per product",
      }));
      return;
    }

    setSavingId(product.id);
    setRowError((prev) => {
      const copy = { ...prev };
      delete copy[product.id];
      return copy;
    });

    try {
      const form = new FormData();
      form.append("image", file);
      const data = await adminApi<{ product: ProductRow }>(
        `/api/admin/products/${product.id}/images`,
        { method: "POST", body: form }
      );
      setProducts((prev) =>
        prev.map((p) => (p.id === product.id ? { ...p, ...data.product } : p))
      );
      markSaved(product.id);
    } catch (err) {
      setRowError((prev) => ({
        ...prev,
        [product.id]:
          err instanceof Error ? err.message : "Could not upload image",
      }));
    } finally {
      setSavingId(null);
      const input = fileInputRefs.current[product.id];
      if (input) input.value = "";
    }
  }

  async function createProduct(e: React.FormEvent) {
    e.preventDefault();
    const name = createDraft.name.trim();
    const description = createDraft.description.trim();
    const price = normalizePriceInput(createDraft.price);
    const category = createDraft.category.trim();

    if (!name || !description || price === null || !category) {
      setCreateError("Name, description, price, and category are required.");
      return;
    }

    setCreating(true);
    setCreateError("");
    try {
      const data = await adminApi<{ product: ProductRow }>("/api/admin/products", {
        method: "POST",
        body: JSON.stringify({
          name,
          description,
          price,
          category,
          featured: createDraft.featured,
          inStock: createDraft.inStock,
        }),
      });
      setProducts((prev) => [data.product, ...prev]);
      setPriceDrafts((prev) => ({
        ...prev,
        [data.product.id]: String(data.product.price),
      }));
      setNameDrafts((prev) => ({
        ...prev,
        [data.product.id]: data.product.name,
      }));
      setDescriptionDrafts((prev) => ({
        ...prev,
        [data.product.id]: data.product.description || "",
      }));
      setCreateDraft(emptyCreateDraft());
      setShowCreate(false);
      setExpandedId(data.product.id);
      markSaved(data.product.id);
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : "Could not create product"
      );
    } finally {
      setCreating(false);
    }
  }

  async function deleteProduct(product: ProductRow) {
    const ok = window.confirm(
      `Delete "${product.name}"? This cannot be undone.`
    );
    if (!ok) return;

    setSavingId(product.id);
    setRowError((prev) => {
      const copy = { ...prev };
      delete copy[product.id];
      return copy;
    });

    try {
      await adminApi<{ ok: boolean }>(`/api/admin/products/${product.id}`, {
        method: "DELETE",
      });
      setProducts((prev) => prev.filter((p) => p.id !== product.id));
      setPriceDrafts((prev) => {
        const copy = { ...prev };
        delete copy[product.id];
        return copy;
      });
      setNameDrafts((prev) => {
        const copy = { ...prev };
        delete copy[product.id];
        return copy;
      });
      setDescriptionDrafts((prev) => {
        const copy = { ...prev };
        delete copy[product.id];
        return copy;
      });
      if (expandedId === product.id) setExpandedId(null);
    } catch (err) {
      setRowError((prev) => ({
        ...prev,
        [product.id]:
          err instanceof Error ? err.message : "Could not delete product",
      }));
    } finally {
      setSavingId(null);
    }
  }

  async function deleteImage(product: ProductRow, index: number) {
    const gallery = productImageList(product);
    if (gallery.length <= 1) {
      setRowError((prev) => ({
        ...prev,
        [product.id]: "At least one product image is required",
      }));
      return;
    }

    setSavingId(product.id);
    setRowError((prev) => {
      const copy = { ...prev };
      delete copy[product.id];
      return copy;
    });

    try {
      const data = await adminApi<{ product: ProductRow }>(
        `/api/admin/products/${product.id}/images`,
        {
          method: "DELETE",
          body: JSON.stringify({ index }),
        }
      );
      setProducts((prev) =>
        prev.map((p) => (p.id === product.id ? { ...p, ...data.product } : p))
      );
      markSaved(product.id);
    } catch (err) {
      setRowError((prev) => ({
        ...prev,
        [product.id]:
          err instanceof Error ? err.message : "Could not delete image",
      }));
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="eyebrow">Catalog</p>
          <h1 className="mt-2 text-2xl font-semibold text-[var(--navy)]">
            Products
          </h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Add products, edit names, prices, stock, and up to 4 images. Changes
            save to the database.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search products…"
            className="min-w-[220px] rounded-lg border border-[var(--line)] bg-white px-3 py-2 text-sm text-[var(--navy)] outline-none focus:border-[var(--accent)]"
          />
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={loadProducts}
          >
            Refresh
          </button>
          <button
            type="button"
            className="btn btn-dark btn-sm"
            onClick={() => {
              setShowCreate((open) => !open);
              setCreateError("");
            }}
          >
            {showCreate ? "Close form" : "Add product"}
          </button>
        </div>
      </div>

      {showCreate ? (
        <form
          onSubmit={createProduct}
          className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--line)] bg-white p-5 shadow-[var(--shadow-sm)]"
        >
          <div>
            <h2 className="text-lg font-semibold text-[var(--navy)]">
              New product
            </h2>
            <p className="mt-1 text-sm text-[var(--muted)]">
              Create the product first, then upload cover/gallery images below
              in the Images panel.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="label" htmlFor="create-name">
                Name
              </label>
              <input
                id="create-name"
                className="field"
                value={createDraft.name}
                onChange={(e) =>
                  setCreateDraft((d) => ({ ...d, name: e.target.value }))
                }
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="create-price">
                Price (USD)
              </label>
              <input
                id="create-price"
                className="field"
                type="number"
                min={0}
                step={0.01}
                inputMode="decimal"
                value={createDraft.price}
                onChange={(e) =>
                  setCreateDraft((d) => ({ ...d, price: e.target.value }))
                }
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="create-category">
                Category
              </label>
              <select
                id="create-category"
                className="field"
                value={createDraft.category}
                onChange={(e) =>
                  setCreateDraft((d) => ({ ...d, category: e.target.value }))
                }
              >
                {createCategoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-end gap-4 pb-1">
              <label className="flex items-center gap-2 text-sm text-[var(--navy)]">
                <input
                  type="checkbox"
                  checked={createDraft.inStock}
                  onChange={(e) =>
                    setCreateDraft((d) => ({ ...d, inStock: e.target.checked }))
                  }
                />
                In stock
              </label>
              <label className="flex items-center gap-2 text-sm text-[var(--navy)]">
                <input
                  type="checkbox"
                  checked={createDraft.featured}
                  onChange={(e) =>
                    setCreateDraft((d) => ({
                      ...d,
                      featured: e.target.checked,
                    }))
                  }
                />
                Featured
              </label>
            </div>
            <div className="md:col-span-2">
              <label className="label" htmlFor="create-description">
                Description
              </label>
              <textarea
                id="create-description"
                className="field min-h-[110px]"
                value={createDraft.description}
                onChange={(e) =>
                  setCreateDraft((d) => ({
                    ...d,
                    description: e.target.value,
                  }))
                }
                required
              />
            </div>
          </div>
          {createError ? (
            <p className="text-sm text-[var(--danger)]">{createError}</p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <button
              type="submit"
              className="btn btn-dark disabled:opacity-50"
              disabled={creating}
            >
              {creating ? "Creating…" : "Create product"}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                setShowCreate(false);
                setCreateDraft(emptyCreateDraft());
                setCreateError("");
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--line)] bg-white shadow-[var(--shadow-sm)]">
        {loading ? (
          <p className="p-6 text-sm text-[var(--muted)]">Loading products…</p>
        ) : error ? (
          <p className="p-6 text-sm text-[var(--danger)]">{error}</p>
        ) : filtered.length === 0 ? (
          <p className="p-6 text-sm text-[var(--muted)]">No products found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="dashboard-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Category</th>
                  <th>Current</th>
                  <th>New price (USD)</th>
                  <th>Stock</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((product) => {
                  const priceDirty =
                    normalizePriceInput(priceDrafts[product.id] ?? "") !==
                    product.price;
                  const nameDirty =
                    (nameDrafts[product.id] ?? "").trim() !== product.name;
                  const descriptionDirty =
                    (descriptionDrafts[product.id] ?? "").trim() !==
                    (product.description || "").trim();
                  const gallery = productImageList(product);
                  const expanded = expandedId === product.id;
                  return (
                    <Fragment key={product.id}>
                      <tr>
                        <td>
                          <div className="flex items-center gap-3">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={gallery[0] || product.imageUrl}
                              alt=""
                              className="h-10 w-10 rounded-md object-contain bg-[var(--surface)]"
                            />
                            <div className="min-w-[14rem]">
                              <input
                                type="text"
                                value={nameDrafts[product.id] ?? product.name}
                                onChange={(e) =>
                                  setNameDrafts((prev) => ({
                                    ...prev,
                                    [product.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    void saveName(product);
                                  }
                                }}
                                className="w-full rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5 text-sm font-medium text-[var(--navy)] outline-none focus:border-[var(--accent)]"
                              />
                              {!product.inStock ? (
                                <p className="mt-1 text-[11px] font-semibold tracking-wide text-[var(--danger)] uppercase">
                                  Sold out on storefront
                                </p>
                              ) : null}
                              <p className="mt-1 font-mono text-xs text-[var(--muted)]">
                                {product.slug}
                              </p>
                              <div className="mt-2 flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm disabled:opacity-50"
                                  disabled={savingId === product.id || !nameDirty}
                                  onClick={() => void saveName(product)}
                                >
                                  {savingId === product.id && nameDirty
                                    ? "Saving…"
                                    : "Save name"}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  onClick={() =>
                                    setExpandedId((id) =>
                                      id === product.id ? null : product.id
                                    )
                                  }
                                >
                                  {expanded
                                    ? "Hide details"
                                    : `Details & images (${gallery.length}/4)`}
                                </button>
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <span className="rounded-md bg-[var(--surface)] px-2 py-1 text-xs font-semibold text-[var(--navy)]">
                            {product.category}
                          </span>
                        </td>
                        <td className="font-semibold text-[var(--accent)]">
                          {formatPrice(product.price)}
                        </td>
                        <td>
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2">
                              <span className="text-sm text-[var(--muted)]">$</span>
                              <input
                                type="number"
                                min={0}
                                step={1}
                                inputMode="decimal"
                                value={priceDrafts[product.id] ?? ""}
                                onChange={(e) =>
                                  setPriceDrafts((prev) => ({
                                    ...prev,
                                    [product.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    void savePrice(product);
                                  }
                                }}
                                className="w-28 rounded-lg border border-[var(--line)] bg-white px-3 py-2 text-sm font-medium text-[var(--navy)] outline-none focus:border-[var(--accent)]"
                              />
                            </div>
                            {rowError[product.id] ? (
                              <p className="text-xs text-[var(--danger)]">
                                {rowError[product.id]}
                              </p>
                            ) : savedId === product.id ? (
                              <p className="text-xs font-medium text-emerald-600">
                                Saved — live on storefront
                              </p>
                            ) : null}
                          </div>
                        </td>
                        <td>
                          <button
                            type="button"
                            aria-pressed={!product.inStock}
                            className={`btn btn-sm disabled:opacity-50 ${
                              product.inStock
                                ? "btn-outline"
                                : "!border-[var(--danger)] !bg-[var(--danger)] !text-white hover:!opacity-90"
                            }`}
                            disabled={savingId === product.id}
                            onClick={() =>
                              void patchProduct(
                                product,
                                { inStock: !product.inStock },
                                "Could not update stock"
                              )
                            }
                          >
                            Sold out
                          </button>
                        </td>
                        <td>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              className="btn btn-outline btn-sm disabled:opacity-50"
                              disabled={savingId === product.id || !priceDirty}
                              onClick={() => void savePrice(product)}
                            >
                              {savingId === product.id && priceDirty
                                ? "Saving…"
                                : "Save"}
                            </button>
                            <button
                              type="button"
                              title="Delete product"
                              aria-label={`Delete ${product.name}`}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--line)] text-[var(--danger)] transition hover:border-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_10%,white)] disabled:opacity-50"
                              disabled={savingId === product.id}
                              onClick={() => void deleteProduct(product)}
                            >
                              <svg
                                className="h-4 w-4"
                                viewBox="0 0 24 24"
                                fill="none"
                                aria-hidden="true"
                              >
                                <path
                                  d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"
                                  stroke="currentColor"
                                  strokeWidth="1.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            </button>
                          </div>
                        </td>
                      </tr>
                      {expanded ? (
                        <tr>
                          <td colSpan={6} className="!bg-[var(--surface)]">
                            <div className="space-y-4 p-4">
                              <div className="space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <label
                                    className="text-sm font-medium text-[var(--navy)]"
                                    htmlFor={`desc-${product.id}`}
                                  >
                                    Description
                                  </label>
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm disabled:opacity-50"
                                    disabled={
                                      savingId === product.id ||
                                      !descriptionDirty
                                    }
                                    onClick={() => void saveDescription(product)}
                                  >
                                    {savingId === product.id && descriptionDirty
                                      ? "Saving…"
                                      : "Save description"}
                                  </button>
                                </div>
                                <textarea
                                  id={`desc-${product.id}`}
                                  value={
                                    descriptionDrafts[product.id] ??
                                    product.description ??
                                    ""
                                  }
                                  onChange={(e) =>
                                    setDescriptionDrafts((prev) => ({
                                      ...prev,
                                      [product.id]: e.target.value,
                                    }))
                                  }
                                  className="min-h-[100px] w-full rounded-lg border border-[var(--line)] bg-white px-3 py-2 text-sm text-[var(--navy)] outline-none focus:border-[var(--accent)]"
                                  placeholder="Product description shown under the price on the product page"
                                />
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <p className="text-sm font-medium text-[var(--navy)]">
                                  Gallery ({gallery.length}/4)
                                </p>
                                <div>
                                  <input
                                    ref={(el) => {
                                      fileInputRefs.current[product.id] = el;
                                    }}
                                    type="file"
                                    accept="image/jpeg,image/png,image/webp,image/gif"
                                    className="hidden"
                                    onChange={(e) => {
                                      const file = e.target.files?.[0];
                                      if (file) void uploadImage(product, file);
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="btn btn-dark btn-sm disabled:opacity-50"
                                    disabled={
                                      savingId === product.id ||
                                      gallery.length >= 4
                                    }
                                    onClick={() =>
                                      fileInputRefs.current[product.id]?.click()
                                    }
                                  >
                                    {savingId === product.id
                                      ? "Working…"
                                      : "Upload image"}
                                  </button>
                                </div>
                              </div>
                              <div className="flex flex-wrap gap-3">
                                {gallery.map((url, index) => (
                                  <div
                                    key={`${product.id}-${url}-${index}`}
                                    className="relative w-28 overflow-hidden rounded-lg border border-[var(--line)] bg-white"
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={url}
                                      alt=""
                                      className="aspect-square w-full object-contain p-2"
                                    />
                                    <div className="border-t border-[var(--line)] px-2 py-1.5">
                                      <p className="text-[10px] font-semibold tracking-wide text-[var(--muted)] uppercase">
                                        {index === 0 ? "Cover" : `Image ${index + 1}`}
                                      </p>
                                      <button
                                        type="button"
                                        className="mt-1 text-xs font-semibold text-[var(--danger)] disabled:opacity-40"
                                        disabled={
                                          savingId === product.id ||
                                          gallery.length <= 1
                                        }
                                        onClick={() =>
                                          void deleteImage(product, index)
                                        }
                                      >
                                        Delete
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                              <p className="text-xs text-[var(--muted)]">
                                JPEG, PNG, WebP, or GIF up to 5MB. Cloudinary must
                                be configured on the API for uploads.
                              </p>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {!loading && !error && products.length > 0 ? (
        <p className="text-sm text-[var(--muted)]">
          Showing {filtered.length} of {products.length} products
          {categories.length ? ` · ${categories.length} categories` : ""}.
        </p>
      ) : null}
    </div>
  );
}
