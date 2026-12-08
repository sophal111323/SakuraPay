import { Global, Module } from '@nestjs/common';
import { ApiKeyCryptoService } from './api-key-crypto.service';
import { EncryptionService } from './encryption.service';
import { JwtTokenService } from './jwt-token.service';
import { PasswordService } from './password.service';

@Global()
@Module({
  providers: [
    PasswordService,
    JwtTokenService,
    ApiKeyCryptoService,
    EncryptionService,
  ],
  exports: [
    PasswordService,
    JwtTokenService,
    ApiKeyCryptoService,
    EncryptionService,
  ],
})
export class SecurityModule {}
