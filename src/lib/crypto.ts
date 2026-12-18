import type { EncryptedTripEnvelope, Trip } from '../types/trip';

const PBKDF2_ITERATIONS = 250_000;
const MIN_DECRYPT_ITERATIONS = 10_000;
const MAX_DECRYPT_ITERATIONS = 2_000_000;

export class CryptoPassphraseError extends Error {
  readonly code = 'CRYPTO_PASSPHRASE_ERROR' as const;

  constructor(message = '口令错误或加密文件已损坏') {
    super(message);
    this.name = 'CryptoPassphraseError';
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function isEncryptedEnvelope(data: unknown): data is EncryptedTripEnvelope {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const obj = data as Record<string, unknown>;
  return (
    obj.format === 'travel-plan-encrypted' &&
    obj.cipher === 'AES-256-GCM' &&
    obj.kdf === 'PBKDF2-SHA256' &&
    typeof obj.salt === 'string' &&
    typeof obj.iv === 'string' &&
    typeof obj.ciphertext === 'string'
  );
}

export async function encryptPayload<T>(
  payload: T,
  passphrase: string,
  hint?: string
): Promise<EncryptedTripEnvelope> {
  if (!passphrase || passphrase.length < 4) {
    throw new Error('加密口令至少需要 4 个字符');
  }
  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const encryptedBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);

  return {
    format: 'travel-plan-encrypted',
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    cipher: 'AES-256-GCM',
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
    hint: hint?.trim() || undefined,
    exportedAt: new Date().toISOString(),
  };
}

export async function decryptPayload(
  envelope: EncryptedTripEnvelope,
  passphrase: string
): Promise<unknown> {
  if (!passphrase) {
    throw new CryptoPassphraseError('请输入解密口令');
  }
  const rawIterations = envelope.iterations;
  if (
    typeof rawIterations === 'number' &&
    (!Number.isFinite(rawIterations) ||
      rawIterations < MIN_DECRYPT_ITERATIONS ||
      rawIterations > MAX_DECRYPT_ITERATIONS)
  ) {
    throw new Error(`加密文件迭代次数超出安全范围（${String(rawIterations)}）`);
  }
  const iterations =
    typeof rawIterations === 'number' ? Math.floor(rawIterations) : PBKDF2_ITERATIONS;

  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);

  const key = await deriveAesKey(passphrase, salt, iterations);
  try {
    const plainBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    const decoded = new TextDecoder().decode(plainBuffer);
    return JSON.parse(decoded);
  } catch {
    throw new CryptoPassphraseError('口令错误或加密文件已损坏');
  }
}

export async function encryptTrip(trip: Trip, passphrase: string, hint?: string): Promise<EncryptedTripEnvelope> {
  return encryptPayload(trip, passphrase, hint);
}

export async function decryptTrip(envelope: EncryptedTripEnvelope, passphrase: string): Promise<unknown> {
  return decryptPayload(envelope, passphrase);
}
