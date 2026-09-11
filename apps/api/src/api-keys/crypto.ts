import crypto from "node:crypto";

export interface GeneratedApiKey {
  secretKey: string;
  keyPrefix: string;
  keyHash: string;
}

/**
 * Generates a cryptographically secure programmatic API key.
 * Format: pp_live_<43 base64url characters>
 */
export function generateApiKey(prefix = "pp_live_"): GeneratedApiKey {
  const entropy = crypto.randomBytes(32).toString("base64url");
  const secretKey = `${prefix}${entropy}`;
  const keyPrefix = secretKey.slice(0, 16);
  const keyHash = hashApiKey(secretKey);

  return {
    secretKey,
    keyPrefix,
    keyHash,
  };
}

/**
 * Computes a deterministic SHA-256 hex digest of an API key token.
 * Bearer tokens are hashed prior to database index lookup.
 */
export function hashApiKey(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Performs a constant-time comparison of two string secrets/hashes in memory.
 */
export function timingSafeBufferCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");

  if (bufA.length !== bufB.length) {
    return false;
  }

  return crypto.timingSafeEqual(bufA, bufB);
}
