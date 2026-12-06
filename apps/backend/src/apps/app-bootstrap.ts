import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import {
  collectDefaultMetrics,
  Counter,
  Histogram,
  Registry,
} from 'prom-client';
import { readKeycloakConfig } from '../auth/keycloak-config';
import { getAllowedCorsOrigins } from '../config/cors-origins';

type SwaggerConfig = {
  title: string;
  description: string;
  path: string;
};

export function applyCommonAppMiddleware(
  app: INestApplication,
  swaggerConfig: SwaggerConfig,
  serviceName: string,
) {
  // Fail fast at startup on missing Keycloak settings instead of answering
  // every authenticated request with an error.
  readKeycloakConfig();
  app.enableShutdownHooks();
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.use((req: Request, _res: Response, next: NextFunction) => {
    sanitizeObject(req.body);
    sanitizeObject(req.query);
    sanitizeObject(req.params);
    next();
  });
  app.enableCors({
    origin: getAllowedCorsOrigins(),
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  const registry = new Registry();
  collectDefaultMetrics({ register: registry, labels: { service: serviceName } });

  const requestDuration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration in seconds',
    labelNames: ['service', 'method', 'route', 'status_code'],
    registers: [registry],
  });

  const requestCount = new Counter({
    name: 'http_requests_total',
    help: 'Total HTTP requests',
    labelNames: ['service', 'method', 'route', 'status_code'],
    registers: [registry],
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/metrics') {
      return next();
    }
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const duration = Number(process.hrtime.bigint() - start) / 1e9;
      const route = req.route?.path ?? 'unmatched';
      const labels = {
        service: serviceName,
        method: req.method,
        route,
        status_code: String(res.statusCode),
      };
      requestCount.inc(labels);
      requestDuration.observe(labels, duration);
    });
    next();
  });

  app.getHttpAdapter().get('/metrics', async (_req: Request, res: Response) => {
    res.setHeader('Content-Type', registry.contentType);
    res.send(await registry.metrics());
  });

  const swaggerDoc = new DocumentBuilder()
    .setTitle(swaggerConfig.title)
    .setDescription(swaggerConfig.description)
    .setVersion('1.0.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .build();

  const document = SwaggerModule.createDocument(app, swaggerDoc);
  SwaggerModule.setup(swaggerConfig.path, app, document);
}

export function getPort() {
  return process.env.PORT || 5000;
}

function sanitizeObject(value: unknown) {
  if (!value || typeof value !== 'object') return;
  const stack: unknown[] = [value];
  while (stack.length) {
    const current = stack.pop();
    if (!current || typeof current !== 'object') continue;
    Object.keys(current as Record<string, unknown>).forEach((key) => {
      if (key.startsWith('$') || key.includes('.')) {
        delete (current as Record<string, unknown>)[key];
        return;
      }
      const nested = (current as Record<string, unknown>)[key];
      if (nested && typeof nested === 'object') {
        stack.push(nested);
      }
    });
  }
}
