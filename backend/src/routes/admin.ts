import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { hashPassword, isStrongPassword, signAdminToken, verifyPassword } from "../lib/auth";
import {
  destroyCloudinaryUrl,
  isAllowedImageMime,
  maxImageBytes,
  uploadProductImage,
} from "../lib/cloudinary";
import { sendAdminSetPasswordEmail } from "../lib/mail";
import {
  PLACEHOLDER_PRODUCT_IMAGE,
  productGallery,
  syncProductImages,
} from "../lib/productImages";
import { requireAdmin, type AuthedRequest } from "../middleware/auth";
import { sortProductsByDose } from "../lib/productSort";
import { slugifyProductName } from "../lib/slugify";

const router = Router();

const productImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxImageBytes(), files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!isAllowedImageMime(file.mimetype)) {
      cb(new Error("Only JPEG, PNG, WebP, or GIF images are allowed"));
      return;
    }
    cb(null, true);
  },
});

const productAdminSelect = {
  id: true,
  slug: true,
  name: true,
  description: true,
  price: true,
  category: true,
  imageUrl: true,
  imageUrls: true,
  inStock: true,
  updatedAt: true,
} as const;

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
});

const setUserPasswordSchema = z.object({
  password: z.string().min(8).max(128),
  sendEmail: z.boolean().optional().default(true),
});

function frontendBaseUrl() {
  return (process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/$/, "");
}

router.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid login data" });
  }

  const email = parsed.data.email.toLowerCase().trim();
  const user = await prisma.user.findUnique({
    where: { email },
  });

  // Constant-style failure message — never reveal whether the email exists
  if (!user || user.role !== "admin") {
    return res.status(401).json({ error: "Invalid admin credentials" });
  }

  const ok = await verifyPassword(parsed.data.password, user.passwordHash);
  if (!ok) {
    return res.status(401).json({ error: "Invalid admin credentials" });
  }

  const token = signAdminToken({
    userId: user.id,
    email: user.email,
    role: "admin",
  });

  return res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
    },
  });
});

router.post("/logout", requireAdmin, async (_req, res) => {
  return res.json({ ok: true });
});

router.get("/me", requireAdmin, async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.userId },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      role: true,
    },
  });
  if (!user || user.role !== "admin") {
    return res.status(403).json({ error: "Admin access required" });
  }
  return res.json({ user });
});

router.get("/stats", requireAdmin, async (_req, res) => {
  const [users, orders, contacts, revenue] = await Promise.all([
    prisma.user.count({ where: { role: "customer" } }),
    prisma.order.count(),
    prisma.contactMessage.count(),
    prisma.order.aggregate({ _sum: { total: true } }),
  ]);

  return res.json({
    stats: {
      users,
      orders,
      contacts,
      revenue: revenue._sum.total || 0,
    },
  });
});

router.get("/users", requireAdmin, async (_req, res) => {
  const users = await prisma.user.findMany({
    where: { role: "customer" },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      role: true,
      createdAt: true,
      _count: { select: { orders: true, wishlist: true } },
    },
  });
  return res.json({ users });
});

router.get("/users/:id", requireAdmin, async (req, res) => {
  const id = String(req.params.id);
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      role: true,
      createdAt: true,
      updatedAt: true,
      orders: {
        orderBy: { createdAt: "desc" },
        include: { items: true },
      },
      wishlist: {
        include: {
          product: {
            select: { id: true, name: true, slug: true, price: true, imageUrl: true },
          },
        },
      },
    },
  });

  if (!user) {
    return res.status(404).json({ error: "User not found" });
  }

  return res.json({ user });
});

router.post("/users/:id/password", requireAdmin, async (req, res) => {
  const id = String(req.params.id);
  const parsed = setUserPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Enter a valid password (8+ characters)" });
  }

  if (!isStrongPassword(parsed.data.password)) {
    return res.status(400).json({
      error: "Password must be at least 8 characters and include letters and numbers",
    });
  }

  const user = await prisma.user.findUnique({ where: { id } });
  if (!user || user.role !== "customer") {
    return res.status(404).json({ error: "Customer not found" });
  }

  const passwordHash = await hashPassword(parsed.data.password);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash,
      // Invalidate any outstanding self-serve reset tokens
      passwordResetToken: null,
      passwordResetExpires: null,
    },
  });

  let emailed = false;
  let deliveryChannel: "resend" | "smtp" | "console" | null = null;

  if (parsed.data.sendEmail) {
    try {
      const result = await sendAdminSetPasswordEmail(
        user.email,
        user.firstName,
        parsed.data.password,
        `${frontendBaseUrl()}/login`
      );
      emailed = true;
      deliveryChannel = result.channel;
    } catch (err) {
      console.error("Admin set-password email failed:", err);
      return res.status(502).json({
        error: "Password was updated, but the email could not be sent. Share the password manually.",
        passwordUpdated: true,
        temporaryPassword: parsed.data.password,
      });
    }
  }

  return res.json({
    message: emailed
      ? "Password updated and emailed to the user."
      : "Password updated.",
    emailed,
    deliveryChannel,
    // Returned so admin can copy/send manually (especially when mail logs to console)
    temporaryPassword: parsed.data.password,
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
    },
  });
});

