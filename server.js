import express from "express";
import { pool, initDb } from "./db.js";
import crypto from "node:crypto";
import argon2 from "argon2";
import cookieParser from "cookie-parser";
import path from "path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import multer from "multer";
import fs from "node:fs";
import validator from "validator";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const app = express();
const PORT = process.env.PORT || 3000;

async function findSuperThreadById(superThreadId) {
  const id = Number(superThreadId);
  if (!Number.isInteger(id) || id <= 0) {
    return null;
  }
  const superThread = await pool.query(
    `
    SELECT *
    FROM superthreads st
    WHERE st.id = $1
    `,
    [id],
  );

  return superThread.rows[0] ?? null;
}
app.use((req, res, next) => {
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "connect-src 'self'",
      "img-src 'self' data: blob:",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
    ].join("; "),
  );
  next();
});

app.use(express.json());

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "html", "index.html"));
});

app.get("/forum.html", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "html", "forum.html"));
});

app.use(express.static(path.join(__dirname, "public")));

app.use(cookieParser());

app.get("/api/subthreads", async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.max(parseInt(req.query.limit, 10) || 20, 1);
    const superThreadId = req.query.superThread
      ? parseInt(req.query.superThread, 10)
      : null;
    const offset = (page - 1) * limit;

    if (superThreadId == null || Number.isNaN(superThreadId)) {
      return res.json({ subThreads: [], totalPages: 0 });
    }

    const countResult = await pool.query(
      `
    SELECT COUNT(*)::int AS total
    FROM subthreads
    WHERE super_thread_id = $1
  `,
      [superThreadId],
    );

    const total = countResult.rows[0].total;

    const postResult = await pool.query(
      `
    SELECT id, super_thread_id AS "superThreadId", title, body, author, topic
    FROM subthreads
    WHERE super_thread_id = $1
    ORDER BY id DESC
    LIMIT $2 OFFSET $3
  `,
      [superThreadId, limit + 1, offset],
    );

    const hasMore = postResult.rows.length > limit;
    const subThreads = postResult.rows.slice(0, limit);

    res.json({
      subThreads,
      hasMore,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to load subthreads" });
  }
});

app.post("/api/subthreads", async (req, res) => {
  try {
    const { superThreadId, title, topic, body } = req.body ?? {};

    const parsedSuperThreadId = Number(superThreadId);
    const cleanTitle = typeof title === "string" ? title.trim() : "";
    const cleanTopic =
      typeof topic === "string" && topic.trim() ? topic.trim() : null;
    const cleanBody =
      typeof body === "string" && body.trim() ? body.trim() : null;

    if (!Number.isInteger(parsedSuperThreadId) || parsedSuperThreadId <= 0) {
      return res
        .status(400)
        .json({ error: "A valid superThreadId is required." });
    }
    if (!cleanTitle) {
      return res.status(400).json({ error: "Title is required." });
    }

    const superThread = await findSuperThreadById(parsedSuperThreadId);
    if (!superThread) {
      return res.status(404).json({ error: "Superthread not found." });
    }

    const insertResult = await pool.query(
      `
        INSERT INTO subthreads (super_thread_id, title, body, topic)
        VALUES ($1, $2, $3, $4)
        RETURNING id, super_thread_id AS "superThreadId", title, body, topic
      `,
      [parsedSuperThreadId, cleanTitle, cleanBody, cleanTopic],
    );

    return res.status(201).json({ subThread: insertResult.rows[0] });
  } catch (err) {
    console.log(err);
    return res.status(500).json({ error: "Failed to create subthread" });
  }
});

