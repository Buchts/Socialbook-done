import { NestFactory } from '@nestjs/core';
import { applyCommonAppMiddleware, getPort } from '../app-bootstrap';
import { SocialApiModule } from './social.module';

async function bootstrap() {
  const app = await NestFactory.create(SocialApiModule);
  applyCommonAppMiddleware(app, {
    title: 'Socialbook Social API',
    description: 'Friends service',
    path: 'api/docs/social',
  }, 'social');

  await app.listen(getPort(), process.env.BIND_HOST || '0.0.0.0');
}

bootstrap();
