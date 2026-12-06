// Must match ADMIN_ROLE in apps/backend/src/apps/users/users.controller.ts.
export const ADMIN_ROLES = ['admin'];

const API_BASE = import.meta.env.VITE_API_BASE || '/api';

export const apiUrl = (path) => {
  const base = API_BASE.endsWith('/') ? API_BASE.slice(0, -1) : API_BASE;
  return `${base}${path}`;
};

/** Extracts a readable message from an API error body ({ error } / { message } / text). */
const errorMessage = (text, status) => {
  try {
    const body = JSON.parse(text);
    const message = body?.error ?? body?.message;
    if (typeof message === 'string' && message) return message;
  } catch {
    // Not JSON: fall through to the raw text.
  }
  return text || `Request failed: ${status}`;
};

/** fetch() against the SocialBook API with the caller's access token. */
export const authFetch = async (path, token, options = {}) => {
  if (!token) {
    throw new Error('Missing access token');
  }

  const response = await fetch(apiUrl(path), {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    throw new Error(errorMessage(await response.text(), response.status));
  }

  return response.json();
};
