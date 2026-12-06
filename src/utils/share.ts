import type { QuizQuestion } from '../types/quiz'
import { parseQuizJson } from './quiz'

export const SHARE_HASH_PREFIX = '#share='
export const PBKDF2_ITERATIONS = 310_000
export const MAX_SHARE_TOKEN_CHARS = 128_000
export const MAX_SHARE_FILE_BYTES = 2 * 1024 * 1024
export const MAX_DECOMPRESSED_BYTES = 1_500_000
export const URL_LENGTH_WARNING_CHARS = 8_000

const OPEN_TOKEN_PREFIX = 'v1o.'
const ENCRYPTED_TOKEN_PREFIX = 'v1e.'
const AAD_PREFIX = 'drillmcq-share-v1e:'
const SALT_BYTES = 16
const IV_BYTES = 12
const SHA256_BYTES = 32
const MAX_QUIZ_NAME_LENGTH = 120

export interface SharedQuizPayload {
  name: string
  questions: QuizQuestion[]
}

export interface EncryptedShareFileEnvelope {
  app: 'drillmcq'
  version: 1
  encrypted: true
  alg: 'PBKDF2-SHA256/AES-256-GCM'
  iterations: number
  compressed: boolean
  salt: string
  iv: string
  ciphertext: string
}

export interface OpenShareFileEnvelope {
  app: 'drillmcq'
  version: 1
  encrypted: false
  name: string
  questions: QuizQuestion[]
}

export type ParsedShareSource =
  | { ok: true; status: 'ready'; encrypted: false; payload: SharedQuizPayload }
  | { ok: true; status: 'locked'; encrypted: true; token?: string; fileEnvelope?: EncryptedShareFileEnvelope }
  | { ok: false; error: string }

function requireSubtleCrypto(): SubtleCrypto {
  if (typeof globalThis.crypto === 'undefined' || typeof globalThis.crypto.subtle === 'undefined') {
    throw new Error(
      'Web Crypto is unavailable in this browser context. Open this site over HTTPS or localhost to share or unlock quizzes.',
    )
  }
  return globalThis.crypto.subtle
}

function toArrayBufferBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  copy.set(bytes)
  return copy
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  if (typeof globalThis.crypto === 'undefined' || typeof globalThis.crypto.getRandomValues !== 'function') {
    throw new Error('Secure random number generation is unavailable in this browser.')
  }
  const buf = new Uint8Array(new ArrayBuffer(length))
  globalThis.crypto.getRandomValues(buf)
  return buf
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(encoded: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return null
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((encoded.length + 3) % 4)
  try {
    const binary = atob(padded)
    const out = new Uint8Array(new ArrayBuffer(binary.length))
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i)
    }
    return out
  } catch {
    return null
  }
}

async function compressPayload(raw: Uint8Array<ArrayBuffer>): Promise<{
  bytes: Uint8Array<ArrayBuffer>
  compressed: boolean
}> {
  if (typeof CompressionStream === 'undefined') {
    return { bytes: raw, compressed: false }
  }
  try {
    const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))
    const buf = await new Response(stream).arrayBuffer()
    const compressedBytes = new Uint8Array(buf)
    if (compressedBytes.byteLength < raw.byteLength) {
      return { bytes: compressedBytes, compressed: true }
    }
  } catch {
    // Fall back to uncompressed UTF-8 if deflate-raw is unsupported in the host runtime.
  }
  return { bytes: raw, compressed: false }
}

async function decompressPayload(
  bytes: Uint8Array<ArrayBuffer>,
  compressed: boolean,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!compressed) {
    if (bytes.byteLength > MAX_DECOMPRESSED_BYTES) {
      throw new Error('Shared quiz exceeds the maximum allowed size.')
    }
    return bytes
  }
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decompress shared links. Please use a newer browser or share file.')
  }

  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        total += value.byteLength
        if (total > MAX_DECOMPRESSED_BYTES) {
          await reader.cancel()
          throw new Error('Shared quiz exceeds the maximum allowed size.')
        }
        chunks.push(value)
      }
    }
  } finally {
    reader.releaseLock()
  }

  const out = new Uint8Array(new ArrayBuffer(total))
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const subtle = requireSubtleCrypto()
  const digest = await subtle.digest('SHA-256', bytes)
  return new Uint8Array(digest)
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false
  let diff = 0
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i] ^ b[i]
  }
  return diff === 0
}