router.get("/orders", requireAdmin, async (_req, res) => {
  const orders = await prisma.order.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      items: true,
      user: {
        select: { id: true, email: true, firstName: true, lastName: true },
      },
    },
  });
  return res.json({ orders });
});

router.get("/orders/:id", requireAdmin, async (req, res) => {
  const id = String(req.params.id);
  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      items: true,
      user: {
        select: { id: true, email: true, firstName: true, lastName: true },
      },
    },
  });
  if (!order) {
    return res.status(404).json({ error: "Order not found" });
  }
  return res.json({ order });
});

router.get("/contacts", requireAdmin, async (_req, res) => {
  const contacts = await prisma.contactMessage.findMany({
    orderBy: { createdAt: "desc" },
  });
  return res.json({ contacts });
});

router.get("/products", requireAdmin, async (_req, res) => {
  const products = await prisma.product.findMany({
    select: productAdminSelect,
  });
  return res.json({
    products: sortProductsByDose(products).map((p) => ({
      ...p,
      imageUrls: productGallery(p),
    })),
  });
});

const productCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(5000),
  price: z.number().finite().min(0).max(1_000_000),
  category: z.string().trim().min(1).max(80),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers, and hyphens")
    .optional(),
  featured: z.boolean().optional().default(false),
  inStock: z.boolean().optional().default(true),
  compareAt: z.number().finite().min(0).max(1_000_000).nullable().optional(),
});

async function uniqueProductSlug(base: string) {
  const root = slugifyProductName(base) || `product-${Date.now()}`;
  let candidate = root;
  let n = 2;
  while (await prisma.product.findUnique({ where: { slug: candidate }, select: { id: true } })) {
    candidate = `${root}-${n}`.slice(0, 80);
    n += 1;
  }
  return candidate;
}

router.post("/products", requireAdmin, async (req, res) => {
  const parsed = productCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Enter a valid name, description, price, and category.",
    });
  }

  const name = parsed.data.name.trim();
  const requestedSlug = parsed.data.slug?.trim();
  let slug: string;
  if (requestedSlug) {
    const taken = await prisma.product.findUnique({
      where: { slug: requestedSlug },
      select: { id: true },
    });
    if (taken) {
      return res.status(409).json({ error: "That slug is already in use." });
    }
    slug = requestedSlug;
  } else {
    slug = await uniqueProductSlug(name);
  }

  const price = Math.round(parsed.data.price * 100) / 100;
  const compareAt =
    parsed.data.compareAt === null || parsed.data.compareAt === undefined
      ? null
      : Math.round(parsed.data.compareAt * 100) / 100;

  const product = await prisma.product.create({
    data: {
      name,
      slug,
      description: parsed.data.description.trim(),
      price,
      compareAt,
      category: parsed.data.category.trim(),
      featured: parsed.data.featured ?? false,
      inStock: parsed.data.inStock ?? true,
      imageUrl: PLACEHOLDER_PRODUCT_IMAGE,
      imageUrls: [PLACEHOLDER_PRODUCT_IMAGE],
    },
    select: productAdminSelect,
  });

  return res.status(201).json({
    product: { ...product, imageUrls: productGallery(product) },
  });
});

const productPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().min(1).max(5000).optional(),
    price: z.number().finite().min(0).max(1_000_000).optional(),
    inStock: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.description !== undefined ||
      data.price !== undefined ||
      data.inStock !== undefined
  );

router.patch("/products/:id", requireAdmin, async (req, res) => {
  const id = String(req.params.id);
  const parsed = productPatchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Enter a valid name, description, price, or stock status.",
    });
  }

  const existing = await prisma.product.findUnique({ where: { id } });
  if (!existing) {
    return res.status(404).json({ error: "Product not found" });
  }

  const data: {
    name?: string;
    description?: string;
    price?: number;
    inStock?: boolean;
  } = {};
  if (parsed.data.name !== undefined) {
    data.name = parsed.data.name.trim();
  }
  if (parsed.data.description !== undefined) {
    data.description = parsed.data.description.trim();
  }
  if (parsed.data.price !== undefined) {
    data.price = Math.round(parsed.data.price * 100) / 100;
  }
  if (parsed.data.inStock !== undefined) {
    data.inStock = parsed.data.inStock;
  }

  const product = await prisma.product.update({
    where: { id },
    data,
    select: productAdminSelect,
  });

  return res.json({
    product: { ...product, imageUrls: productGallery(product) },
  });
});

