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

app.use(cookieParser());

app.get("/admin", requireAuth, requireAdmin, (_req, res) => {
  res.sendFile(path.join(__dirname, "storage", "admin.html"));
});

app.use(express.static(path.join(__dirname, "public")));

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

    const sessionUser = await getOptionalSessionUser(req);
    return res.json({
      subthreads: rows,
      query: rawQuery,
      isAdmin: Boolean(sessionUser?.is_admin),
    });
  } catch (err) {
    return next(err);
  }
});

app.post(
  "/api/subthreads",
  requireAuth,
  requireCapability("can_create_subthreads", "subthread_creation"),
  async (req, res, next) => {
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
      if (superThread.is_locked && !req.user.is_admin) {
        return res.status(423).json({ error: "This superthread is locked." });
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
  },
);

app.post(
  "/api/superthreads",
  requireAuth,
  requireCapability("can_create_superthreads", "superthread_creation"),
  async (req, res) => {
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
  },
);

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

    return res.json({
      superthreads: rows,
      isAdmin: Boolean(sessionUser?.is_admin),
    });
  } catch (err) {
    return next(err);
  }
});

app.post("/api/auth/signup", async (req, res) => {
  try {
    const { username, email, password } = req.body ?? {};
    const normalizedUsername =
      typeof username === "string" ? username.trim().toLowerCase() : "";
    const normalizedEmail =
      typeof email === "string" ? email.trim().toLowerCase() : "";
    if (
      !/^[a-z0-9_.-]{3,32}$/.test(normalizedUsername) ||
      !validator.isEmail(normalizedEmail) ||
      typeof password !== "string" ||
      password.length < 12 ||
      password.length > 128
    ) {
      return res.status(400).json({ error: "Invalid registration details" });
    }

    const { rows: lockedRows } = await pool.query(
      `SELECT lock_key
       FROM site_locks
       WHERE is_locked = TRUE
         AND lock_key = ANY($1::text[])`,
      [["all_changes", "signups"]],
    );
    if (lockedRows.length > 0) {
      return res.status(423).json({ error: "New account registration is locked" });
    }

    const { rowCount: blocked } = await pool.query(
      `SELECT 1
       FROM signup_blocks
       WHERE (identifier_type = 'email' AND normalized_identifier = $1)
          OR (identifier_type = 'username' AND normalized_identifier = $2)
       LIMIT 1`,
      [normalizedEmail, normalizedUsername],
    );
    if (blocked > 0) {
      return res.status(403).json({ error: "Registration cannot be completed" });
    }

    const { rowCount: existing } = await pool.query(
      `SELECT 1
       FROM users
       WHERE LOWER(username) = $1 OR LOWER(email) = $2
       LIMIT 1`,
      [normalizedUsername, normalizedEmail],
    );
    if (existing > 0) {
      return res.status(409).json({ error: "Username or email already in use" });
    }

    const passwordHash = await argon2.hash(password, {
      type: argon2.argon2id,
    });

    const { rows } = await pool.query(
      `INSERT INTO users (username, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, username, email, is_admin, created_at`,
      [normalizedUsername, normalizedEmail, passwordHash],
    );

    const user = rows[0];
    await createSessionAndSetCookie(res, user.id);

    return res.status(201).json({ user: formatUser(user) });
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
      `SELECT id, username, email, password_hash, totp_enabled, is_admin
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
      user: formatUser(user),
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
    `SELECT c.id, c.user_id, u.username, u.email, u.totp_secret_enc,
            u.totp_enabled, u.totp_last_step, u.is_admin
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
      user: formatUser({
        id: challenge.user_id,
        username: challenge.username,
        email: challenge.email,
        is_admin: challenge.is_admin,
      }),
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
      `SELECT u.id, u.username, u.email, u.avatar_filename, u.is_admin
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
      `SELECT u.id, u.username, u.email, u.avatar_filename, u.is_admin,
              u.can_create_superthreads, u.can_create_subthreads,
              u.can_comment, u.is_suspended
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
    isAdmin: Boolean(row.is_admin),
  };
}

function requireAdmin(req, res, next) {
  if (!req.user?.is_admin) {
    return res.status(403).json({ error: "Administrator access required" });
  }
  return next();
}

async function writeAdminAudit(client, req, action, entityType, entityId, details = {}) {
  await client.query(
    `INSERT INTO admin_audit_log
       (actor_user_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [
      req.user.id,
      action,
      entityType,
      entityId === null ? null : String(entityId),
      JSON.stringify(details),
    ],
  );
}

const ADMIN_LIST_PAGE_SIZE = 25;

function getAdminListParams(req, res) {
  const rawPage = req.query.page;
  const page = rawPage === undefined ? 1 : Number(rawPage);
  const rawQuery = req.query.q === undefined ? "" : req.query.q;
  if (
    (rawPage !== undefined && typeof rawPage !== "string") ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 1000000 ||
    typeof rawQuery !== "string" ||
    rawQuery.length > 100
  ) {
    res.status(400).json({ error: "Invalid page or search query." });
    return null;
  }

  const query = rawQuery.trim();
  return {
    page,
    query,
    limit: ADMIN_LIST_PAGE_SIZE,
    offset: (page - 1) * ADMIN_LIST_PAGE_SIZE,
    pattern: query ? `%${escapeLikePattern(query)}%` : null,
    userPattern: query
      ? `${escapeLikePattern(query.toLowerCase())}%`
      : null,
  };
}

function formatAdminPage(rows, totalItems, page) {
  const totalPages = Math.ceil(totalItems / ADMIN_LIST_PAGE_SIZE);
  const safePage = Math.min(page, Math.max(totalPages, 1));
  return {
    items: rows,
    page: safePage,
    pageSize: ADMIN_LIST_PAGE_SIZE,
    totalItems,
    totalPages,
  };
}

function requireCapability(permission, lockKey) {
  return async (req, res, next) => {
    try {
      if (req.user?.is_admin) return next();
      if (req.user?.is_suspended) {
        return res.status(403).json({ error: "This account is suspended" });
      }
      if (!req.user?.[permission]) {
        return res.status(403).json({ error: "This action is not permitted" });
      }

      return await checkSiteMutationLocks(req, res, next, lockKey);
    } catch (err) {
      return next(err);
    }
  };
}

async function checkSiteMutationLocks(req, res, next, lockKey) {
  if (req.user?.is_admin) return next();
  const { rows } = await pool.query(
    `SELECT lock_key
     FROM site_locks
     WHERE is_locked = TRUE
       AND lock_key = ANY($1::text[])`,
    [["all_changes", lockKey]],
  );
  if (rows.length > 0) {
    return res.status(423).json({ error: "This action is currently locked" });
  }
  return next();
}

function requireSiteMutation(lockKey) {
  return async (req, res, next) => {
    try {
      if (req.user?.is_admin) return next();
      if (req.user?.is_suspended) {
        return res.status(403).json({ error: "This account is suspended" });
      }
      return await checkSiteMutationLocks(req, res, next, lockKey);
    } catch (err) {
      return next(err);
    }
  };
}

function requireProfileChanges(req, res, next) {
  return requireSiteMutation("profile_changes")(req, res, next);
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
app.patch(
  "/api/profile",
  requireAuth,
  requireProfileChanges,
  async (req, res, next) => {
  try {
    const rawUsername =
      typeof req.body?.username === "string" ? req.body.username.trim() : null;
    const rawEmail =
      typeof req.body?.email === "string"
        ? req.body.email.trim().toLowerCase()
        : null;

    const nextUsername =
      rawUsername !== null ? rawUsername.toLowerCase() : req.user.username;
    const nextEmail = rawEmail !== null ? rawEmail : req.user.email;

    if (!/^[a-z0-9_.-]{3,32}$/.test(nextUsername)) {
      return res
        .status(400)
        .json({ error: "Username must be 3–32 letters, numbers, dots, underscores, or hyphens" });
    }

    if (!validator.isEmail(nextEmail, { require_tld: true })) {
      return res.status(400).json({ error: "Valid email is required" });
    }

    const { rows } = await pool.query(
      `UPDATE users
       SET username = $1, email = $2
       WHERE id = $3
       RETURNING id, username, email, avatar_filename, is_admin`,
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
  },
);

// Upload new avatar image
app.post(
  "/api/profile/avatar",
  requireAuth,
  requireProfileChanges,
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
         RETURNING id, username, email, avatar_filename, is_admin`,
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

app.post("/api/profile/password", requireAuth, async (req, res, next) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body ?? {};
    if (
      typeof currentPassword !== "string" ||
      typeof newPassword !== "string" ||
      typeof confirmPassword !== "string" ||
      newPassword.length < 12 ||
      newPassword.length > 128
    ) {
      return res.status(400).json({
        error: "Enter your current password and a new password of 12–128 characters.",
      });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: "New passwords do not match." });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({
        error: "Choose a new password different from your current password.",
      });
    }

    const { rows } = await pool.query(
      "SELECT password_hash FROM users WHERE id = $1",
      [req.user.id],
    );
    if (!rows[0] || !(await argon2.verify(rows[0].password_hash, currentPassword))) {
      return res.status(401).json({ error: "Current password is incorrect." });
    }

    const passwordHash = await argon2.hash(newPassword, {
      type: argon2.argon2id,
    });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("UPDATE users SET password_hash = $1 WHERE id = $2", [
        passwordHash,
        req.user.id,
      ]);
      await client.query(
        "DELETE FROM sessions WHERE user_id = $1 AND sid <> $2",
        [req.user.id, req.cookies.sid],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

app.get("/api/admin/state", requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const [superthreads, subthreads, comments, locks] = await Promise.all([
      pool.query(
        `SELECT st.id, st.title, st.user_id, u.username AS author,
                st.is_locked, st.created_at
         FROM superthreads st
         LEFT JOIN users u ON u.id = st.user_id
         ORDER BY st.created_at DESC, st.id DESC`,
      ),
      pool.query(
        `SELECT sub.id, sub.super_thread_id, sub.title, sub.user_id,
                u.username AS author, sub.is_locked, sub.created_at
         FROM subthreads sub
         LEFT JOIN users u ON u.id = sub.user_id
         ORDER BY sub.created_at DESC, sub.id DESC`,
      ),
      pool.query(
        `SELECT c.id, c.subthread_id, c.parent_comment_id,
                LEFT(c.body, 2000) AS body,
                LENGTH(c.body) > 2000 AS "bodyTruncated",
                c.user_id,
                u.username AS author, c.is_locked, c.created_at
         FROM comments c
         LEFT JOIN users u ON u.id = c.user_id
         ORDER BY c.created_at DESC, c.id DESC
         LIMIT 500`,
      ),
      pool.query(
        "SELECT lock_key, is_locked, updated_at FROM site_locks ORDER BY lock_key",
      ),
    ]);

    return res.json({
      superthreads: superthreads.rows,
      subthreads: subthreads.rows,
      comments: comments.rows,
      locks: locks.rows,
    });
  } catch (err) {
    return next(err);
  }
});

app.get("/api/admin/users", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const list = getAdminListParams(req, res);
    if (!list) return;
    const where = list.userPattern
      ? "WHERE LOWER(username) LIKE $1 OR LOWER(email) LIKE $1"
      : "";
    const countParams = list.userPattern ? [list.userPattern] : [];
    const { rows: countRows } = await pool.query(
      `SELECT COUNT(*)::int AS total FROM users ${where}`,
      countParams,
    );
    const totalItems = countRows[0].total;
    const page = Math.min(
      list.page,
      Math.max(Math.ceil(totalItems / list.limit), 1),
    );
    const params = [...countParams, list.limit, (page - 1) * list.limit];
    const limitParam = `$${countParams.length + 1}`;
    const offsetParam = `$${countParams.length + 2}`;
    const { rows } = await pool.query(
      `SELECT id, username, email, is_admin, can_create_superthreads,
              can_create_subthreads, can_comment, is_suspended, created_at
       FROM users
       ${where}
       ORDER BY created_at DESC, id DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params,
    );
    return res.json(formatAdminPage(rows, totalItems, page));
  } catch (err) {
    return next(err);
  }
});

app.get(
  "/api/admin/signup-blocks",
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    try {
      const list = getAdminListParams(req, res);
      if (!list) return;
      const where = list.pattern
        ? `WHERE normalized_identifier ILIKE $1 OR reason ILIKE $1`
        : "";
      const countParams = list.pattern ? [list.pattern] : [];
      const { rows: countRows } = await pool.query(
        `SELECT COUNT(*)::int AS total FROM signup_blocks ${where}`,
        countParams,
      );
      const totalItems = countRows[0].total;
      const page = Math.min(
        list.page,
        Math.max(Math.ceil(totalItems / list.limit), 1),
      );
      const params = [...countParams, list.limit, (page - 1) * list.limit];
      const limitParam = `$${countParams.length + 1}`;
      const offsetParam = `$${countParams.length + 2}`;
      const { rows } = await pool.query(
        `SELECT id, identifier_type, normalized_identifier, reason, created_at
         FROM signup_blocks
         ${where}
         ORDER BY created_at DESC, id DESC
         LIMIT ${limitParam} OFFSET ${offsetParam}`,
        params,
      );
      return res.json(formatAdminPage(rows, totalItems, page));
    } catch (err) {
      return next(err);
    }
  },
);

app.get("/api/admin/audit", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const list = getAdminListParams(req, res);
    if (!list) return;
    const where = list.pattern
      ? `WHERE log.action ILIKE $1
           OR log.entity_type ILIKE $1
           OR COALESCE(log.entity_id, '') ILIKE $1
           OR COALESCE(u.username, '') ILIKE $1`
      : "";
    const countParams = list.pattern ? [list.pattern] : [];
    const { rows: countRows } = await pool.query(
      `SELECT COUNT(*)::int AS total
       FROM admin_audit_log log
       LEFT JOIN users u ON u.id = log.actor_user_id
       ${where}`,
      countParams,
    );
    const totalItems = countRows[0].total;
    const page = Math.min(
      list.page,
      Math.max(Math.ceil(totalItems / list.limit), 1),
    );
    const params = [...countParams, list.limit, (page - 1) * list.limit];
    const limitParam = `$${countParams.length + 1}`;
    const offsetParam = `$${countParams.length + 2}`;
    const { rows } = await pool.query(
      `SELECT log.id, log.action, log.entity_type, log.entity_id,
              log.details, log.created_at, u.username AS actor
       FROM admin_audit_log log
       LEFT JOIN users u ON u.id = log.actor_user_id
       ${where}
       ORDER BY log.created_at DESC, log.id DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      params,
    );
    return res.json(formatAdminPage(rows, totalItems, page));
  } catch (err) {
    return next(err);
  }
});

