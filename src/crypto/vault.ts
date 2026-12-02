import type { StoredCredentials } from "../types.js";

const IV_LENGTH = 12;
const SALT_LENGTH = 16;
const VERSION_V1 = "v1:";
const VERSION_V2 = "v2:";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function ensureMasterKey(masterKey: string): Uint8Array {
  if (!masterKey || masterKey.trim().length < 16) {
    throw new Error("VAULT_MASTER_KEY must be configured with at least 16 characters");
  }
  return new TextEncoder().encode(masterKey);
}

async function deriveLegacyV1Key(masterKey: string): Promise<CryptoKey> {
  const encoded = ensureMasterKey(masterKey);
  const hash = await crypto.subtle.digest("SHA-256", encoded);
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

/**
 * Derive an account-isolated AES-256-GCM subkey using HKDF-SHA256 bound to:
 * - VAULT_MASTER_KEY (IKM)
 * - Random 16-byte per-record salt
 * - Account isolation context (accountId) as HKDF info + AES-GCM AAD
 *
 * Ciphertext encrypted for Account A CANNOT be decrypted under Account B's context.
 */
async function deriveIsolatedV2Key(
  masterKey: string,
  salt: Uint8Array,
  accountContext: string,
): Promise<CryptoKey> {
  const ikm = ensureMasterKey(masterKey);
  const baseKey = await crypto.subtle.importKey("raw", ikm, "HKDF", false, [
    "deriveKey",
  ]);
  const info = new TextEncoder().encode(`colab-pool-mcp:vault:v2:${accountContext}`);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info,
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptCredentials(
  credentials: StoredCredentials,
  masterKey: string,
  accountContext?: string,
): Promise<string> {
  const plaintext = new TextEncoder().encode(JSON.stringify(credentials));

  // v2: per-account isolated HKDF-SHA256 subkey + random salt + random IV + AAD binding
  if (accountContext && accountContext.trim().length > 0) {
    const salt = new Uint8Array(SALT_LENGTH);
    const iv = new Uint8Array(IV_LENGTH);
    crypto.getRandomValues(salt);
    crypto.getRandomValues(iv);
    const key = await deriveIsolatedV2Key(masterKey, salt, accountContext);
    const aad = new TextEncoder().encode(`account:${accountContext}`);
    const ciphertext = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: aad },
        key,
        plaintext,
      ),
    );
    const combined = new Uint8Array(
      salt.byteLength + iv.byteLength + ciphertext.byteLength,
    );
    combined.set(salt, 0);
    combined.set(iv, salt.byteLength);
    combined.set(ciphertext, salt.byteLength + iv.byteLength);
    return `${VERSION_V2}${toBase64(combined)}`;
  }

  // Fallback v1 when accountContext not provided
  const key = await deriveLegacyV1Key(masterKey);
  const iv = new Uint8Array(IV_LENGTH);
  crypto.getRandomValues(iv);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext),
  );
  const combined = new Uint8Array(iv.byteLength + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(ciphertext, iv.byteLength);
  return `${VERSION_V1}${toBase64(combined)}`;
}

export async function decryptCredentials(
  encryptedPayload: string,
  masterKey: string,
  accountContext?: string,
): Promise<StoredCredentials> {
  let plaintextBuf: ArrayBuffer;

  if (encryptedPayload.startsWith(VERSION_V2)) {
    if (!accountContext || accountContext.trim().length === 0) {
      throw new Error("Account isolation context is required to decrypt v2 credentials");
    }
    const combined = fromBase64(encryptedPayload.slice(VERSION_V2.length));
    if (combined.byteLength <= SALT_LENGTH + IV_LENGTH) {
      throw new Error("Corrupted v2 encrypted credential payload");
    }
    const salt = combined.slice(0, SALT_LENGTH);
    const iv = combined.slice(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
    const ciphertext = combined.slice(SALT_LENGTH + IV_LENGTH);
    const key = await deriveIsolatedV2Key(masterKey, salt, accountContext);
    const aad = new TextEncoder().encode(`account:${accountContext}`);
    plaintextBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      key,
      ciphertext,
    );
  } else if (encryptedPayload.startsWith(VERSION_V1)) {
    const key = await deriveLegacyV1Key(masterKey);
    const combined = fromBase64(encryptedPayload.slice(VERSION_V1.length));
    if (combined.byteLength <= IV_LENGTH) {
      throw new Error("Corrupted v1 encrypted credential payload");
    }
    const iv = combined.slice(0, IV_LENGTH);
    const ciphertext = combined.slice(IV_LENGTH);
    plaintextBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      ciphertext,
    );
  } else {
    throw new Error("Unsupported encrypted credential payload format");
  }

  const parsed = JSON.parse(new TextDecoder().decode(plaintextBuf)) as StoredCredentials;
  if (!parsed || typeof parsed.refresh_token !== "string" || !parsed.refresh_token) {
    throw new Error("Decrypted credentials missing refresh_token");
  }
  return parsed;
}