router.delete("/products/:id", requireAdmin, async (req, res) => {
  const id = String(req.params.id);
  const existing = await prisma.product.findUnique({
    where: { id },
    select: {
      id: true,
      imageUrl: true,
      imageUrls: true,
      _count: { select: { orderItems: true } },
    },
  });
  if (!existing) {
    return res.status(404).json({ error: "Product not found" });
  }
  if (existing._count.orderItems > 0) {
    return res.status(409).json({
      error:
        "This product is used in past orders, so it cannot be deleted. Mark it sold out instead.",
    });
  }

  const gallery = productGallery(existing);
  await prisma.product.delete({ where: { id } });
  for (const url of gallery) {
    void destroyCloudinaryUrl(url);
  }

  return res.json({ ok: true, id });
});

router.post(
  "/products/:id/images",
  requireAdmin,
  (req, res, next) => {
    productImageUpload.single("image")(req, res, (err: unknown) => {
      if (!err) return next();
      const message =
        err instanceof Error ? err.message : "Image upload failed";
      if (
        typeof err === "object" &&
        err &&
        "code" in err &&
        (err as { code?: string }).code === "LIMIT_FILE_SIZE"
      ) {
        return res.status(400).json({ error: "Image must be 5MB or smaller." });
      }
      return res.status(400).json({ error: message });
    });
  },
  async (req, res) => {
    const id = String(req.params.id);
    const file = req.file;
    if (!file?.buffer) {
      return res.status(400).json({ error: "Choose an image file to upload." });
    }

    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: "Product not found" });
    }

    const current = productGallery(existing);
    if (current.length >= 4) {
      return res.status(400).json({
        error: "This product already has 4 images. Delete one before uploading.",
      });
    }

    try {
      const uploaded = await uploadProductImage(file.buffer, file.originalname);
      const onlyPlaceholder =
        current.length === 1 && current[0] === PLACEHOLDER_PRODUCT_IMAGE;
      const nextUrls = onlyPlaceholder
        ? [uploaded.url]
        : [...current, uploaded.url];
      const synced = syncProductImages(nextUrls);
      const product = await prisma.product.update({
        where: { id },
        data: synced,
        select: productAdminSelect,
      });
      return res.status(201).json({
        product: { ...product, imageUrls: productGallery(product) },
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Image upload failed";
      const status = /Cloudinary is not configured/i.test(message) ? 503 : 500;
      return res.status(status).json({ error: message });
    }
  }
);

const deleteImageSchema = z
  .object({
    url: z.string().min(1).max(2048).optional(),
    index: z.number().int().min(0).max(3).optional(),
  })
  .refine((data) => data.url !== undefined || data.index !== undefined);

router.delete("/products/:id/images", requireAdmin, async (req, res) => {
  const id = String(req.params.id);
  const parsed = deleteImageSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Provide an image url or index to delete." });
  }

  const existing = await prisma.product.findUnique({ where: { id } });
  if (!existing) {
    return res.status(404).json({ error: "Product not found" });
  }

  const current = productGallery(existing);
  if (current.length <= 1) {
    return res.status(400).json({
      error: "At least one product image is required.",
    });
  }

  let removeIndex = -1;
  if (parsed.data.index !== undefined) {
    removeIndex = parsed.data.index;
  } else if (parsed.data.url) {
    removeIndex = current.findIndex((u) => u === parsed.data.url);
  }

  if (removeIndex < 0 || removeIndex >= current.length) {
    return res.status(404).json({ error: "Image not found on this product." });
  }

  const [removed] = current.splice(removeIndex, 1);
  const synced = syncProductImages(current);
  const product = await prisma.product.update({
    where: { id },
    data: synced,
    select: productAdminSelect,
  });

  if (removed) {
    void destroyCloudinaryUrl(removed);
  }

  return res.json({
    product: { ...product, imageUrls: productGallery(product) },
  });
});

const clearSchema = z.object({
  password: z.string().min(1).max(128),
  confirm: z.literal("DELETE"),
});

router.post("/clear", requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = clearSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Password and confirmation are required. Type DELETE to confirm.",
    });
  }

  const admin = await prisma.user.findUnique({
    where: { id: req.user!.userId },
  });
  if (!admin || admin.role !== "admin") {
    return res.status(403).json({ error: "Admin access required" });
  }

  const ok = await verifyPassword(parsed.data.password, admin.passwordHash);
  if (!ok) {
    return res.status(401).json({ error: "Incorrect admin password" });
  }

  await prisma.$transaction([
    prisma.orderItem.deleteMany({}),
    prisma.order.deleteMany({}),
    prisma.wishlistItem.deleteMany({}),
    prisma.user.deleteMany({ where: { role: "customer" } }),
    prisma.contactMessage.deleteMany({}),
  ]);

  return res.json({
    message: "All data is cleared",
    cleared: true,
  });
});

export default router;