app.patch(
  "/api/admin/users/:id/permissions",
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    const userId = Number(req.params.id);
    const {
      canCreateSuperthreads,
      canCreateSubthreads,
      canComment,
      isSuspended,
    } = req.body ?? {};
    const values = [
      canCreateSuperthreads,
      canCreateSubthreads,
      canComment,
      isSuspended,
    ];
    if (
      !Number.isSafeInteger(userId) ||
      userId <= 0 ||
      values.some((value) => typeof value !== "boolean")
    ) {
      return res.status(400).json({ error: "Invalid user permissions." });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        "SELECT id, username, is_admin FROM users WHERE id = $1 FOR UPDATE",
        [userId],
      );
      if (!rows[0]) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "User not found." });
      }
      if (rows[0].is_admin) {
        await client.query("ROLLBACK");
        return res
          .status(403)
          .json({ error: "Administrator permissions cannot be changed here." });
      }

      await client.query(
        `UPDATE users
         SET can_create_superthreads = $1,
             can_create_subthreads = $2,
             can_comment = $3,
             is_suspended = $4
         WHERE id = $5`,
        [...values, userId],
      );
      await writeAdminAudit(
        client,
        req,
        "update_permissions",
        "user",
        userId,
        { username: rows[0].username, permissions: values },
      );
      await client.query("COMMIT");
      return res.json({ ok: true });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      return next(err);
    } finally {
      client.release();
    }
  },
);

