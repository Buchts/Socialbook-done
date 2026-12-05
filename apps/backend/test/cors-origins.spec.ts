import { getAllowedCorsOrigins } from '../src/config/cors-origins';

describe('getAllowedCorsOrigins', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.CORS_ALLOWED_ORIGINS;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('returns default origins when no configuration exists', () => {
    expect(getAllowedCorsOrigins()).toEqual([
      'http://localhost:8080',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://127.0.0.1:8080',
    ]);
  });

  it('uses configured origins instead of defaults', () => {
    process.env.CORS_ALLOWED_ORIGINS =
      'https://example.com,https://books.example.com';

    expect(getAllowedCorsOrigins()).toEqual([
      'https://example.com',
      'https://books.example.com',
    ]);
  });

  it('trims whitespace and removes empty entries', () => {
    process.env.CORS_ALLOWED_ORIGINS =
      ' https://example.com , , https://books.example.com ';

    expect(getAllowedCorsOrigins()).toEqual([
      'https://example.com',
      'https://books.example.com',
    ]);
  });

  it('falls back to defaults for empty configuration', () => {
    process.env.CORS_ALLOWED_ORIGINS = ' , , ';

    expect(getAllowedCorsOrigins()).toContain(
      'http://localhost:3000',
    );
  });
});
