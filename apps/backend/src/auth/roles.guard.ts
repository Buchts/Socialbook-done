import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY, type RealmRole } from './realm-roles';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<RealmRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{
      user?: { realm_access?: unknown };
    }>();
    const realmRoles = this.getRealmRoles(request.user?.realm_access);
    if (!requiredRoles.some((role) => realmRoles.includes(role))) {
      throw new ForbiddenException('Insufficient role');
    }
    return true;
  }

  private getRealmRoles(access: unknown): string[] {
    if (!access || typeof access !== 'object' || Array.isArray(access) || !('roles' in access)) {
      return [];
    }

    const { roles } = access;
    if (!Array.isArray(roles) || !roles.every((role) => typeof role === 'string')) {
      return [];
    }
    return roles;
  }
}