app.delete(
  "/api/admin/users/:id",
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    const userId = Number(req.params.id);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return res.status(400).json({ error: "Invalid user ID." });
    }
    if (userId === Number(req.user.id)) {
      return res.status(400).json({ error: "You cannot delete your own account." });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        "SELECT id, username, avatar_filename, is_admin FROM users WHERE id = $1 FOR UPDATE",
        [userId],
      );
      const user = rows[0];
      if (!user) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "User not found." });
      }
      if (user.is_admin) {
        await client.query("ROLLBACK");
        return res.status(403).json({ error: "Administrator accounts are protected." });
      }

      await client.query("DELETE FROM superthreads WHERE user_id = $1", [userId]);
      await client.query("DELETE FROM subthreads WHERE user_id = $1", [userId]);
      await client.query("DELETE FROM comments WHERE user_id = $1", [userId]);
      await client.query("DELETE FROM users WHERE id = $1", [userId]);
      await writeAdminAudit(client, req, "delete", "user", userId, {
        username: user.username,
      });
      await client.query("COMMIT");

      if (
        user.avatar_filename &&
        AVATAR_FILENAME_REGEX.test(user.avatar_filename)
      ) {
        fs.promises
          .unlink(path.join(AVATARS_DIR, user.avatar_filename))
          .catch((unlinkErr) => {
            if (unlinkErr.code !== "ENOENT") {
              console.error("Failed to remove deleted user's avatar:", unlinkErr);
            }
          });
      }
      return res.json({ deletedId: userId });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      return next(err);
    } finally {
      client.release();
    }
  },
);