async function deriveAesGcmKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usage: 'encrypt' | 'decrypt',
): Promise<CryptoKey> {
  const subtle = requireSubtleCrypto()
  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  )
}

function sanitizeQuestions(rawQuestions: unknown): { ok: true; questions: QuizQuestion[] } | { ok: false; error: string } {
  const parsed = parseQuizJson(JSON.stringify(rawQuestions))
  if (!parsed.ok) return parsed
  // Rebuild plain objects with whitelisted fields only (blocks prototype pollution or stray properties).
  const clean: QuizQuestion[] = parsed.questions.map((q) => ({
    id: q.id,
    question: q.question,
    options: [...q.options],
    correctAnswers: [...q.correctAnswers],
    ...(q.explanation !== undefined && { explanation: q.explanation }),
    ...(q.category !== undefined && { category: q.category }),
    ...(q.difficulty !== undefined && { difficulty: q.difficulty }),
  }))
  return { ok: true, questions: clean }
}

function validateSharedPayloadObject(raw: unknown): { ok: true; payload: SharedQuizPayload } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'Shared quiz data is malformed.' }
  }
  const record = raw as Record<string, unknown>
  if (record.v !== 1 && record.version !== 1) {
    return { ok: false, error: 'Unsupported shared quiz version.' }
  }
  const rawName = typeof record.name === 'string' ? record.name.trim() : ''
  const name = (rawName === '' ? 'Shared quiz' : rawName).slice(0, MAX_QUIZ_NAME_LENGTH)

  const sanitized = sanitizeQuestions(record.questions)
  if (!sanitized.ok) return sanitized

  return { ok: true, payload: { name, questions: sanitized.questions } }
}

async function decodeAndValidateJsonBytes(bytes: Uint8Array<ArrayBuffer>): Promise<{ ok: true; payload: SharedQuizPayload } | { ok: false; error: string }> {
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return { ok: false, error: 'Shared quiz data is corrupted or not valid UTF-8 JSON.' }
  }
  return validateSharedPayloadObject(json)
}

function buildPayloadBytes(name: string, questions: QuizQuestion[]): Uint8Array<ArrayBuffer> {
  const sanitized = sanitizeQuestions(questions)
  if (!sanitized.ok) throw new Error(sanitized.error)
  const cleanName = (name.trim() === '' ? 'Shared quiz' : name.trim()).slice(0, MAX_QUIZ_NAME_LENGTH)
  const json = JSON.stringify({ v: 1, name: cleanName, questions: sanitized.questions })
  return toArrayBufferBytes(new TextEncoder().encode(json))
}

/**
 * Encode a quiz into a URL-safe share token (`v1o.<...>` or `v1e.<...>`).
 *
 * When `passphrase` is non-empty, the compressed payload is encrypted client-side
 * with PBKDF2-SHA256 + AES-256-GCM. When omitted, it is compressed and signed
 * with a SHA-256 integrity digest so truncated links are detected.
 */