app.post("/api/superthreads", async (req, res) => {
  try {
    const cleanTitle =
      typeof req.body?.title === "string" ? req.body.title.trim() : "";
    if (!cleanTitle) {
      return res.status(400).json({ error: "Title is required." });
    }
    const insertResult = await pool.query(
      `
      INSERT INTO superthreads (title)
      VALUES ($1)
      RETURNING id, title
      `,
      [cleanTitle],
    );

    const created = insertResult.rows[0];
    return res.status(201).json({
      superThread: { ...created, numSubThreads: 0 },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to create superthread" });
  }
});

app.get("/api/superthreads", async (req, res) => {
  try {
    const { rows } = await pool.query(`
        SELECT
          st.id,
          st.title,
          COUNT(sub.id)::int AS "numSubThreads"
        FROM superthreads st
        LEFT JOIN subthreads sub ON sub.super_thread_id = st.id
        GROUP BY st.id
        ORDER BY st.id, st.title ASC
      `);
    res.json({ superthreads: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to load superthreads" });
  }
});

app.post("/api/auth/signup", async (req, res) => {
  try {
    const { username, email, password } = req.body ?? {};
    if (!username || !email || !password || password.length < 8) {
      return res.status(400).json({ error: "Invalid registration details" });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const normalizedUsername = String(username).trim();
    const passwordHash = await argon2.hash(String(password));

    const { rows } = await pool.query(
      `INSERT INTO users (username, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, username, email, created_at`,
      [normalizedUsername, normalizedEmail, passwordHash],
    );

    const user = rows[0];
    await createSessionAndSetCookie(res, user.id);

    return res.status(201).json({ user });
  } catch (err) {
    if (err.code === "23505") {
      return res
        .status(409)
        .json({ error: "Username or email already in use" });
    }
    console.error("Signup error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const { username, password } = req.body ?? {};
    if (!username || !password) {
      return res
        .status(400)
        .json({ error: "Identifier and password are required" });
    }

    const normalized = String(username).trim().toLowerCase();
    const { rows } = await pool.query(
      `SELECT id, username, email, password_hash
       FROM users
       WHERE LOWER(username) = $1 OR email = $1
       LIMIT 1`,
      [normalized],
    );

    const user = rows[0];
    const valid = user
      ? await argon2.verify(user.password_hash, String(password))
      : false;

    if (!user || !valid) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    await createSessionAndSetCookie(res, user.id);

    return res.status(200).json({
      user: { id: user.id, username: user.username, email: user.email },
    });
  } catch (err) {
    console.error("Login error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const isProd = process.env.NODE_ENV === "production";

async function createSessionAndSetCookie(res, userId) {
  const sid = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await pool.query(
    `INSERT INTO sessions (sid, user_id, expires_at)
     VALUES ($1, $2, $3)`,
    [sid, userId, expiresAt],
  );

  res.cookie("sid", sid, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    maxAge: SESSION_TTL_MS,
    path: "/",
  });
}

app.get("/api/auth/me", async (req, res) => {
  try {
    const sid = req.cookies?.sid;

    if (!sid) {
      return res.json({ user: null });
    }

    const { rows } = await pool.query(
      `SELECT u.id, u.username, u.email, u.avatar_filename
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.sid = $1 AND s.expires_at > NOW()
       LIMIT 1`,
      [sid],
    );

    const row = rows[0];
    return res.json({ user: row ? formatUser(row) : null });
  } catch (err) {
    console.error("Session lookup error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

app.post("/api/auth/logout", async (req, res) => {
  try {
    const sid = req.cookies?.sid;
    if (sid) {
      await pool.query(`DELETE FROM sessions WHERE sid = $1`, [sid]);
    }
    res.clearCookie("sid", {
      httpOnly: true,
      sameSite: "lax",
      secure: isProd,
      path: "/",
    });
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("Logout error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

const AVATAR_FILENAME_REGEX = /^[a-zA-Z0-9_-]+\.(png|jpe?g|webp)$/i;
const AVATARS_DIR = path.resolve(__dirname, "storage", "avatars");

app.get("/api/avatars/:filename", (req, res, next) => {
  const { filename } = req.params;

  if (filename.length > 100 || !AVATAR_FILENAME_REGEX.test(filename)) {
    return res.status(400).json({ error: "Invalid avatar filename" });
  }

  const filePath = path.join(AVATARS_DIR, filename);

  res.setHeader("X-Content-Type-Options", "nosniff");

  res.sendFile(filePath, (err) => {
    if (!err) return;

    if (err.code === "ENOENT") {
      return res.status(404).end();
    }

    return next(err);
  });
});

function errorHandler(err, req, res, next) {
  console.error(`[${req.method} ${req.originalUrl}]`, err);

  if (res.headersSent) {
    return next(err);
  }

  const statusCode = Number.isInteger(err.statusCode) ? err.statusCode : 500;
  const clientMessage =
    statusCode < 500 && err.expose
      ? err.message
      : isProd
        ? "Internal server error"
        : err.message || "Internal server error";

  if (req.originalUrl.startsWith("/api/")) {
    return res.status(statusCode).json({ error: clientMessage });
  }

  return res.status(statusCode).send(clientMessage);
}

app.get("/settings", (req, res) => {
  res.sendFile(path.join(__dirname, "storage", "settings.html"));
});

// Ensure avatar storage directory exists
fs.mkdirSync(AVATARS_DIR, { recursive: true });

// Reusable session guard for protected API routes
async function requireAuth(req, res, next) {
  try {
    const sid = req.cookies?.sid;
    if (!sid) {
      return res.status(401).json({ error: "Authentication required" });
    }

    const { rows } = await pool.query(
      `SELECT u.id, u.username, u.email, u.avatar_filename
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.sid = $1 AND s.expires_at > NOW()
       LIMIT 1`,
      [sid],
    );

    if (!rows[0]) {
      return res.status(401).json({ error: "Session expired or invalid" });
    }

    req.user = rows[0];
    return next();
  } catch (err) {
    return next(err);
  }
}

function formatUser(row) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    avatarFilename: row.avatar_filename ?? null,
  };
}

// Multer disk storage for avatars
const MIME_TO_EXT = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
};

const avatarStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, AVATARS_DIR);
  },
  filename: (req, file, cb) => {
    const ext = MIME_TO_EXT[file.mimetype];
    const randomPart = crypto.randomBytes(8).toString("hex");
    cb(null, `user-${req.user.id}-${Date.now()}-${randomPart}${ext}`);
  },
});

const avatarUpload = multer({
  storage: avatarStorage,
  limits: {
    fileSize: 2 * 1024 * 1024, // 2 MB
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (!MIME_TO_EXT[file.mimetype]) {
      const err = new Error("Only PNG, JPG, and WebP images are allowed");
      err.statusCode = 400;
      err.expose = true;
      return cb(err);
    }
    return cb(null, true);
  },
});

// Helper to run upload.single("avatar") and forward clean 400 errors to errorHandler
function handleAvatarUpload(req, res, next) {
  avatarUpload.single("avatar")(req, res, (err) => {
    if (!err) return next();

    if (err instanceof multer.MulterError) {
      const status = err.code === "LIMIT_FILE_SIZE" ? 400 : 400;
      const message =
        err.code === "LIMIT_FILE_SIZE"
          ? "Avatar must be 2 MB or smaller"
          : err.message;
      const wrapped = new Error(message);
      wrapped.statusCode = status;
      wrapped.expose = true;
      return next(wrapped);
    }

    return next(err);
  });
}

// Get current profile
app.get("/api/profile", requireAuth, (req, res) => {
  return res.json({ user: formatUser(req.user) });
});

// Update username and/or email
app.patch("/api/profile", requireAuth, async (req, res, next) => {
  try {
    const rawUsername =
      typeof req.body?.username === "string" ? req.body.username.trim() : null;
    const rawEmail =
      typeof req.body?.email === "string"
        ? req.body.email.trim().toLowerCase()
        : null;

    const nextUsername = rawUsername !== null ? rawUsername : req.user.username;
    const nextEmail = rawEmail !== null ? rawEmail : req.user.email;

    if (nextUsername.length < 3 || nextUsername.length > 32) {
      return res
        .status(400)
        .json({ error: "Username must be between 3 and 32 characters" });
    }

    if (!validator.isEmail(nextEmail, { require_tld: true })) {
      return res.status(400).json({ error: "Valid email is required" });
    }

    const { rows } = await pool.query(
      `UPDATE users
       SET username = $1, email = $2
       WHERE id = $3
       RETURNING id, username, email, avatar_filename`,
      [nextUsername, nextEmail, req.user.id],
    );

    if (!rows[0]) {
      return res.status(404).json({ error: "User not found" });
    }

    return res.status(200).json({ user: formatUser(rows[0]) });
  } catch (err) {
    if (err.code === "23505") {
      return res
        .status(409)
        .json({ error: "Username or email already in use" });
    }
    return next(err);
  }
});

// Upload new avatar image
app.post(
  "/api/profile/avatar",
  requireAuth,
  handleAvatarUpload,
  async (req, res, next) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "Avatar file is required" });
      }

      const newFilename = req.file.filename;
      const oldFilename = req.user.avatar_filename;

      const { rows } = await pool.query(
        `UPDATE users
         SET avatar_filename = $1
         WHERE id = $2
         RETURNING id, username, email, avatar_filename`,
        [newFilename, req.user.id],
      );

      // Best-effort cleanup of previous avatar file if it matches safe naming
      if (
        oldFilename &&
        oldFilename !== newFilename &&
        AVATAR_FILENAME_REGEX.test(oldFilename)
      ) {
        const oldPath = path.join(AVATARS_DIR, oldFilename);
        fs.promises.unlink(oldPath).catch((unlinkErr) => {
          if (unlinkErr.code !== "ENOENT") {
            console.error("Failed to remove old avatar:", unlinkErr);
          }
        });
      }

      const formatted = formatUser(rows[0]);
      return res.status(200).json({
        avatarFilename: formatted.avatarFilename,
        user: formatted,
      });
    } catch (err) {
      // Clean up newly written file if DB update fails
      if (req.file?.path) {
        fs.promises.unlink(req.file.path).catch(() => {});
      }
      return next(err);
    }
  },
);
app.get("/api/subthreads/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Invalid subthread ID" });
    }

    const {
      rows: [subThread],
    } = await pool.query(
      `SELECT
         id,
         super_thread_id AS "superThreadId",
         user_id AS "userId",
         title,
         body,
         author,
         topic
       FROM subthreads
       WHERE id = $1`,
      [id],
    );

    if (!subThread) {
      return res.status(404).json({ error: "Subthread not found" });
    }

    const sessionUser = await getOptionalSessionUser(req);
    const isOwner =
      sessionUser !== null &&
      subThread.userId !== null &&
      Number(subThread.userId) === Number(sessionUser.id);

    return res.json({
      subThread: {
        ...subThread,
        isOwner,
      },
    });
  } catch (err) {
    return next(err);
  }
});

