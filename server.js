
require("dotenv").config();

const express = require("express");
const path = require("path");
const crypto = require("crypto");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = Number(process.env.PORT || 3000);

const requiredEnv = [
  "SUPABASE_URL",
  "SUPABASE_SECRET_KEY",
  "SESSION_SECRET",
  "ADMIN_USERNAME",
  "ADMIN_PASSWORD"
];

for (const key of requiredEnv) {
  if (!process.env[key]) {
    console.error(`Missing required environment variable: ${key}`);
    process.exit(1);
  }
}

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SECRET_KEY
);

const BUCKET = process.env.SUPABASE_BUCKET || "product-images";
const STORE_ID = "main";

const seed = {
  products: [
    {
      id: "prod-tomato-powder",
      name: "Dried Tomato Powder",
      category: "Dried Products",
      size: "100 g pouch",
      price: 2500,
      quantity: 24,
      description: "A convenient way to bring tomato flavour into everyday cooking.",
      image: "",
      active: true,
      createdAt: new Date().toISOString()
    },
    {
      id: "prod-pepper",
      name: "Dried Pepper",
      category: "Dried Products",
      size: "100 g pouch",
      price: 1800,
      quantity: 18,
      description: "Carefully dried pepper for a longer-lasting pantry staple.",
      image: "",
      active: true,
      createdAt: new Date().toISOString()
    },
    {
      id: "prod-dryer",
      name: "EcoDry Hybrid Solar Dryer",
      category: "Dryers",
      size: "Model enquiry",
      price: 0,
      quantity: 2,
      description: "A hybrid solar drying solution for agricultural produce. Contact us for specifications and a quotation.",
      image: "",
      active: true,
      createdAt: new Date().toISOString()
    }
  ],
  posts: [
    {
      id: "post-preserve",
      title: "What happens when harvest exceeds demand?",
      category: "Food preservation",
      excerpt: "Drying can give farmers and processors more options when fresh produce cannot all be sold immediately.",
      body: "Harvest season can bring abundance, but fresh produce does not wait for the market. Drying reduces moisture and can help extend storage life when the process, packaging and storage conditions are appropriate. The right approach depends on the crop and its intended use. EcoDry works with farmers, processors and businesses to explore practical drying options.",
      published: true,
      createdAt: new Date().toISOString()
    },
    {
      id: "post-dryer",
      title: "Getting to know hybrid solar drying",
      category: "Drying technology",
      excerpt: "A simple introduction to how solar heat and supplementary heat can support a more consistent drying process.",
      body: "Hybrid solar drying combines solar energy with a supplementary heat source to support drying when sunlight is variable. Actual drying time depends on crop type, slice thickness, loading, airflow and weather. Good hygiene, suitable temperatures and moisture-safe packaging remain important.",
      published: true,
      createdAt: new Date().toISOString()
    }
  ],
  bookings: [],
  inquiries: [],
  subscribers: [],
  orders: []
};

let store;

async function loadStore() {
  const { data, error } = await supabase
    .from("ecodry_store")
    .select("data")
    .eq("id", STORE_ID)
    .maybeSingle();

  if (error) throw error;

  if (data) {
    store = data.data;
    for (const key of Object.keys(seed)) {
      if (!Array.isArray(store[key])) store[key] = [];
    }
    return;
  }

  store = structuredClone(seed);
  await saveStore();
}

async function saveStore() {
  const { error } = await supabase
    .from("ecodry_store")
    .upsert({
      id: STORE_ID,
      data: store,
      updated_at: new Date().toISOString()
    });

  if (error) throw error;
}

function id(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

function clean(value, max = 5000) {
  return String(value ?? "").trim().slice(0, max);
}

function price(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0
    ? Math.round(n * 100) / 100
    : null;
}

function adminAuth(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  return res.status(401).json({ error: "Please sign in to continue." });
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Upload a JPG, PNG, WEBP or GIF image (maximum 5 MB)."));
    }
  }
});

async function uploadImage(file) {
  if (!file) return "";

  const extension = path.extname(file.originalname).toLowerCase();
  const filename = `${Date.now()}-${crypto.randomBytes(5).toString("hex")}${extension}`;

  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(filename, file.buffer, {
      contentType: file.mimetype,
      upsert: false
    });

  if (error) throw error;

  const { data } = supabase.storage
    .from(BUCKET)
    .getPublicUrl(filename);

  return data.publicUrl;
}

function newRecord(req, fields) {
  const result = {};
  for (const [key, max] of Object.entries(fields)) {
    result[key] = clean(req.body[key], max);
  }
  return result;
}

app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

app.set("trust proxy", 1);

app.use(session({
  name: "ecodry.sid",
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1000 * 60 * 60 * 8
  }
}));

app.use("/api", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1000,
  standardHeaders: true,
  legacyHeaders: false
}));

app.use(express.static(path.join(__dirname, "public"), {
  extensions: ["html"]
}));