export async function createShareToken(
  name: string,
  questions: QuizQuestion[],
  passphrase = '',
): Promise<string> {
  const rawBytes = buildPayloadBytes(name, questions)
  const { bytes: payloadBytes, compressed } = await compressPayload(rawBytes)
  const flag = compressed ? 1 : 0

  if (passphrase === '') {
    const digest = await sha256(rawBytes)
    const out = new Uint8Array(new ArrayBuffer(1 + SHA256_BYTES + payloadBytes.byteLength))
    out[0] = flag
    out.set(digest, 1)
    out.set(payloadBytes, 1 + SHA256_BYTES)
    return `${OPEN_TOKEN_PREFIX}${toBase64Url(out)}`
  }

  const salt = randomBytes(SALT_BYTES)
  const iv = randomBytes(IV_BYTES)
  const key = await deriveAesGcmKey(passphrase, salt, PBKDF2_ITERATIONS, 'encrypt')
  const aad = toArrayBufferBytes(new TextEncoder().encode(`${AAD_PREFIX}${flag}`))
  const subtle = requireSubtleCrypto()
  const cipherBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    key,
    payloadBytes,
  )
  const ciphertext = new Uint8Array(cipherBuf)
  const out = new Uint8Array(new ArrayBuffer(1 + SALT_BYTES + IV_BYTES + ciphertext.byteLength))
  out[0] = flag
  out.set(salt, 1)
  out.set(iv, 1 + SALT_BYTES)
  out.set(ciphertext, 1 + SALT_BYTES + IV_BYTES)
  return `${ENCRYPTED_TOKEN_PREFIX}${toBase64Url(out)}`
}

/** Build a full URL with the share token stored strictly in the `#share=` fragment. */
export function buildShareUrl(token: string, baseHref?: string): string {
  const rawBase =
    baseHref ??
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}${window.location.search}`
      : '')
  const withoutHash = rawBase.split('#')[0]
  return `${withoutHash}${SHARE_HASH_PREFIX}${token}`
}

/** Extract the raw token from a `#share=...` hash or full share URL, if present. */
export function extractShareToken(hashOrUrl: string): string | null {
  const idx = hashOrUrl.indexOf(SHARE_HASH_PREFIX)
  if (idx === -1) return null
  const token = hashOrUrl.slice(idx + SHARE_HASH_PREFIX.length).trim()
  return token === '' ? null : token
}

/**
 * Parse a share token without prompting yet. Encrypted tokens return
 * `{ status: 'locked' }` until decrypted with `unlockShareToken`.
 */
export async function parseShareToken(token: string): Promise<ParsedShareSource> {
  if (token.length > MAX_SHARE_TOKEN_CHARS) {
    return { ok: false, error: 'Share link exceeds the maximum supported length.' }
  }

  if (token.startsWith(ENCRYPTED_TOKEN_PREFIX)) {
    const body = fromBase64Url(token.slice(ENCRYPTED_TOKEN_PREFIX.length))
    if (body === null || body.byteLength <= 1 + SALT_BYTES + IV_BYTES || (body[0] !== 0 && body[0] !== 1)) {
      return { ok: false, error: 'This encrypted share link is incomplete or corrupted.' }
    }
    return { ok: true, status: 'locked', encrypted: true, token }
  }

  if (token.startsWith(OPEN_TOKEN_PREFIX)) {
    const body = fromBase64Url(token.slice(OPEN_TOKEN_PREFIX.length))
    if (body === null || body.byteLength <= 1 + SHA256_BYTES || (body[0] !== 0 && body[0] !== 1)) {
      return { ok: false, error: 'This share link is incomplete or corrupted.' }
    }
    const compressed = body[0] === 1
    const expectedDigest = body.subarray(1, 1 + SHA256_BYTES)
    const encodedData = toArrayBufferBytes(body.subarray(1 + SHA256_BYTES))

    try {
      const rawBytes = await decompressPayload(encodedData, compressed)
      const actualDigest = await sha256(rawBytes)
      if (!timingSafeEqual(expectedDigest, actualDigest)) {
        return { ok: false, error: 'This share link failed its integrity check (it may have been truncated).' }
      }
      const decoded = await decodeAndValidateJsonBytes(rawBytes)
      if (!decoded.ok) return decoded
      return { ok: true, status: 'ready', encrypted: false, payload: decoded.payload }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not read this share link.',
      }
    }
  }

  return { ok: false, error: 'Unrecognized share link format.' }
}

