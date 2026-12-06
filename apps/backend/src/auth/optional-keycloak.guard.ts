import { ExecutionContext, Injectable } from '@nestjs/common';
import { KeycloakAuthGuard } from './keycloak.guard';

@Injectable()
export class OptionalKeycloakAuthGuard extends KeycloakAuthGuard {
  async canActivate(context: ExecutionContext) {
    if (!context.switchToHttp().getRequest().headers.authorization) return true;
    return super.canActivate(context);
  }
}
