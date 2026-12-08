import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { AppEnv } from '../../config/env.schema';

@Injectable()
export class EncryptionService {
  private readonly masterKey: Buffer;
  private readonly keyVersion: number;
  private readonly keysByVersion = new Map<number, Buffer>();

  constructor(private readonly config: ConfigService<AppEnv, true>) {
    const hex = this.config.get('ENCRYPTION_MASTER_KEY', { infer: true });
    this.masterKey = Buffer.from(hex, 'hex');
    this.keyVersion = this.config.get('ENCRYPTION_KEY_VERSION', { infer: true });
    this.keysByVersion.set(this.keyVersion, this.masterKey);

    const previousRaw = this.config.get('ENCRYPTION_PREVIOUS_KEYS', {
      infer: true,
    });
    if (previousRaw) {
      for (const entry of previousRaw.split(',')) {
        const trimmed = entry.trim();
        if (!trimmed) continue;
        const [verStr, keyHex] = trimmed.split(':');
        const verNum = Number(verStr);
        if (
          Number.isSafeInteger(verNum) &&
          verNum > 0 &&
          verNum !== this.keyVersion &&
          keyHex &&
          /^[0-9a-fA-F]{64}$/.test(keyHex)
        ) {
          this.keysByVersion.set(verNum, Buffer.from(keyHex, 'hex'));
        }
      }
    }
  }

  getCurrentKeyVersion(): number {
    return this.keyVersion;
  }

  encryptText(plainText: string): string {
    const iv = randomBytes(12); // 96-bit NIST recommended GCM nonce
    const versionTag = `v${this.keyVersion}`;
    const cipher = createCipheriv('aes-256-gcm', this.masterKey, iv);
    cipher.setAAD(Buffer.from(versionTag, 'utf8'));
    const encrypted = Buffer.concat([
      cipher.update(plainText, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return `${versionTag}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  decryptText(envelope: string): string {
    const parts = envelope.split(':');
    if (parts.length !== 4 || !parts[0]?.startsWith('v')) {
      throw new Error('Malformed encrypted payload envelope');
    }
    const [versionTag, ivHex, tagHex, ciphertextHex] = parts as [
      string,
      string,
      string,
      string,
    ];
    const versionNum = Number(versionTag.slice(1));
    const key =
      (Number.isSafeInteger(versionNum)
        ? this.keysByVersion.get(versionNum)
        : undefined) ?? this.masterKey;

    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(tagHex, 'hex');
    const ciphertext = Buffer.from(ciphertextHex, 'hex');

    if (iv.length !== 12 || authTag.length !== 16) {
      throw new Error('Invalid AES-256-GCM IV or authentication tag length');
    }

    try {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(Buffer.from(versionTag, 'utf8'));
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]);
      return decrypted.toString('utf8');
    } catch (aadErr) {
      // Graceful migration compatibility for legacy v1 rows encrypted prior to AAD binding
      if (versionNum === 1) {
        const legacyDecipher = createDecipheriv('aes-256-gcm', key, iv);
        legacyDecipher.setAuthTag(authTag);
        const decrypted = Buffer.concat([
          legacyDecipher.update(ciphertext),
          legacyDecipher.final(),
        ]);
        return decrypted.toString('utf8');
      }
      throw aadErr;
    }
  }
}