const ADMIN_RESOURCE_TABLES = new Set(["superthreads", "subthreads", "comments"]);
const ADMIN_LOCK_KEYS = new Set([
  "all_changes",
  "signups",
  "profile_changes",
  "superthread_creation",
  "subthread_creation",
  "comment_creation",
]);

app.patch(
  "/api/admin/locks/:key",
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    const lockKey = req.params.key;
    const isLocked = req.body?.isLocked;
    if (!ADMIN_LOCK_KEYS.has(lockKey) || typeof isLocked !== "boolean") {
      return res.status(400).json({ error: "Invalid site lock." });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO site_locks (lock_key, is_locked, updated_by, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (lock_key)
         DO UPDATE SET is_locked = EXCLUDED.is_locked,
                       updated_by = EXCLUDED.updated_by,
                       updated_at = NOW()`,
        [lockKey, isLocked, req.user.id],
      );
      await writeAdminAudit(client, req, "set_lock", "site", lockKey, {
        isLocked,
      });
      await client.query("COMMIT");
      return res.json({ lockKey, isLocked });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      return next(err);
    } finally {
      client.release();
    }
  },
);

app.patch(
  "/api/admin/resources/:type/:id/lock",
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    const { type } = req.params;
    const id = Number(req.params.id);
    const isLocked = req.body?.isLocked;
    if (
      !ADMIN_RESOURCE_TABLES.has(type) ||
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      typeof isLocked !== "boolean"
    ) {
      return res.status(400).json({ error: "Invalid resource lock." });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rowCount } = await client.query(
        `UPDATE ${type} SET is_locked = $1 WHERE id = $2`,
        [isLocked, id],
      );
      if (rowCount === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Resource not found." });
      }
      await writeAdminAudit(client, req, "set_lock", type, id, { isLocked });
      await client.query("COMMIT");
      return res.json({ id, type, isLocked });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      return next(err);
    } finally {
      client.release();
    }
  },
);

app.delete(
  "/api/admin/resources/:type/:id",
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    const { type } = req.params;
    const id = Number(req.params.id);
    if (
      !ADMIN_RESOURCE_TABLES.has(type) ||
      !Number.isSafeInteger(id) ||
      id <= 0
    ) {
      return res.status(400).json({ error: "Invalid resource." });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `SELECT id FROM ${type} WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (!rows[0]) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Resource not found." });
      }
      await client.query(`DELETE FROM ${type} WHERE id = $1`, [id]);
      await writeAdminAudit(client, req, "delete", type, id);
      await client.query("COMMIT");
      return res.json({ deletedId: id, type });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      return next(err);
    } finally {
      client.release();
    }
  },
);

