import { safeStorage } from 'electron'

const ENC_PREFIX = 'enc:v1:'
const PLAIN_PREFIX = 'plain:v1:'

export function encryptSecret(plain: string): string {
  if (!plain) return ''
  try {
    if (safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(plain)
      return `${ENC_PREFIX}${encrypted.toString('base64')}`
    }
  } catch (err) {
    console.warn('[secret] safeStorage encryption unavailable, falling back:', err)
  }
  return `${PLAIN_PREFIX}${Buffer.from(plain, 'utf8').toString('base64')}`
}

export function decryptSecret(stored: string): string {
  if (!stored) return ''
  if (stored.startsWith(ENC_PREFIX)) {
    const buf = Buffer.from(stored.slice(ENC_PREFIX.length), 'base64')
    return safeStorage.decryptString(buf)
  }
  if (stored.startsWith(PLAIN_PREFIX)) {
    return Buffer.from(stored.slice(PLAIN_PREFIX.length), 'base64').toString('utf8')
  }
  return stored
}
