import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { getRealmRoles, ROLES_KEY, type RealmRole } from './realm-roles';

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
    const realmRoles = getRealmRoles(request.user?.realm_access);
    if (!requiredRoles.some((role) => realmRoles.includes(role))) {
      throw new ForbiddenException('Insufficient role');
    }
    return true;
  }
}