export function getVaultKeyVersion(encryptedPayload: string): "v2-hkdf-isolated" | "v1-shared" | "unknown" {
  if (encryptedPayload.startsWith(VERSION_V2)) return "v2-hkdf-isolated";
  if (encryptedPayload.startsWith(VERSION_V1)) return "v1-shared";
  return "unknown";
}

/**
 * Encrypt any JSON-serializable secret object (e.g. Rclone remote config) under an
 * isolated v2 HKDF-SHA256 + AES-256-GCM subkey bound to `isolationContext`.
 */
export async function encryptSecretObject<T>(
  payload: T,
  masterKey: string,
  isolationContext: string,
): Promise<string> {
  if (!isolationContext || isolationContext.trim().length === 0) {
    throw new Error("isolationContext is required for encryptSecretObject");
  }
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const salt = new Uint8Array(SALT_LENGTH);
  const iv = new Uint8Array(IV_LENGTH);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);
  const key = await deriveIsolatedV2Key(masterKey, salt, isolationContext);
  const aad = new TextEncoder().encode(`context:${isolationContext}`);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      key,
      plaintext,
    ),
  );
  const combined = new Uint8Array(
    salt.byteLength + iv.byteLength + ciphertext.byteLength,
  );
  combined.set(salt, 0);
  combined.set(iv, salt.byteLength);
  combined.set(ciphertext, salt.byteLength + iv.byteLength);
  return `${VERSION_V2}${toBase64(combined)}`;
}

/** Decrypt a v2 HKDF-isolated secret object bound to `isolationContext`. */
export async function decryptSecretObject<T>(
  encryptedPayload: string,
  masterKey: string,
  isolationContext: string,
): Promise<T> {
  if (!encryptedPayload.startsWith(VERSION_V2)) {
    throw new Error("Unsupported encrypted secret object format (v2 required)");
  }
  if (!isolationContext || isolationContext.trim().length === 0) {
    throw new Error("isolationContext is required to decrypt v2 secret object");
  }
  const combined = fromBase64(encryptedPayload.slice(VERSION_V2.length));
  if (combined.byteLength <= SALT_LENGTH + IV_LENGTH) {
    throw new Error("Corrupted v2 encrypted secret object");
  }
  const salt = combined.slice(0, SALT_LENGTH);
  const iv = combined.slice(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
  const ciphertext = combined.slice(SALT_LENGTH + IV_LENGTH);
  const key = await deriveIsolatedV2Key(masterKey, salt, isolationContext);
  const aad = new TextEncoder().encode(`context:${isolationContext}`);
  const plaintextBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    key,
    ciphertext,
  );
  return JSON.parse(new TextDecoder().decode(plaintextBuf)) as T;
}

/** Generate PKCE code_verifier and S256 code_challenge for OAuth2 flows. */
export async function generatePkcePair(): Promise<{
  verifier: string;
  challenge: string;
}> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const verifier = toBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  const challenge = toBase64(digest)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return { verifier, challenge };
}

/** Redact any accidental credential substrings from error messages before persistence or output. */
export function sanitizeErrorMessage(input: unknown): string {
  const raw = input instanceof Error ? input.message : String(input ?? "Unknown error");
  return raw
    .replace(/ya29\.[A-Za-z0-9._-]+/g, "[REDACTED_ACCESS_TOKEN]")
    .replace(/1\/\/[A-Za-z0-9._-]+/g, "[REDACTED_REFRESH_TOKEN]")
    .replace(/GOCSPX-[A-Za-z0-9._-]+/g, "[REDACTED_CLIENT_SECRET]")
    .replace(/(colab-runtime-proxy-token|access_token|refresh_token|client_secret|token)=([^&\s"']+)/gi, "$1=[REDACTED]")
    .replace(/"(refresh_token|access_token|client_secret|secret_access_key|password|pass|token)"\s*:\s*"[^"]*"/gi, '"$1":"[REDACTED]"')
    .replace(/\b(secret_access_key|client_secret|password|pass)\s*=\s*\S+/gi, "$1=[REDACTED]")
    .slice(0, 500);
}

/** Constant-time string comparison for API keys and admin tokens. */
export function timingSafeEqual(a: string, b: string): boolean {
  const ab = new TextEncoder().encode(a);
  const bb = new TextEncoder().encode(b);
  const maxLen = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}