app.get("/api/subthreads/:id/comments", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Invalid subthread ID" });
    }

    const { rows: comments } = await pool.query(
      `SELECT
        c.id,
        c.subthread_id AS "subthreadId",
        COALESCE(u.username, 'Anonymous') AS author,
        c.body,
        c.created_at AS "createdAt"
      FROM comments c
      LEFT JOIN users u ON u.id = c.user_id
      WHERE c.subthread_id = $1
      ORDER BY c.id ASC`,
      [id],
    );

    return res.json({ comments });
  } catch (err) {
    return next(err);
  }
});

async function getOptionalSessionUser(req) {
  const sid = req.cookies?.sid;
  if (!sid) return null;

  const { rows } = await pool.query(
    `SELECT u.id, u.username
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.sid = $1 AND s.expires_at > NOW()
     LIMIT 1`,
    [sid],
  );

  return rows[0] ?? null;
}

app.post(
  "/api/subthreads/:id/comments",
  requireAuth,
  async (req, res, next) => {
    try {
      const subthreadId = Number(req.params.id);
      if (!Number.isInteger(subthreadId) || subthreadId <= 0) {
        return res.status(400).json({ error: "Invalid subthread ID" });
      }

      const body =
        typeof req.body?.body === "string" ? req.body.body.trim() : "";
      if (!body) {
        return res.status(400).json({ error: "Comment body is required" });
      }

      const { rowCount: threadExists } = await pool.query(
        "SELECT 1 FROM subthreads WHERE id = $1",
        [subthreadId],
      );
      if (threadExists === 0) {
        return res.status(404).json({ error: "Subthread not found" });
      }

      const userId = req.user.id;

      const { rows } = await pool.query(
        `
        WITH inserted AS (
          INSERT INTO comments (subthread_id, user_id, body)
          VALUES ($1, $2, $3)
          RETURNING id, subthread_id, user_id, body, created_at
        )
        SELECT
          i.id,
          i.subthread_id AS "subthreadId",
          COALESCE(u.username, 'Anonymous') AS author,
          i.body,
          i.created_at AS "createdAt"
        FROM inserted i
        LEFT JOIN users u ON u.id = i.user_id
        `,
        [subthreadId, userId, body],
      );

      return res.status(201).json({ comment: rows[0] });
    } catch (err) {
      return next(err);
    }
  },
);

