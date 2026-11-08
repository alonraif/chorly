import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Encrypts third-party secrets (e.g. the Mashov password) before they go into the database, so a
// database dump or backup alone doesn't reveal them. The key is INTEGRATIONS_ENC_KEY: 32 random
// bytes, base64 (`openssl rand -base64 32`), given only to the api and worker containers.
// Server-only: not exported from the package index, import '@chorly/shared/dist/secret-box'.

const VERSION = 'v1';

function key(): Buffer {
  const raw = process.env.INTEGRATIONS_ENC_KEY || '';
  const buf = Buffer.from(raw, 'base64');
  if (buf.length !== 32) throw new Error('INTEGRATIONS_ENC_KEY must be 32 bytes, base64 (openssl rand -base64 32)');
  return buf;
}

export function hasSecretKey(): boolean {
  try {
    key();
    return true;
  } catch {
    return false;
  }
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), data.toString('base64')].join(':');
}

export function decryptSecret(blob: string): string {
  const [version, iv, tag, data] = blob.split(':');
  if (version !== VERSION || !iv || !tag || data === undefined) throw new Error('Unknown secret format');
  const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}

export class SecretUnreadable extends Error {}

// For a stored login: a key change makes it unreadable, and the person has to type it again.
export function decryptStoredSecret(blob: string): string {
  try {
    return decryptSecret(blob);
  } catch {
    throw new SecretUnreadable('The saved password can’t be read (INTEGRATIONS_ENC_KEY changed). Enter it again.');
  }
}
