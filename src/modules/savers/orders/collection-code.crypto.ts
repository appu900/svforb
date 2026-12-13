import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomInt } from 'crypto';

const CIPHER_VERSION = 'v1';

/**
 * R-COL-02: a six-digit, single-use collection code per order. Stored as an HMAC-SHA256 with a server pepper (for
 * B13 lookup by site) plus an AES-256-GCM copy for showing it to authorised collectors only. Keys come from
 * SAVERS_CODE_HMAC_PEPPER and SAVERS_CODE_ENC_KEY (32 bytes, base64); both must never change once orders exist.
 */
@Injectable()
export class CollectionCodeCrypto {
  constructor(private readonly config: ConfigService) {}

  /** Crypto-random 000000–999999. */
  generate(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  hash(code: string): string {
    return createHmac('sha256', this.pepper()).update(code).digest('hex');
  }

  encrypt(code: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    const body = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()]);
    return [CIPHER_VERSION, iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join(':');
  }

  decrypt(stored: string): string {
    const [version, iv, tag, body] = stored.split(':');
    if (version !== CIPHER_VERSION || !iv || !tag || !body) throw new Error('Unknown collection code format');
    const decipher = createDecipheriv('aes-256-gcm', this.key(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8');
  }

  private key(): Buffer {
    const raw = this.config.get<string>('SAVERS_CODE_ENC_KEY');
    const key = raw ? Buffer.from(raw, 'base64') : Buffer.alloc(0);
    if (key.length !== 32) throw new Error('SAVERS_CODE_ENC_KEY must be 32 bytes, base64');
    return key;
  }

  private pepper(): string {
    const pepper = this.config.get<string>('SAVERS_CODE_HMAC_PEPPER');
    if (!pepper || pepper.length < 16) throw new Error('SAVERS_CODE_HMAC_PEPPER must be set (at least 16 characters)');
    return pepper;
  }
}
