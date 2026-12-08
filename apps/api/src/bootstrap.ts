import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as express from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor';
import type { AppEnv } from './config/env.schema';

export function configureNestApp(app: INestApplication): void {
  const config = app.get<ConfigService<AppEnv, true>>(ConfigService);
  const apiPrefix = config.get('API_PREFIX', { infer: true });
  const enableSwagger = config.get('ENABLE_SWAGGER', { infer: true });
  const nodeEnv = config.get('NODE_ENV', { infer: true });
  const merchantOrigin = config.get('MERCHANT_WEB_ORIGIN', { infer: true });
  const adminOrigin = config.get('ADMIN_WEB_ORIGIN', { infer: true });
  const trustProxyHops = config.get('TRUST_PROXY_HOPS', { infer: true });

  const httpAdapter = app.getHttpAdapter();
  const expressApp = httpAdapter.getInstance() as express.Express;
  if (typeof expressApp?.set === 'function') {
    expressApp.set('trust proxy', trustProxyHops > 0 ? trustProxyHops : false);
  }

  app.useLogger(app.get(Logger));

  // Express request size guard & rawBody capture for HMAC webhook verification
  app.use(
    express.json({
      limit: '256kb',
      verify: (
        req: express.Request & { rawBody?: Buffer },
        _res,
        buf: Buffer,
      ) => {
        req.rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use(
    express.urlencoded({
      extended: true,
      limit: '256kb',
      verify: (
        req: express.Request & { rawBody?: Buffer },
        _res,
        buf: Buffer,
      ) => {
        req.rawBody = Buffer.from(buf);
      },
    }),
  );

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  // Never allow browsers or shared proxies to cache sensitive auth, payment, or checkout responses
  app.use(
    (
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (
        req.path.startsWith(`/${apiPrefix}/public/checkout`) ||
        req.path.startsWith(`/${apiPrefix}/auth`) ||
        req.path.startsWith(`/${apiPrefix}/admin/auth`) ||
        req.path.startsWith(`/${apiPrefix}/payments`) ||
        req.path.startsWith(`/${apiPrefix}/api-keys`) ||
        req.path.startsWith(`/${apiPrefix}/webhooks`)
      ) {
        res.setHeader(
          'Cache-Control',
          'no-store, no-cache, must-revalidate, private',
        );
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      }
      next();
    },
  );

  const allowedOrigins = new Set([merchantOrigin, adminOrigin]);
  app.enableCors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error('Origin not permitted by CORS allowlist'), false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-API-Key',
      'Idempotency-Key',
      'X-Request-Id',
      'X-CSRF-Token',
    ],
    exposedHeaders: ['X-Request-Id'],
  });

  app.setGlobalPrefix(apiPrefix);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: false,
      },
    }),
  );

  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());

  if (enableSwagger && nodeEnv !== 'production') {
    const swaggerDocConfig = new DocumentBuilder()
      .setTitle('SakuraPay Payment Gateway API')
      .setDescription(
        'Multi-merchant payment gateway API for Cambodia (REST v1)',
      )
      .setVersion('0.1.0')
      .addBearerAuth(
        { type: 'http', scheme: 'bearer', bearerFormat: 'API Key / JWT' },
        'bearer',
      )
      .addApiKey({ type: 'apiKey', name: 'X-API-Key', in: 'header' }, 'api-key')
      .build();

    const document = SwaggerModule.createDocument(app, swaggerDocConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  app.enableShutdownHooks();
}