// Public configuration
app.get("/api/config", (_req, res) => {
  res.json({
    email: process.env.CONTACT_EMAIL || "",
    phone: process.env.CONTACT_PHONE || "",
    whatsapp: process.env.WHATSAPP_NUMBER || "",
    social: {
      instagram: process.env.INSTAGRAM_URL || "",
      facebook: process.env.FACEBOOK_URL || "",
      tiktok: process.env.TIKTOK_URL || "",
      linkedin: process.env.LINKEDIN_URL || "",
      x: process.env.X_URL || ""
    }
  });
});

// Public products
app.get("/api/products", (req, res) => {
  const active = store.products.filter(p => p.active !== false);
  const q = clean(req.query.q, 100).toLowerCase();
  const category = clean(req.query.category, 80);

  res.json(active.filter(p =>
    (!q || `${p.name} ${p.description} ${p.category}`.toLowerCase().includes(q)) &&
    (!category || category === "All" || p.category === category)
  ));
});

// Public blog posts
app.get("/api/posts", (_req, res) => {
  res.json(
    store.posts
      .filter(p => p.published)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
  );
});

// Newsletter
app.post("/api/newsletter", async (req, res, next) => {
  try {
    const email = clean(req.body.email, 254).toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "Enter a valid email address." });
    }

    if (!store.subscribers.some(s => s.email === email)) {
      store.subscribers.push({
        id: id("sub"),
        email,
        createdAt: new Date().toISOString()
      });
      await saveStore();
    }

    res.json({ message: "Thanks for subscribing. You are on the EcoDry update list." });
  } catch (error) {
    next(error);
  }
});

// Drying-service bookings
app.post("/api/bookings", async (req, res, next) => {
  try {
    const data = newRecord(req, {
      name: 120,
      email: 254,
      phone: 60,
      crop: 120,
      quantity: 120,
      preferredDate: 30,
      location: 180,
      notes: 2000
    });

    if (!data.name || !data.phone || !data.crop) {
      return res.status(400).json({
        error: "Please provide your name, phone number and produce type."
      });
    }

    store.bookings.unshift({
      id: id("booking"),
      ...data,
      status: "New",
      createdAt: new Date().toISOString()
    });

    await saveStore();

    res.status(201).json({
      message: "Your drying-service request has been received. Our team will contact you to confirm availability and pricing."
    });
  } catch (error) {
    next(error);
  }
});

// Contact inquiries
app.post("/api/inquiries", async (req, res, next) => {
  try {
    const data = newRecord(req, {
      name: 120,
      email: 254,
      phone: 60,
      topic: 120,
      message: 3000
    });

    if (!data.name || !data.message || (!data.email && !data.phone)) {
      return res.status(400).json({
        error: "Please provide your name, message and an email address or phone number."
      });
    }

    store.inquiries.unshift({
      id: id("inquiry"),
      ...data,
      status: "New",
      createdAt: new Date().toISOString()
    });

    await saveStore();

    res.status(201).json({
      message: "Thanks for reaching out. Your inquiry has been sent to the EcoDry team."
    });
  } catch (error) {
    next(error);
  }
});

// Admin login
app.post(
  "/api/admin/login",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 12,
    standardHeaders: true,
    legacyHeaders: false
  }),
  async (req, res, next) => {
    try {
      const username = clean(req.body.username, 120);
      const password = String(req.body.password || "");
      const expectedUser = process.env.ADMIN_USERNAME;
      const expectedPass = process.env.ADMIN_PASSWORD;

      const matchUser = username === expectedUser;
      const matchPass = await bcrypt.compare(
        password,
        await bcrypt.hash(expectedPass, 10)
      );

      if (!matchUser || !matchPass) {
        return res.status(401).json({
          error: "Incorrect username or password."
        });
      }

      req.session.regenerate(err => {
        if (err) {
          return res.status(500).json({
            error: "Could not create a secure session. Try again."
          });
        }

        req.session.isAdmin = true;
        req.session.username = expectedUser;
        res.json({ message: "Signed in." });
      });
    } catch (error) {
      next(error);
    }
  }
);

app.get("/api/admin/session", (req, res) => {
  res.json({
    authenticated: Boolean(req.session && req.session.isAdmin),
    username: req.session?.username || ""
  });
});

app.post("/api/admin/logout", adminAuth, (req, res) => {
  req.session.destroy(() => {
    res.json({ message: "Signed out." });
  });
});

// Admin overview
app.get("/api/admin/overview", adminAuth, (_req, res) => {
  res.json({
    products: store.products,
    posts: store.posts,
    bookings: store.bookings,
    inquiries: store.inquiries,
    subscribers: store.subscribers,
    orders: store.orders
  });
});

// Add product
app.post(
  "/api/admin/products",
  adminAuth,
  upload.single("image"),
  async (req, res, next) => {
    try {
      const name = clean(req.body.name, 150);
      const category = clean(req.body.category, 80);
      const amount = price(req.body.price);
      const quantity = Number.parseInt(req.body.quantity, 10);

      if (!name || !category || amount === null ||
          !Number.isInteger(quantity) || quantity < 0) {
        return res.status(400).json({
          error: "Product name, category, valid price and non-negative quantity are required."
        });
      }

      const image = await uploadImage(req.file);

      const product = {
        id: id("prod"),
        name,
        category,
        size: clean(req.body.size, 120),
        price: amount,
        quantity,
        description: clean(req.body.description, 2000),
        image,
        active: req.body.active !== "false",
        createdAt: new Date().toISOString()
      };

      store.products.unshift(product);
      await saveStore();

      res.status(201).json(product);
    } catch (error) {
      next(error);
    }
  }
);

