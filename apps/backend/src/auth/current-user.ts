type TokenPayload = Record<string, unknown> | undefined;

/**
 * Username of the authenticated caller, taken from the verified access token
 * that KeycloakAuthGuard attached as `request.user`.
 */
export function usernameFromPayload(payload: TokenPayload): string | undefined {
  const value = payload?.preferred_username ?? payload?.username;
  return typeof value === 'string' && value ? value : undefined;
}
