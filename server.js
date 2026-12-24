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
import {
  encryptTotpSecret,
  decryptTotpSecret,
  verifyTotpCode,
  createTotpEnrollment,
  generateRecoveryCodes,
  hashChallengeToken,
} from "./utils/twoFactor.js";
import QRCode from "qrcode";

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

function escapeLikePattern(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

app.get("/api/subthreads", async (req, res, next) => {
  try {
    const rawSuperThreadId =
      typeof req.query.superThreadId === "string"
        ? req.query.superThreadId.trim()
        : "all";

    const rawQuery = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const searchPattern = rawQuery ? `%${escapeLikePattern(rawQuery)}%` : null;

    const conditions = [];
    const params = [];

    if (rawSuperThreadId && rawSuperThreadId !== "all") {
      const superThreadId = Number.parseInt(rawSuperThreadId, 10);
      if (!Number.isInteger(superThreadId) || superThreadId <= 0) {
        return res.status(400).json({ error: "Invalid superThreadId" });
      }
      params.push(superThreadId);
      conditions.push(`sub.super_thread_id = $${params.length}`);
    }

    if (searchPattern) {
      params.push(searchPattern);
      const qParam = `$${params.length}`;
      conditions.push(
        `(sub.title ILIKE ${qParam} OR COALESCE(sub.body, '') ILIKE ${qParam} OR COALESCE(sub.topic, '') ILIKE ${qParam})`,
      );
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const limit = Math.min(
      Math.max(Number.parseInt(req.query.limit ?? "50", 10) || 50, 1),
      100,
    );
    const beforeId = req.query.beforeId
      ? Number.parseInt(req.query.beforeId, 10)
      : null;

    const paginationParams = [...params];
    const paginationConditions = [...conditions];

    if (beforeId && Number.isInteger(beforeId) && beforeId > 0) {
      paginationParams.push(beforeId);
      paginationConditions.push(`sub.id < $${paginationParams.length}`);
    }

    paginationParams.push(limit);
    const limitParam = `$${paginationParams.length}`;
    const fullWhere =
      paginationConditions.length > 0
        ? `WHERE ${paginationConditions.join(" AND ")}`
        : "";

    const { rows } = await pool.query(
      `
      SELECT
        sub.id,
        sub.super_thread_id,
        sub.title,
        sub.topic,
        sub.body,
        sub.created_at
      FROM subthreads sub
      ${fullWhere}
      ORDER BY sub.super_thread_id DESC, sub.id DESC
      LIMIT ${limitParam}
      `,
      paginationParams,
    );

    return res.json({ subthreads: rows, query: rawQuery });
  } catch (err) {
    return next(err);
  }
});

app.post("/api/subthreads", requireAuth, async (req, res, next) => {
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
        INSERT INTO subthreads (super_thread_id, user_id, title, body, author, topic)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING
          id,
          super_thread_id AS "superThreadId",
          user_id AS "userId",
          title,
          body,
          author,
          topic
      `,
      [
        parsedSuperThreadId,
        req.user.id,
        cleanTitle,
        cleanBody,
        req.user.username,
        cleanTopic,
      ],
    );

    return res.status(201).json({ subThread: insertResult.rows[0] });
  } catch (err) {
    return next(err);
  }
});

app.post("/api/superthreads", requireAuth, async (req, res) => {
  try {
    const cleanTitle =
      typeof req.body?.title === "string" ? req.body.title.trim() : "";
    if (!cleanTitle) {
      return res.status(400).json({ error: "Title is required." });
    }
    const insertResult = await pool.query(
      `
      INSERT INTO superthreads (title, user_id)
      VALUES ($1, $2)
      RETURNING id, title, user_id
      `,
      [cleanTitle, req.user.id],
    );

    const created = insertResult.rows[0];
    return res.status(201).json({
      superThread: {
        id: created.id,
        title: created.title,
        numSubThreads: 0,
        isOwner: true,
      },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Failed to create superthread" });
  }
});

app.get("/api/superthreads", async (req, res, next) => {
  try {
    const sessionUser = await getOptionalSessionUser(req);
    const currentUserId = sessionUser ? Number(sessionUser.id) : null;

    const { rows } = await pool.query(
      `
      SELECT
        st.id,
        st.title,
        COUNT(sub.id)::int AS "numSubThreads",
        CASE
          WHEN $1::bigint IS NOT NULL
           AND st.user_id IS NOT NULL
           AND st.user_id = $1::bigint
          THEN true
          ELSE false
        END AS "isOwner"
      FROM superthreads st
      LEFT JOIN subthreads sub ON sub.super_thread_id = st.id
      GROUP BY st.id, st.title, st.user_id
      ORDER BY st.id, st.title ASC
      `,
      [currentUserId],
    );

    return res.json({ superthreads: rows });
  } catch (err) {
    return next(err);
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
      `SELECT id, username, email, password_hash, totp_enabled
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

    if (user.totp_enabled) {
      const rawChallenge = crypto.randomBytes(32).toString("hex");
      const tokenHash = hashChallengeToken(rawChallenge);
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

      await pool.query(
        ` INSERT INTO auth_2fa_challenges (user_id, token_hash, expires_at)
          VALUES ($1, $2, $3)`,
        [user.id, tokenHash, expiresAt],
      );

      return res.status(200).json({
        requiresTwoFactor: true,
        challengeToken: rawChallenge,
      });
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

// 1. Begin TOTP enrollment
app.post("/api/auth/2fa/setup", requireAuth, async (req, res, next) => {
  try {
    const { secret, uri } = createTotpEnrollment(req.user.username);
    const encSecret = encryptTotpSecret(secret);

    await pool.query(
      `UPDATE users
       SET totp_secret_enc = $1, totp_enabled = FALSE, totp_last_step = NULL
       WHERE id = $2`,
      [encSecret, req.user.id],
    );

    const qrDataUrl = await QRCode.toDataURL(uri, {
      width: 192,
      margin: 1,
    });

    return res.json({
      otpauthUri: uri,
      secret,
      manualSecret: secret,
      qrDataUrl,
    });
  } catch (err) {
    return next(err);
  }
});

// 2. Confirm first authenticator code & issue one-time recovery codes
app.post("/api/auth/2fa/verify-setup", requireAuth, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { rows } = await client.query(
      `SELECT totp_secret_enc FROM users WHERE id = $1 FOR UPDATE`,
      [req.user.id],
    );
    const encSecret = rows[0]?.totp_secret_enc;
    if (!encSecret) {
      return res.status(400).json({ error: "2FA setup not started" });
    }

    const secret = decryptTotpSecret(encSecret);
    const result = await verifyTotpCode(secret, req.body?.code);
    if (!result.valid) {
      return res.status(400).json({ error: "Invalid authenticator code" });
    }

    const { plainCodes, hashedCodes } = await generateRecoveryCodes(8);
    const currentStep =
      Math.floor(Date.now() / 1000 / 30) + (result.delta ?? 0);

    await client.query("BEGIN");
    await client.query(`DELETE FROM user_recovery_codes WHERE user_id = $1`, [
      req.user.id,
    ]);
    for (const codeHash of hashedCodes) {
      await client.query(
        `INSERT INTO user_recovery_codes (user_id, code_hash) VALUES ($1, $2)`,
        [req.user.id, codeHash],
      );
    }
    await client.query(
      `UPDATE users
       SET totp_enabled = TRUE, totp_last_step = $1
       WHERE id = $2`,
      [currentStep, req.user.id],
    );
    await client.query("COMMIT");

    return res.json({ enabled: true, recoveryCodes: plainCodes });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
});

// 3. Complete login using TOTP code or recovery code
app.post("/api/auth/2fa/login", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const rawChallenge = String(req.body?.challengeToken ?? "");
    const code = String(req.body?.code ?? "").trim();
    if (!rawChallenge || !code) {
      return res.status(400).json({ error: "Challenge and code required" });
    }

    const challengeHash = hashChallengeToken(rawChallenge);

    await client.query("BEGIN");
    const { rows: challenges } = await client.query(
      `SELECT c.id, c.user_id, u.username, u.email, u.totp_secret_enc, u.totp_enabled, u.totp_last_step
       FROM auth_2fa_challenges c
       JOIN users u ON u.id = c.user_id
       WHERE c.token_hash = $1
         AND c.consumed_at IS NULL
         AND c.expires_at > NOW()
       FOR UPDATE`,
      [challengeHash],
    );

    const challenge = challenges[0];
    if (!challenge || !challenge.totp_enabled || !challenge.totp_secret_enc) {
      await client.query("ROLLBACK");
      return res
        .status(401)
        .json({ error: "Invalid or expired 2FA challenge" });
    }

    let verified = false;
    const secret = decryptTotpSecret(challenge.totp_secret_enc);
    const totpResult = await verifyTotpCode(secret, code);

    if (totpResult.valid) {
      const step = Math.floor(Date.now() / 1000 / 30) + (totpResult.delta ?? 0);
      if (
        challenge.totp_last_step === null ||
        step > Number(challenge.totp_last_step)
      ) {
        await client.query(
          `UPDATE users SET totp_last_step = $1 WHERE id = $2`,
          [step, challenge.user_id],
        );
        verified = true;
      }
    } else {
      const { rows: recoveryRows } = await client.query(
        `SELECT id, code_hash
         FROM user_recovery_codes
         WHERE user_id = $1 AND used_at IS NULL
         FOR UPDATE`,
        [challenge.user_id],
      );
      const normalizedCode = code.toUpperCase();
      for (const row of recoveryRows) {
        if (await argon2.verify(row.code_hash, normalizedCode)) {
          await client.query(
            `UPDATE user_recovery_codes SET used_at = NOW() WHERE id = $1`,
            [row.id],
          );
          verified = true;
          break;
        }
      }
    }

    if (!verified) {
      await client.query("ROLLBACK");
      return res.status(401).json({ error: "Invalid 2FA or recovery code" });
    }

    await client.query(
      `UPDATE auth_2fa_challenges SET consumed_at = NOW() WHERE id = $1`,
      [challenge.id],
    );
    await client.query("COMMIT");

    await createSessionAndSetCookie(res, challenge.user_id);
    return res.status(200).json({
      user: {
        id: challenge.user_id,
        username: challenge.username,
        email: challenge.email,
      },
    });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return next(err);
  } finally {
    client.release();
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

    const sessionUser = await getOptionalSessionUser(req);
    const currentUserId = sessionUser ? Number(sessionUser.id) : null;

    const { rows: comments } = await pool.query(
      `SELECT
        c.id,
        c.subthread_id AS "subthreadId",
        c.parent_comment_id AS "parentCommentId",
        COALESCE(u.username, 'Anonymous') AS author,
        c.body,
        c.created_at AS "createdAt",
        CASE
          WHEN $2::bigint IS NOT NULL
           AND (
             (c.user_id IS NOT NULL AND c.user_id = $2::bigint)
             OR (s.user_id IS NOT NULL AND s.user_id = $2::bigint)
             OR (st.user_id IS NOT NULL AND st.user_id = $2::bigint)
           )
          THEN true
          ELSE false
        END AS "canDelete"
      FROM comments c
      LEFT JOIN users u ON u.id = c.user_id
      JOIN subthreads s ON s.id = c.subthread_id
      JOIN superthreads st ON st.id = s.super_thread_id
      WHERE c.subthread_id = $1
      ORDER BY c.id ASC`,
      [id, currentUserId],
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

      const rawParentCommentId = req.body?.parentCommentId;
      let parentCommentId = null;
      if (rawParentCommentId !== undefined && rawParentCommentId !== null) {
        parentCommentId = Number(rawParentCommentId);
        if (!Number.isSafeInteger(parentCommentId) || parentCommentId <= 0) {
          return res.status(400).json({ error: "Invalid parent comment ID" });
        }

        const { rowCount: parentExists } = await pool.query(
          "SELECT 1 FROM comments WHERE id = $1 AND subthread_id = $2",
          [parentCommentId, subthreadId],
        );
        if (parentExists === 0) {
          return res
            .status(404)
            .json({ error: "Parent comment not found in this subthread" });
        }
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
          INSERT INTO comments (subthread_id, user_id, body, parent_comment_id)
          VALUES ($1, $2, $3, $4)
          RETURNING id, subthread_id, user_id, body, parent_comment_id, created_at
        )
        SELECT
          i.id,
          i.subthread_id AS "subthreadId",
          i.parent_comment_id AS "parentCommentId",
          COALESCE(u.username, 'Anonymous') AS author,
          i.body,
          i.created_at AS "createdAt"
        FROM inserted i
        LEFT JOIN users u ON u.id = i.user_id
        `,
        [subthreadId, userId, body, parentCommentId],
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
        SELECT
          c.id,
          c.subthread_id,
          c.user_id AS "commentOwnerId",
          s.user_id AS "threadOwnerId",
          st.user_id AS "superThreadOwnerId"
        FROM comments c
        JOIN subthreads s ON s.id = c.subthread_id
        JOIN superthreads st ON st.id = s.super_thread_id
        WHERE c.id = $1 AND c.subthread_id = $2
        `,
        [commentId, subthreadId],
      );

      const target = rows[0];
      if (!target) {
        return res.status(404).json({ error: "Comment not found" });
      }

      const userId = Number(req.user.id);
      const isCommentOwner =
        target.commentOwnerId !== null &&
        Number(target.commentOwnerId) === userId;
      const isThreadOwner =
        target.threadOwnerId !== null &&
        Number(target.threadOwnerId) === userId;
      const isSuperThreadOwner =
        target.superThreadOwnerId !== null &&
        Number(target.superThreadOwnerId) === userId;

      if (!isCommentOwner && !isThreadOwner && !isSuperThreadOwner) {
        return res.status(403).json({
          error:
            "Only the comment owner, subthread owner, or superthread owner can delete comments",
        });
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

app.delete("/api/subthreads/:id", requireAuth, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const subthreadId = Number(req.params.id);
    if (!Number.isInteger(subthreadId) || subthreadId <= 0) {
      client.release();
      return res.status(400).json({ error: "Invalid subthread ID" });
    }

    const { rows } = await client.query(
      `SELECT
         sub.id,
         sub.user_id AS "ownerId",
         st.user_id AS "superThreadOwnerId"
       FROM subthreads sub
       JOIN superthreads st ON st.id = sub.super_thread_id
       WHERE sub.id = $1`,
      [subthreadId],
    );

    const thread = rows[0];
    if (!thread) {
      client.release();
      return res.status(404).json({ error: "Subthread not found" });
    }

    const userId = Number(req.user.id);
    const isThreadOwner =
      thread.ownerId !== null && Number(thread.ownerId) === userId;
    const isSuperThreadOwner =
      thread.superThreadOwnerId !== null &&
      Number(thread.superThreadOwnerId) === userId;

    if (!isThreadOwner && !isSuperThreadOwner) {
      client.release();
      return res.status(403).json({
        error:
          "Only the subthread owner or superthread owner can delete this thread",
      });
    }

    await client.query("BEGIN");
    await client.query("DELETE FROM comments WHERE subthread_id = $1", [
      subthreadId,
    ]);
    await client.query("DELETE FROM subthreads WHERE id = $1", [subthreadId]);
    await client.query("COMMIT");

    return res.status(200).json({ deletedId: subthreadId });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
});

app.delete("/api/superthreads/:id", requireAuth, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const superthreadId = Number(req.params.id);
    if (!Number.isInteger(superthreadId) || superthreadId <= 0) {
      return res.status(400).json({ error: "Invalid superthread ID" });
    }

    await client.query("BEGIN");

    const { rows } = await client.query(
      `SELECT id, user_id AS "ownerId"
       FROM superthreads
       WHERE id = $1
       FOR UPDATE`,
      [superthreadId],
    );

    const thread = rows[0];
    if (!thread) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Superthread not found" });
    }

    if (
      thread.ownerId === null ||
      Number(thread.ownerId) !== Number(req.user.id)
    ) {
      await client.query("ROLLBACK");
      return res
        .status(403)
        .json({ error: "Only the superthread owner can delete this" });
    }

    await client.query(
      `DELETE FROM comments
       WHERE subthread_id IN (
         SELECT id FROM subthreads WHERE super_thread_id = $1
       )`,
      [superthreadId],
    );
    await client.query("DELETE FROM subthreads WHERE super_thread_id = $1", [
      superthreadId,
    ]);
    await client.query("DELETE FROM superthreads WHERE id = $1", [
      superthreadId,
    ]);

    await client.query("COMMIT");
    return res.status(200).json({ deletedId: superthreadId });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
});
// 0. Check 2FA status & remaining recovery codes
app.get("/api/auth/2fa/status", requireAuth, async (req, res, next) => {
  try {
    const { rows: userRows } = await pool.query(
      `SELECT totp_enabled, totp_secret_enc
       FROM users
       WHERE id = $1`,
      [req.user.id],
    );
    const user = userRows[0];
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    const { rows: countRows } = await pool.query(
      `SELECT COUNT(*)::int AS remaining
       FROM user_recovery_codes
       WHERE user_id = $1 AND used_at IS NULL`,
      [req.user.id],
    );

    return res.json({
      enabled: Boolean(user.totp_enabled),
      pendingEnrollment: !user.totp_enabled && Boolean(user.totp_secret_enc),
      remainingRecoveryCodes: countRows[0]?.remaining ?? 0,
    });
  } catch (err) {
    return next(err);
  }
});

// 4. Regenerate one-time recovery codes
app.post(
  "/api/auth/2fa/recovery-codes/regenerate",
  requireAuth,
  async (req, res, next) => {
    const client = await pool.connect();
    try {
      const { rows: userRows } = await client.query(
        `SELECT totp_enabled FROM users WHERE id = $1 FOR UPDATE`,
        [req.user.id],
      );
      if (!userRows[0]?.totp_enabled) {
        return res.status(400).json({ error: "2FA is not enabled" });
      }

      const { plainCodes, hashedCodes } = await generateRecoveryCodes(8);

      await client.query("BEGIN");
      await client.query(`DELETE FROM user_recovery_codes WHERE user_id = $1`, [
        req.user.id,
      ]);
      for (const codeHash of hashedCodes) {
        await client.query(
          `INSERT INTO user_recovery_codes (user_id, code_hash) VALUES ($1, $2)`,
          [req.user.id, codeHash],
        );
      }
      await client.query("COMMIT");

      return res.json({ recoveryCodes: plainCodes });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      return next(err);
    } finally {
      client.release();
    }
  },
);

// 5. Disable 2FA (requires password + TOTP or recovery code)
app.post("/api/auth/2fa/disable", requireAuth, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const password = String(req.body?.password ?? "");
    const code = String(req.body?.code ?? "").trim();
    if (!password || !code) {
      return res
        .status(400)
        .json({ error: "Password and verification code are required" });
    }

    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT password_hash, totp_enabled, totp_secret_enc
       FROM users
       WHERE id = $1
       FOR UPDATE`,
      [req.user.id],
    );
    const user = rows[0];
    if (!user || !user.totp_enabled || !user.totp_secret_enc) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "2FA is not enabled" });
    }

    const passwordValid = await argon2.verify(user.password_hash, password);
    if (!passwordValid) {
      await client.query("ROLLBACK");
      return res.status(401).json({ error: "Invalid password" });
    }

    const secret = decryptTotpSecret(user.totp_secret_enc);
    const totpResult = await verifyTotpCode(secret, code);
    let codeValid = totpResult.valid;

    if (!codeValid) {
      const { rows: recoveryRows } = await client.query(
        `SELECT id, code_hash
         FROM user_recovery_codes
         WHERE user_id = $1 AND used_at IS NULL
         FOR UPDATE`,
        [req.user.id],
      );
      const normalizedCode = code.toUpperCase();
      for (const row of recoveryRows) {
        if (await argon2.verify(row.code_hash, normalizedCode)) {
          await client.query(
            `UPDATE user_recovery_codes SET used_at = NOW() WHERE id = $1`,
            [row.id],
          );
          codeValid = true;
          break;
        }
      }
    }

    if (!codeValid) {
      await client.query("ROLLBACK");
      return res
        .status(401)
        .json({ error: "Invalid authenticator or recovery code" });
    }

    await client.query(`DELETE FROM user_recovery_codes WHERE user_id = $1`, [
      req.user.id,
    ]);
    await client.query(`DELETE FROM auth_2fa_challenges WHERE user_id = $1`, [
      req.user.id,
    ]);
    await client.query(
      `UPDATE users
       SET totp_enabled = FALSE, totp_secret_enc = NULL, totp_last_step = NULL
       WHERE id = $1`,
      [req.user.id],
    );
    await client.query("COMMIT");

    return res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
});

app.use(errorHandler);

await initDb();
app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