app.post(
  "/api/admin/signup-blocks",
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    const { identifierType, identifier, reason = "" } = req.body ?? {};
    const normalizedIdentifier =
      typeof identifier === "string" ? identifier.trim().toLowerCase() : "";
    const cleanReason = typeof reason === "string" ? reason.trim() : null;
    const validIdentifier =
      (identifierType === "email" &&
        validator.isEmail(normalizedIdentifier, { require_tld: true })) ||
      (identifierType === "username" &&
        /^[a-z0-9_.-]{3,32}$/.test(normalizedIdentifier));
    if (
      !validIdentifier ||
      cleanReason === null ||
      cleanReason.length > 500
    ) {
      return res.status(400).json({ error: "Invalid signup block." });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `INSERT INTO signup_blocks
           (identifier_type, normalized_identifier, reason, created_by)
         VALUES ($1, $2, $3, $4)
         RETURNING id, identifier_type, normalized_identifier, reason, created_at`,
        [identifierType, normalizedIdentifier, cleanReason, req.user.id],
      );
      await writeAdminAudit(
        client,
        req,
        "block_signup",
        "signup_block",
        rows[0].id,
        { identifierType, identifier: normalizedIdentifier },
      );
      await client.query("COMMIT");
      return res.status(201).json({ signupBlock: rows[0] });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      if (err.code === "23505") {
        return res.status(409).json({ error: "That signup identifier is already blocked." });
      }
      return next(err);
    } finally {
      client.release();
    }
  },
);

