import crypto from 'node:crypto';
import { config } from './config.js';

const key = () => Buffer.from(config.credentialKey, 'hex');

/** AES-256-GCM with random 12-byte IV per record. Returns base64 parts. */
export function encryptSecret(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return {
    credentialEnc: enc.toString('base64'),
    credentialIv: iv.toString('base64'),
    credentialTag: cipher.getAuthTag().toString('base64'),
  };
}

export function decryptSecret({ credentialEnc, credentialIv, credentialTag }) {
  if (!credentialEnc || !credentialIv || !credentialTag) return null;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(credentialIv, 'base64'));
  decipher.setAuthTag(Buffer.from(credentialTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(credentialEnc, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
