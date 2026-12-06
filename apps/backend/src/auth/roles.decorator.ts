import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { KeycloakAuthGuard } from './keycloak.guard';
import { APP_REALM_ROLES, ROLES_KEY, type RealmRole } from './realm-roles';
import { RolesGuard } from './roles.guard';

export const Roles = (...roles: RealmRole[]) => SetMetadata(ROLES_KEY, roles);

function requireRoles(...roles: RealmRole[]) {
  return applyDecorators(UseGuards(KeycloakAuthGuard, RolesGuard), Roles(...roles));
}

export const RequireAppRoles = () => requireRoles(...APP_REALM_ROLES);
export const RequireAdminRole = () => requireRoles('admin');
