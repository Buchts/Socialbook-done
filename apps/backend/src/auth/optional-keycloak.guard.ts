import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { KeycloakAuthGuard } from './keycloak.guard';

@Injectable()
export class OptionalKeycloakAuthGuard implements CanActivate {
  constructor(private readonly authGuard: KeycloakAuthGuard) {}

  canActivate(context: ExecutionContext): boolean | Promise<boolean> {
    const { headers } = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
    }>();

    if (headers.authorization === undefined && headers.Authorization === undefined) {
      return true;
    }

    return this.authGuard.canActivate(context);
  }
}
