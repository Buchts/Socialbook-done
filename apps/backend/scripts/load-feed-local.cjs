const { randomUUID } = require('node:crypto');
const { createServer } = require('node:http');
const { performance } = require('node:perf_hooks');
const { exportJWK, generateKeyPair, SignJWT } = require('jose');
const { NestFactory } = require('@nestjs/core');
const { getConnectionToken } = require('@nestjs/mongoose');
const { applyCommonAppMiddleware } = require('../dist/apps/app-bootstrap');
const { ReviewsApiModule } = require('../dist/apps/reviews/reviews.module');

const reviewCount = 10000;
const pageSize = 30;
const durationMs = 4000;

async function exercise(url, token, concurrency) {
  const stop = performance.now() + durationMs;
  const timings = [];
  let errors = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (performance.now() < stop) {
      const start = performance.now();
      try {
        const response = await fetch(url, {
          headers: { authorization: 'Bearer ' + token },
          signal: AbortSignal.timeout(3000),
        });
        const body = await response.json();
        if (!response.ok || body.feed?.length !== pageSize) errors++;
      } catch {
        errors++;
      }
      timings.push(performance.now() - start);
    }
  }));
  timings.sort((a, b) => a - b);
  return {
    concurrency, requests: timings.length, errors,
    requestsPerSecond: +(timings.length * 1000 / durationMs).toFixed(1),
    p50Ms: +timings[Math.ceil(timings.length * 0.5) - 1].toFixed(2),
    p95Ms: +timings[Math.ceil(timings.length * 0.95) - 1].toFixed(2),
  };
}

async function main() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const key = { ...await exportJWK(publicKey), kid: 'benchmark', alg: 'RS256', use: 'sig' };
  const issuer = createServer((_request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ keys: [key] }));
  });
  let app;
  let connection;
  try {
    await new Promise((resolve) => issuer.listen(0, '127.0.0.1', resolve));
    process.env.KEYCLOAK_URL = 'http://127.0.0.1:' + issuer.address().port;
    delete process.env.KEYCLOAK_BACKCHANNEL_URL;
    process.env.KEYCLOAK_REALM = 'benchmark';
    process.env.KEYCLOAK_AUDIENCE = 'benchmark';
    process.env.MONGODB_URI = process.env.BENCH_MONGO_URI || 'mongodb://127.0.0.1:27017';
    process.env.MONGODB_DB = 'socialbook_benchmark_' + randomUUID();
    delete process.env.RABBITMQ_URL;
    const token = await new SignJWT({ preferred_username: 'benchmark' })
      .setProtectedHeader({ alg: 'RS256', kid: key.kid })
      .setIssuer(process.env.KEYCLOAK_URL + '/realms/benchmark')
      .setAudience('benchmark')
      .setExpirationTime('5m')
      .sign(privateKey);

    app = await NestFactory.create(ReviewsApiModule, { logger: false, abortOnError: false });
    connection = app.get(getConnectionToken());
    const reviews = connection.model('Review');
    for (let offset = 0; offset < reviewCount; offset += 500) {
      await reviews.collection.insertMany(Array.from({ length: 500 }, (_, index) => ({
        user: 'reader-' + (offset + index) % 500,
        book: 'Book ' + (offset + index) % 2000,
        genre: 'Fiction',
        review: 'Synthetic review text for the course benchmark.'.repeat(6),
        rating: 4, status: 'review', created_at: new Date(),
      })));
    }

    applyCommonAppMiddleware(app, { title: 'Reviews', description: 'Load benchmark', path: 'docs' }, 'reviews');
    await app.listen(0, '127.0.0.1');
    const url = await app.getUrl() + '/api/feed?limit=' + pageSize;
    await exercise(url, token, 1);
    const stages = [];
    for (const concurrency of [5, 20, 50]) stages.push(await exercise(url, token, concurrency));
    console.log(JSON.stringify({ reviewCount, pageSize, durationMs, node: process.version, stages }, null, 2));
    if (stages.some(({ errors }) => errors)) process.exitCode = 1;
  } finally {
    await connection?.dropDatabase();
    await app?.close();
    issuer.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
