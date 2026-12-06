import { useCallback, useEffect, useRef, useState } from 'react';
import { getKeycloak } from '../keycloak';
import { hasKeycloakConfig, keycloakConfig } from '../keycloak-config';

/** Refresh the access token when it has less than this many seconds left. */
const MIN_TOKEN_VALIDITY_S = 70;

let initPromise = null;

/**
 * keycloak-js may only be initialised once per page. Keeping the promise at
 * module level makes the hook safe under React StrictMode (effects run twice).
 */
const initKeycloak = () => {
  if (!initPromise) {
    initPromise = getKeycloak().init({
      onLoad: 'check-sso',
      pkceMethod: 'S256',
      checkLoginIframe: false,
      // Checks for an existing SSO session in a hidden iframe instead of a
      // full-page redirect. keycloak-js falls back to a redirect when the
      // browser blocks third-party cookies.
      silentCheckSsoRedirectUri: `${window.location.origin}/silent-check-sso.html`,
    });
  }
  return initPromise;
};

/**
 * Roles the backend honours: realm roles plus roles of the SPA's own client
 * (mirrors apps/backend/src/auth/roles.guard.ts).
 */
export const getTokenRoles = (tokenParsed) => {
  if (!tokenParsed) return [];
  const realmRoles = tokenParsed.realm_access?.roles || [];
  const clientRoles = tokenParsed.resource_access?.[keycloakConfig.clientId]?.roles || [];
  return Array.from(new Set([...realmRoles, ...clientRoles]));
};

/**
 * Authorization Code + PKCE login through Keycloak, with background token
 * refresh. `onAuthenticated(keycloak)` runs once after a successful login.
 */
export function useKeycloakAuth({ onAuthenticated } = {}) {
  const [authState, setAuthState] = useState({ loading: true, authenticated: false });
  const [authError, setAuthError] = useState('');
  const onAuthenticatedRef = useRef(onAuthenticated);
  onAuthenticatedRef.current = onAuthenticated;

  useEffect(() => {
    if (!hasKeycloakConfig()) {
      setAuthError(
        'Missing Keycloak configuration. Provide keycloakUrl, keycloakRealm and keycloakClientId in runtime-config.js (or VITE_KEYCLOAK_* at build time).',
      );
      setAuthState({ loading: false, authenticated: false });
      return undefined;
    }

    let active = true;
    const keycloak = getKeycloak();
    const refresh = (minValidity) =>
      keycloak.updateToken(minValidity).catch(() => {
        if (active) setAuthError('Session expired. Please log in again.');
      });

    initKeycloak()
      .then((authenticated) => {
        if (!active) return;
        setAuthState({ loading: false, authenticated });
        if (authenticated) onAuthenticatedRef.current?.(keycloak);
      })
      .catch((err) => {
        console.error('Keycloak initialization error:', err);
        if (!active) return;
        setAuthError('Failed to initialize authentication.');
        setAuthState({ loading: false, authenticated: false });
      });

    keycloak.onTokenExpired = () => refresh(30);
    const refreshInterval = setInterval(() => {
      if (keycloak.authenticated) refresh(MIN_TOKEN_VALIDITY_S);
    }, 60000);

    return () => {
      active = false;
      clearInterval(refreshInterval);
      keycloak.onTokenExpired = undefined;
    };
  }, []);

  const getToken = useCallback(
    () => (hasKeycloakConfig() ? getKeycloak().token || '' : ''),
    [],
  );

  /** Returns a token valid for at least MIN_TOKEN_VALIDITY_S seconds. */
  const getFreshToken = useCallback(async () => {
    if (!hasKeycloakConfig()) return '';
    const keycloak = getKeycloak();
    if (keycloak.authenticated) await keycloak.updateToken(MIN_TOKEN_VALIDITY_S);
    return keycloak.token || '';
  }, []);

  const login = useCallback(() => {
    getKeycloak().login({ redirectUri: window.location.href });
  }, []);

  const logout = useCallback(() => {
    setAuthState({ loading: false, authenticated: false });
    if (hasKeycloakConfig() && getKeycloak().authenticated) {
      getKeycloak().logout({ redirectUri: window.location.origin });
    }
  }, []);

  const tokenParsed = hasKeycloakConfig() ? getKeycloak().tokenParsed : undefined;

  return {
    authState,
    authError,
    setAuthError,
    getToken,
    getFreshToken,
    login,
    logout,
    roles: getTokenRoles(tokenParsed),
  };
}