app.delete(
  "/api/admin/signup-blocks/:id",
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Invalid signup block ID." });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `DELETE FROM signup_blocks
         WHERE id = $1
         RETURNING id, identifier_type, normalized_identifier`,
        [id],
      );
      if (!rows[0]) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Signup block not found." });
      }
      await writeAdminAudit(
        client,
        req,
        "unblock_signup",
        "signup_block",
        id,
        rows[0],
      );
      await client.query("COMMIT");
      return res.json({ deletedId: id });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      return next(err);
    } finally {
      client.release();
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
        isAdmin: Boolean(sessionUser?.is_admin),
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

    return res.json({
      comments,
      isAdmin: Boolean(sessionUser?.is_admin),
    });
  } catch (err) {
    return next(err);
  }
});

async function getOptionalSessionUser(req) {
  const sid = req.cookies?.sid;
  if (!sid) return null;

  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.is_admin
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
  requireCapability("can_comment", "comment_creation"),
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

        const { rows: parentRows } = await pool.query(
          "SELECT is_locked FROM comments WHERE id = $1 AND subthread_id = $2",
          [parentCommentId, subthreadId],
        );
        if (!parentRows[0]) {
          return res
            .status(404)
            .json({ error: "Parent comment not found in this subthread" });
        }
        if (parentRows[0].is_locked && !req.user.is_admin) {
          return res.status(423).json({ error: "This comment is locked." });
        }
      }

      const { rows: threadRows } = await pool.query(
        `SELECT sub.is_locked AS subthread_locked,
                st.is_locked AS superthread_locked
         FROM subthreads sub
         JOIN superthreads st ON st.id = sub.super_thread_id
         WHERE sub.id = $1`,
        [subthreadId],
      );
      if (!threadRows[0]) {
        return res.status(404).json({ error: "Subthread not found" });
      }
      if (
        !req.user.is_admin &&
        (threadRows[0].subthread_locked || threadRows[0].superthread_locked)
      ) {
        return res.status(423).json({ error: "This discussion is locked." });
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
  requireSiteMutation("all_changes"),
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
          c.is_locked AS "commentLocked",
          s.user_id AS "threadOwnerId",
          s.is_locked AS "threadLocked",
          st.user_id AS "superThreadOwnerId",
          st.is_locked AS "superThreadLocked"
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
      if (
        !req.user.is_admin &&
        (target.commentLocked || target.threadLocked || target.superThreadLocked)
      ) {
        return res.status(423).json({ error: "This discussion content is locked." });
      }
      if (!req.user.is_admin) {
        const { rows: lockedRows } = await pool.query(
          `WITH RECURSIVE descendants AS (
             SELECT id, is_locked
             FROM comments
             WHERE id = $1
             UNION
             SELECT child.id, child.is_locked
             FROM comments child
             JOIN descendants parent ON child.parent_comment_id = parent.id
           )
           SELECT COALESCE(BOOL_OR(is_locked), FALSE) AS has_locked_descendant
           FROM descendants`,
          [commentId],
        );
        if (lockedRows[0]?.has_locked_descendant) {
          return res
            .status(423)
            .json({ error: "A reply in this comment branch is locked." });
        }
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

app.delete(
  "/api/subthreads/:id",
  requireAuth,
  requireSiteMutation("all_changes"),
  async (req, res, next) => {
    const subthreadId = Number(req.params.id);
    if (!Number.isInteger(subthreadId) || subthreadId <= 0) {
      return res.status(400).json({ error: "Invalid subthread ID" });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `SELECT
           sub.id,
           sub.user_id AS "ownerId",
           sub.is_locked AS "threadLocked",
           st.user_id AS "superThreadOwnerId",
           st.is_locked AS "superThreadLocked",
           EXISTS (
             SELECT 1
             FROM comments c
             WHERE c.subthread_id = sub.id
               AND c.is_locked = TRUE
           ) AS "hasLockedComments"
         FROM subthreads sub
         JOIN superthreads st ON st.id = sub.super_thread_id
         WHERE sub.id = $1
         FOR UPDATE OF sub, st`,
        [subthreadId],
      );

      const thread = rows[0];
      if (!thread) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Subthread not found" });
      }
      if (
        !req.user.is_admin &&
        (thread.threadLocked ||
          thread.superThreadLocked ||
          thread.hasLockedComments)
      ) {
        await client.query("ROLLBACK");
        return res.status(423).json({ error: "This discussion is locked." });
      }

      const userId = Number(req.user.id);
      const isThreadOwner =
        thread.ownerId !== null && Number(thread.ownerId) === userId;
      const isSuperThreadOwner =
        thread.superThreadOwnerId !== null &&
        Number(thread.superThreadOwnerId) === userId;

      if (!isThreadOwner && !isSuperThreadOwner) {
        await client.query("ROLLBACK");
        return res.status(403).json({
          error:
            "Only the subthread owner or superthread owner can delete this thread",
        });
      }

      await client.query("DELETE FROM subthreads WHERE id = $1", [subthreadId]);
      await client.query("COMMIT");

      return res.status(200).json({ deletedId: subthreadId });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      return next(err);
    } finally {
      client.release();
    }
  },
);

app.delete(
  "/api/superthreads/:id",
  requireAuth,
  requireSiteMutation("all_changes"),
  async (req, res, next) => {
    const client = await pool.connect();
    try {
      const superthreadId = Number(req.params.id);
      if (!Number.isInteger(superthreadId) || superthreadId <= 0) {
        return res.status(400).json({ error: "Invalid superthread ID" });
      }

      await client.query("BEGIN");

      const { rows } = await client.query(
        `SELECT id, user_id AS "ownerId", is_locked,
              EXISTS (
                SELECT 1
                FROM subthreads sub
                JOIN comments c ON c.subthread_id = sub.id
                WHERE sub.super_thread_id = superthreads.id
                  AND c.is_locked = TRUE
              ) AS "hasLockedComments"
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
        !req.user.is_admin &&
        (thread.is_locked || thread.hasLockedComments)
      ) {
        await client.query("ROLLBACK");
        return res.status(423).json({ error: "This superthread is locked." });
      }

      if (
        !req.user.is_admin &&
        (thread.ownerId === null ||
          Number(thread.ownerId) !== Number(req.user.id))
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
  },
);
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
