import crypto from 'crypto';
import { getSaasConfig } from '../config';

function deriveAes256Key(): Buffer {
  const cfg = getSaasConfig();
  return crypto.createHash('sha256').update(cfg.security.encryptionKey, 'utf8').digest();
}

export interface EncryptedPayload {
  ciphertext: string;
  iv: string;
  authTag: string;
}

export function encryptCredential(plaintext: string): EncryptedPayload {
  const key = deriveAes256Key();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex')
  };
}

export function decryptCredential(ciphertext: string, ivHex: string, authTagHex: string): string {
  if (!ciphertext || !ivHex || !authTagHex) return '';
  const key = deriveAes256Key();
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64')),
    decipher.final()
  ]);
  return decrypted.toString('utf8');
}

export function generateId(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signBridgeRequest(payloadStr: string, timestamp: string, secret?: string): string {
  const key = secret || getSaasConfig().security.bridgeSecret;
  return crypto.createHmac('sha256', key).update(`${timestamp}.${payloadStr}`).digest('hex');
}

export function verifyBridgeRequest(payloadStr: string, timestamp: string, signature: string, secret?: string): boolean {
  if (!timestamp || !signature) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > 5 * 60 * 1000) {
    return false;
  }
  const expected = signBridgeRequest(payloadStr, timestamp, secret);
  return timingSafeEqualStr(expected, signature);
}
