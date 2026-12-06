// Local development defaults (Vite dev server / compose frontend). In compose
// and k8s the SPA is served from the same origin as /api, so CORS is not used;
// set CORS_ALLOWED_ORIGINS for any other origin.
const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:8080',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:8080',
];

export function getAllowedCorsOrigins() {
  const configuredOrigins = process.env.CORS_ALLOWED_ORIGINS?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (configuredOrigins?.length) {
    return configuredOrigins;
  }

  return DEFAULT_ALLOWED_ORIGINS;
}