/** Decrypt an encrypted (`v1e.`) share token with the user's passphrase. */
export async function unlockShareToken(
  token: string,
  passphrase: string,
): Promise<{ ok: true; payload: SharedQuizPayload } | { ok: false; error: string }> {
  if (passphrase === '') {
    return { ok: false, error: 'Enter the passphrase to unlock this quiz.' }
  }
  if (!token.startsWith(ENCRYPTED_TOKEN_PREFIX) || token.length > MAX_SHARE_TOKEN_CHARS) {
    return { ok: false, error: 'Invalid encrypted share link.' }
  }
  const body = fromBase64Url(token.slice(ENCRYPTED_TOKEN_PREFIX.length))
  if (body === null || body.byteLength <= 1 + SALT_BYTES + IV_BYTES || (body[0] !== 0 && body[0] !== 1)) {
    return { ok: false, error: 'This encrypted share link is incomplete or corrupted.' }
  }

  const flag = body[0]
  const salt = toArrayBufferBytes(body.subarray(1, 1 + SALT_BYTES))
  const iv = toArrayBufferBytes(body.subarray(1 + SALT_BYTES, 1 + SALT_BYTES + IV_BYTES))
  const ciphertext = toArrayBufferBytes(body.subarray(1 + SALT_BYTES + IV_BYTES))
  const aad = toArrayBufferBytes(new TextEncoder().encode(`${AAD_PREFIX}${flag}`))

  try {
    const subtle = requireSubtleCrypto()
    const key = await deriveAesGcmKey(passphrase, salt, PBKDF2_ITERATIONS, 'decrypt')
    const plainBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      key,
      ciphertext,
    )
    const rawBytes = await decompressPayload(new Uint8Array(plainBuf), flag === 1)
    return decodeAndValidateJsonBytes(rawBytes)
  } catch (err) {
    if (err instanceof Error && err.message.includes('Web Crypto is unavailable')) {
      return { ok: false, error: err.message }
    }
    return {
      ok: false,
      error: 'Incorrect passphrase or tampered share link.',
    }
  }
}

/** Serialize a quiz as a `.drillmcq.json` share file (optionally encrypted with AES-256-GCM). */
export async function createShareFileContent(
  name: string,
  questions: QuizQuestion[],
  passphrase = '',
): Promise<string> {
  const sanitized = sanitizeQuestions(questions)
  if (!sanitized.ok) throw new Error(sanitized.error)
  const cleanName = (name.trim() === '' ? 'Shared quiz' : name.trim()).slice(0, MAX_QUIZ_NAME_LENGTH)

  if (passphrase === '') {
    const openEnvelope: OpenShareFileEnvelope = {
      app: 'drillmcq',
      version: 1,
      encrypted: false,
      name: cleanName,
      questions: sanitized.questions,
    }
    return JSON.stringify(openEnvelope, null, 2)
  }

  const rawBytes = buildPayloadBytes(cleanName, sanitized.questions)
  const { bytes: payloadBytes, compressed } = await compressPayload(rawBytes)
  const flag = compressed ? 1 : 0
  const salt = randomBytes(SALT_BYTES)
  const iv = randomBytes(IV_BYTES)
  const key = await deriveAesGcmKey(passphrase, salt, PBKDF2_ITERATIONS, 'encrypt')
  const aad = toArrayBufferBytes(new TextEncoder().encode(`${AAD_PREFIX}${flag}`))
  const subtle = requireSubtleCrypto()
  const cipherBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    key,
    payloadBytes,
  )

  const encryptedEnvelope: EncryptedShareFileEnvelope = {
    app: 'drillmcq',
    version: 1,
    encrypted: true,
    alg: 'PBKDF2-SHA256/AES-256-GCM',
    iterations: PBKDF2_ITERATIONS,
    compressed,
    salt: toBase64Url(salt),
    iv: toBase64Url(iv),
    ciphertext: toBase64Url(new Uint8Array(cipherBuf)),
  }
  return JSON.stringify(encryptedEnvelope, null, 2)
}