app.delete(
  "/api/subthreads/:id/comments/:commentId",
  requireAuth,
  async (req, res, next) => {
    try {
      const subthreadId = Number(req.params.id);
      const commentId = Number(req.params.commentId);

      if (
        !Number.isInteger(subthreadId) ||
        subthreadId <= 0 ||
        !Number.isInteger(commentId) ||
        commentId <= 0
      ) {
        return res.status(400).json({ error: "Invalid ID" });
      }

      const { rows } = await pool.query(
        `
        SELECT c.id, c.subthread_id, s.user_id AS "ownerId"
        FROM comments c
        JOIN subthreads s ON s.id = c.subthread_id
        WHERE c.id = $1 AND c.subthread_id = $2
        `,
        [commentId, subthreadId],
      );

      const target = rows[0];
      if (!target) {
        return res.status(404).json({ error: "Comment not found" });
      }

      if (target.ownerId !== req.user.id) {
        return res
          .status(403)
          .json({ error: "Only the subthread owner can delete comments" });
      }

      await pool.query(
        "DELETE FROM comments WHERE id = $1 AND subthread_id = $2",
        [commentId, subthreadId],
      );

      return res.status(200).json({ deletedId: commentId });
    } catch (err) {
      return next(err);
    }
  },
);

app.use(errorHandler);

await initDb();
app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
