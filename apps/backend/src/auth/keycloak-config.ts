/**
 * Single source of truth for Keycloak settings.
 *
 * - `issuer` is built from KEYCLOAK_URL: the browser-facing URL that Keycloak
 *   writes into the `iss` claim of every token.
 * - `backchannelUrl` (KEYCLOAK_BACKCHANNEL_URL, optional) is the address the
 *   backend uses to reach Keycloak (JWKS, token and admin endpoints). Inside
 *   compose/k8s this is usually the internal service name; it defaults to
 *   KEYCLOAK_URL.
 */
export type KeycloakConfig = {
  url: string;
  backchannelUrl: string;
  realm: string;
  issuer: string;
  audience: string;
  publicClientId?: string;
};

const trimSlash = (value?: string) => value?.trim().replace(/\/+$/, '') || undefined;

export function readKeycloakConfig(env: NodeJS.ProcessEnv = process.env): KeycloakConfig {
  const url = trimSlash(env.KEYCLOAK_URL);
  const realm = env.KEYCLOAK_REALM?.trim();
  const missing = [!url && 'KEYCLOAK_URL', !realm && 'KEYCLOAK_REALM'].filter(Boolean);
  if (missing.length) {
    throw new Error(`Keycloak is not configured: missing ${missing.join(', ')}`);
  }

  const publicClientId = env.KEYCLOAK_PUBLIC_CLIENT_ID?.trim() || undefined;
  const audience = env.KEYCLOAK_AUDIENCE?.trim() || publicClientId;
  if (!audience) {
    throw new Error('Keycloak is not configured: set KEYCLOAK_AUDIENCE or KEYCLOAK_PUBLIC_CLIENT_ID');
  }

  const backchannelUrl = trimSlash(env.KEYCLOAK_BACKCHANNEL_URL) || url!;
  return {
    url: url!,
    backchannelUrl,
    realm: realm!,
    issuer: `${url}/realms/${realm}`,
    audience,
    publicClientId,
  };
}

export function realmEndpoint(config: KeycloakConfig, path: string) {
  return new URL(`${config.backchannelUrl}/realms/${config.realm}/${path.replace(/^\//, '')}`);
}

export function adminEndpoint(config: KeycloakConfig, path: string) {
  return new URL(`${config.backchannelUrl}/admin/realms/${config.realm}/${path.replace(/^\//, '')}`);
}