// Edit product
app.put(
  "/api/admin/products/:id",
  adminAuth,
  upload.single("image"),
  async (req, res, next) => {
    try {
      const p = store.products.find(x => x.id === req.params.id);

      if (!p) {
        return res.status(404).json({ error: "Product not found." });
      }

      const amount = price(req.body.price);
      const quantity = Number.parseInt(req.body.quantity, 10);
      const name = clean(req.body.name, 150);
      const category = clean(req.body.category, 80);

      if (amount === null || !Number.isInteger(quantity) ||
          quantity < 0 || !name || !category) {
        return res.status(400).json({
          error: "Enter a name, category, valid price and non-negative quantity."
        });
      }

      Object.assign(p, {
        name,
        category,
        size: clean(req.body.size, 120),
        price: amount,
        quantity,
        description: clean(req.body.description, 2000),
        active: req.body.active !== "false"
      });

      if (req.file) {
        p.image = await uploadImage(req.file);
      }

      await saveStore();
      res.json(p);
    } catch (error) {
      next(error);
    }
  }
);

// Delete product
app.delete("/api/admin/products/:id", adminAuth, async (req, res, next) => {
  try {
    const before = store.products.length;
    store.products = store.products.filter(p => p.id !== req.params.id);

    if (before === store.products.length) {
      return res.status(404).json({ error: "Product not found." });
    }

    await saveStore();
    res.json({ message: "Product deleted." });
  } catch (error) {
    next(error);
  }
});

// Add blog post
app.post("/api/admin/posts", adminAuth, async (req, res, next) => {
  try {
    const title = clean(req.body.title, 180);
    const body = clean(req.body.body, 12000);

    if (!title || !body) {
      return res.status(400).json({
        error: "Post title and body are required."
      });
    }

    const post = {
      id: id("post"),
      title,
      category: clean(req.body.category, 100) || "Updates",
      excerpt: clean(req.body.excerpt, 500) || body.slice(0, 180),
      body,
      published: req.body.published !== false,
      createdAt: new Date().toISOString()
    };

    store.posts.unshift(post);
    await saveStore();
    res.status(201).json(post);
  } catch (error) {
    next(error);
  }
});

// Edit blog post
app.put("/api/admin/posts/:id", adminAuth, async (req, res, next) => {
  try {
    const post = store.posts.find(x => x.id === req.params.id);

    if (!post) {
      return res.status(404).json({ error: "Post not found." });
    }

    Object.assign(post, {
      title: clean(req.body.title, 180),
      category: clean(req.body.category, 100),
      excerpt: clean(req.body.excerpt, 500),
      body: clean(req.body.body, 12000),
      published: Boolean(req.body.published)
    });

    await saveStore();
    res.json(post);
  } catch (error) {
    next(error);
  }
});

// Delete blog post
app.delete("/api/admin/posts/:id", adminAuth, async (req, res, next) => {
  try {
    const before = store.posts.length;
    store.posts = store.posts.filter(p => p.id !== req.params.id);

    if (before === store.posts.length) {
      return res.status(404).json({ error: "Post not found." });
    }

    await saveStore();
    res.json({ message: "Post deleted." });
  } catch (error) {
    next(error);
  }
});

// Update booking, inquiry or order status
app.patch(
  "/api/admin/records/:type/:id",
  adminAuth,
  async (req, res, next) => {
    try {
      const map = {
        bookings: store.bookings,
        inquiries: store.inquiries,
        orders: store.orders
      };

      const list = map[req.params.type];

      if (!list) {
        return res.status(400).json({
          error: "Unsupported record type."
        });
      }

      const record = list.find(x => x.id === req.params.id);

      if (!record) {
        return res.status(404).json({ error: "Record not found." });
      }

      record.status = clean(req.body.status, 50) || record.status;
      await saveStore();
      res.json(record);
    } catch (error) {
      next(error);
    }
  }
);

// Delivery and payment information
app.get("/api/delivery-payment", (_req, res) => {
  res.json({
    delivery: "Delivery availability, fees and estimated timelines are confirmed with the EcoDry team before dispatch.",
    payment: "BACHS is planned as the payment provider. Online card/transfer checkout will be enabled after official BACHS API documentation and merchant credentials are configured. Until then, orders are confirmed manually."
  });
});

// Error handler
app.use((err, _req, res, _next) => {
  console.error(err.message);
  const status = err instanceof multer.MulterError ? 400 : 500;
  res.status(status).json({
    error: err.message || "Something went wrong. Please try again."
  });
});

// Start only after the Supabase connection and store are ready
async function start() {
  try {
    await loadStore();
    console.log("EcoDry data connected to Supabase.");

    app.listen(PORT, () => {
      console.log(`EcoDry website running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Could not connect to EcoDry Supabase storage:", error.message);
    process.exit(1);
  }
}

start();
