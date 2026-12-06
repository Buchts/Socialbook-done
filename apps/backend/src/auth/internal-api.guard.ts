import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';

@Injectable()
export class InternalApiGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const key = process.env.INTERNAL_API_KEY;
    const authorization = context.switchToHttp().getRequest().headers.authorization;
    if (!key || typeof authorization !== 'string') return false;
    const actual = Buffer.from(authorization);
    const expected = Buffer.from('Bearer ' + key);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
}
