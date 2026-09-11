import { describe, expect, it } from "vitest";
import {
  generateApiKey,
  hashApiKey,
  timingSafeBufferCompare,
} from "../src/api-keys/crypto.js";

describe("API Key Cryptographic Primitives", () => {
  it("generates a high-entropy API key with live prefix and deterministic hash", () => {
    const { secretKey, keyPrefix, keyHash } = generateApiKey();

    expect(secretKey.startsWith("pp_live_")).toBe(true);
    expect(keyPrefix.startsWith("pp_live_")).toBe(true);
    expect(keyPrefix.length).toBe(16);
    expect(secretKey.length).toBe(51); // "pp_live_" (8) + 43 base64url chars

    // Hash matches hashApiKey(secretKey)
    expect(hashApiKey(secretKey)).toBe(keyHash);
    expect(keyHash).toHaveLength(64); // SHA-256 hex string
  });

  it("produces different random keys on consecutive generations", () => {
    const key1 = generateApiKey();
    const key2 = generateApiKey();

    expect(key1.secretKey).not.toBe(key2.secretKey);
    expect(key1.keyPrefix).not.toBe(key2.keyPrefix);
    expect(key1.keyHash).not.toBe(key2.keyHash);
  });

  it("produces deterministic SHA-256 hashes", () => {
    const key = "pp_live_testkey1234567890abcdef1234567890abcdef";
    const hash1 = hashApiKey(key);
    const hash2 = hashApiKey(key);

    expect(hash1).toBe(hash2);
    expect(hash1).toHaveLength(64);
  });

  it("constant-time buffer compare handles matching, non-matching, and length mismatches safely", () => {
    const strA = "0123456789abcdef0123456789abcdef";
    const strB = "0123456789abcdef0123456789abcdef";
    const strC = "0123456789abcdef0123456789abcdeg";
    const strShort = "0123456789abcdef";

    expect(timingSafeBufferCompare(strA, strB)).toBe(true);
    expect(timingSafeBufferCompare(strA, strC)).toBe(false);
    expect(timingSafeBufferCompare(strA, strShort)).toBe(false);
    expect(timingSafeBufferCompare("", "")).toBe(true);
  });
});
