import { Controller, Get, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request = require('supertest');

@Controller('test')
class TestController {
  @Get('health')
  health() {
    return { status: 'ok' };
  }
}

describe('Testing infrastructure', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TestController],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('handles a successful HTTP request', async () => {
    await request(app.getHttpServer())
      .get('/test/health')
      .expect(200)
      .expect({ status: 'ok' });
  });

  it('rejects a nonexistent endpoint', async () => {
    await request(app.getHttpServer())
      .get('/test/nonexistent')
      .expect(404);
  });
});
