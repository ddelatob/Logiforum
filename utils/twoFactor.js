import crypto from "node:crypto";
import argon2 from "argon2";
import { generateSecret, generateURI, verify } from "otplib";

function getEncKey() {
  const raw = process.env.TOTP_ENC_KEY || "";
  const key = Buffer.from(raw, "hex");
  if (key.length !== 32) {
    throw new Error("TOTP_ENC_KEY must be a 32-byte hex string");
  }
  return key;
}

export function encryptTotpSecret(secret) {
  const key = getEncKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

export function decryptTotpSecret(payload) {
  const key = getEncKey();
  const [ivHex, tagHex, encHex] = String(payload).split(":");
  if (!ivHex || !tagHex || !encHex) {
    throw new Error("Malformed encrypted TOTP secret");
  }
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex"),
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([
    decipher.update(Buffer.from(encHex, "hex")),
    decipher.final(),
  ]).toString("utf8");
}

export function createTotpEnrollment(username) {
  const secret = generateSecret();
  const uri = generateURI({
    issuer: "LogiForum",
    label: username,
    secret,
  });
  return { secret, uri };
}

export async function verifyTotpCode(secret, token) {
  const clean = String(token ?? "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) {
    return { valid: false, delta: null };
  }
  return verify({
    secret,
    token: clean,
    epochTolerance: 30,
  });
}

export function hashChallengeToken(rawToken) {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export async function generateRecoveryCodes(count = 8) {
  const plainCodes = [];
  const hashedCodes = [];

  for (let i = 0; i < count; i++) {
    const partA = crypto.randomBytes(2).toString("hex").toUpperCase();
    const partB = crypto.randomBytes(2).toString("hex").toUpperCase();
    const code = `${partA}-${partB}`;
    plainCodes.push(code);
    hashedCodes.push(await argon2.hash(code));
  }

  return { plainCodes, hashedCodes };
}
