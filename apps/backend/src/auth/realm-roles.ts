export const ROLES_KEY = 'roles';
export const APP_REALM_ROLES = ['user', 'admin'] as const;
export type RealmRole = (typeof APP_REALM_ROLES)[number];

export function getRealmRoles(access: unknown): string[] {
  if (!access || typeof access !== 'object' || Array.isArray(access) || !('roles' in access)) {
    return [];
  }

  const { roles } = access;
  if (!Array.isArray(roles) || !roles.every((role) => typeof role === 'string')) {
    return [];
  }
  return roles;
}
