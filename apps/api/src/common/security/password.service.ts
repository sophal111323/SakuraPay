import { Injectable, OnModuleInit } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';

const ARGON2ID_OPTIONS = {
  algorithm: 2, // Argon2id (Algorithm.Argon2id = 2)
  memoryCost: 19456, // 19 MiB (OWASP recommended baseline)
  timeCost: 2,
  parallelism: 1,
};

@Injectable()
export class PasswordService implements OnModuleInit {
  private dummyHash = '';

  async onModuleInit(): Promise<void> {
    this.dummyHash = await this.hashPassword(
      'sakurapay-constant-time-dummy-password-placeholder',
    );
  }

  async hashPassword(plainPassword: string): Promise<string> {
    return hash(plainPassword, ARGON2ID_OPTIONS);
  }

  async verifyPassword(
    plainPassword: string,
    passwordHash: string | null | undefined,
  ): Promise<boolean> {
    if (!passwordHash) {
      const fallback =
        this.dummyHash ||
        (await this.hashPassword('sakurapay-fallback-dummy-secret'));
      await verify(fallback, plainPassword).catch(() => false);
      return false;
    }

    try {
      return await verify(passwordHash, plainPassword);
    } catch {
      return false;
    }
  }
}