/** Parse an uploaded `.drillmcq` / `.json` share file. */
export function parseShareFileContent(rawText: string): ParsedShareSource {
  if (rawText.length > MAX_SHARE_FILE_BYTES) {
    return { ok: false, error: 'Share file exceeds the 2 MB limit.' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    return { ok: false, error: 'This file is not valid JSON.' }
  }

  // Plain QuizQuestion[] array export (e.g. from "Export questions as JSON").
  if (Array.isArray(parsed)) {
    const sanitized = sanitizeQuestions(parsed)
    if (!sanitized.ok) return sanitized
    return {
      ok: true,
      status: 'ready',
      encrypted: false,
      payload: { name: 'Imported quiz', questions: sanitized.questions },
    }
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return { ok: false, error: 'Unrecognized share file format.' }
  }

  const rec = parsed as Record<string, unknown>
  if (rec.app !== 'drillmcq' || rec.version !== 1) {
    return { ok: false, error: 'This file is not a supported DrillMCQ share file.' }
  }

  if (rec.encrypted === true) {
    if (
      rec.alg !== 'PBKDF2-SHA256/AES-256-GCM' ||
      typeof rec.iterations !== 'number' ||
      !Number.isInteger(rec.iterations) ||
      rec.iterations < 100_000 ||
      rec.iterations > 2_000_000 ||
      typeof rec.compressed !== 'boolean' ||
      typeof rec.salt !== 'string' ||
      typeof rec.iv !== 'string' ||
      typeof rec.ciphertext !== 'string'
    ) {
      return { ok: false, error: 'Encrypted share file metadata is invalid.' }
    }
    return {
      ok: true,
      status: 'locked',
      encrypted: true,
      fileEnvelope: {
        app: 'drillmcq',
        version: 1,
        encrypted: true,
        alg: 'PBKDF2-SHA256/AES-256-GCM',
        iterations: rec.iterations,
        compressed: rec.compressed,
        salt: rec.salt,
        iv: rec.iv,
        ciphertext: rec.ciphertext,
      },
    }
  }

  if (rec.encrypted === false) {
    const validated = validateSharedPayloadObject(rec)
    if (!validated.ok) return validated
    return { ok: true, status: 'ready', encrypted: false, payload: validated.payload }
  }

  return { ok: false, error: 'Unrecognized share file format.' }
}

/** Decrypt an encrypted `.drillmcq` file envelope using the user's passphrase. */
export async function unlockShareFileEnvelope(
  envelope: EncryptedShareFileEnvelope,
  passphrase: string,
): Promise<{ ok: true; payload: SharedQuizPayload } | { ok: false; error: string }> {
  if (passphrase === '') {
    return { ok: false, error: 'Enter the passphrase to unlock this share file.' }
  }
  const salt = fromBase64Url(envelope.salt)
  const iv = fromBase64Url(envelope.iv)
  const ciphertext = fromBase64Url(envelope.ciphertext)
  if (!salt || salt.byteLength !== SALT_BYTES || !iv || iv.byteLength !== IV_BYTES || !ciphertext || ciphertext.byteLength === 0) {
    return { ok: false, error: 'Encrypted share file data is corrupted.' }
  }

  const flag = envelope.compressed ? 1 : 0
  const aad = toArrayBufferBytes(new TextEncoder().encode(`${AAD_PREFIX}${flag}`))

  try {
    const subtle = requireSubtleCrypto()
    const key = await deriveAesGcmKey(passphrase, salt, envelope.iterations, 'decrypt')
    const plainBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      key,
      ciphertext,
    )
    const rawBytes = await decompressPayload(new Uint8Array(plainBuf), envelope.compressed)
    return decodeAndValidateJsonBytes(rawBytes)
  } catch (err) {
    if (err instanceof Error && err.message.includes('Web Crypto is unavailable')) {
      return { ok: false, error: err.message }
    }
    return { ok: false, error: 'Incorrect passphrase or corrupted share file.' }
  }
}
