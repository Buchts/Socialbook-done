import { ApiBearerAuth, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { usernameFromPayload } from '../../auth/current-user';
import { KeycloakAuthGuard } from '../../auth/keycloak.guard';
import { KeycloakAdminService } from '../../auth/keycloak-admin.service';
import { KeycloakAuthService } from '../../auth/keycloak-auth.service';
import { KeycloakRequestError } from '../../auth/keycloak-http';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { ProfilesService } from '../../profiles/profiles.service';
import {
  AdminUserStatusDto,
  LoginDto,
  ProfileImageDto,
  SignupDto,
} from '../../dto/app.dto';

const ADMIN_ROLE = 'admin';

type AuthRequest = {
  user?: Record<string, unknown>;
};

/** Log-safe description: Keycloak response bodies stay in server logs, never in API responses. */
function describeError(err: unknown) {
  if (err instanceof KeycloakRequestError) {
    return `${err.message} (status ${err.status}) ${err.detail ?? ''}`.trim();
  }
  return (err as Error)?.message ?? String(err);
}

@Controller()
export class UsersController {
  private readonly logger = new Logger(UsersController.name);

  constructor(
    private readonly keycloakAdminService: KeycloakAdminService,
    private readonly keycloakAuthService: KeycloakAuthService,
    private readonly profilesService: ProfilesService,
  ) {}

  @Post('signup')
  async signup(@Body() body: SignupDto) {
    const { username, password, firstName, lastName, email } = body || {};
    if (!username || !password || !firstName || !lastName || !email) {
      throw new HttpException({ error: 'Missing required fields' }, HttpStatus.BAD_REQUEST);
    }

    try {
      await this.keycloakAdminService.createUser(body);
      return { ok: true };
    } catch (err) {
      if (err instanceof KeycloakRequestError && err.status === HttpStatus.CONFLICT) {
        throw new HttpException(
          { error: 'Username or email is already in use' },
          HttpStatus.CONFLICT,
        );
      }
      if (err instanceof KeycloakRequestError && err.status === HttpStatus.BAD_REQUEST) {
        throw new HttpException({ error: 'Signup data was rejected' }, HttpStatus.BAD_REQUEST);
      }
      this.logger.error(`Signup failed: ${describeError(err)}`);
      throw new HttpException({ error: 'Failed to create user' }, HttpStatus.BAD_GATEWAY);
    }
  }

  /**
   * Development/testing helper (password grant). Disabled unless
   * ENABLE_PASSWORD_LOGIN=true; the web app signs in through Keycloak (PKCE).
   */
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() body: LoginDto) {
    if (!this.keycloakAuthService.passwordLoginEnabled) {
      throw new HttpException({ error: 'Password login is disabled' }, HttpStatus.NOT_FOUND);
    }
    const { username, password } = body || {};
    if (!username || !password) {
      throw new HttpException({ error: 'Missing required fields' }, HttpStatus.BAD_REQUEST);
    }

    try {
      return await this.keycloakAuthService.loginWithPassword(username, password);
    } catch (err) {
      if (
        err instanceof KeycloakRequestError &&
        (err.status === HttpStatus.UNAUTHORIZED || err.status === HttpStatus.BAD_REQUEST)
      ) {
        throw new HttpException({ error: 'Invalid username or password' }, HttpStatus.UNAUTHORIZED);
      }
      this.logger.error(`Login failed: ${describeError(err)}`);
      throw new HttpException({ error: 'Login failed' }, HttpStatus.BAD_GATEWAY);
    }
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Get('profile/:username')
  async profile(@Param('username') username: string, @Req() req: AuthRequest) {
    if (!username) {
      throw new HttpException({ error: 'Missing username' }, HttpStatus.BAD_REQUEST);
    }

    try {
      const user = await this.keycloakAdminService.findUserByUsername(username);
      if (!user) {
        throw new HttpException({ error: 'User not found' }, HttpStatus.NOT_FOUND);
      }

      const profile = await this.profilesService.findByUsername(username);
      const owner = usernameFromPayload(req.user);
      return {
        username: user.username,
        firstName: user.firstName,
        lastName: user.lastName,
        ...(owner === user.username && { email: user.email }),
        imageUrl: profile?.imageUrl,
      };
    } catch (err) {
      if (err instanceof HttpException) {
        throw err;
      }
      this.logger.error(`Profile lookup failed: ${describeError(err)}`);
      throw new HttpException({ error: 'Failed to load profile' }, HttpStatus.BAD_GATEWAY);
    }
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Post('profile/image')
  async updateProfileImage(@Body() body: ProfileImageDto, @Req() req: AuthRequest) {
    const ownerId =
      usernameFromPayload(req.user);
    if (!ownerId) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.FORBIDDEN);
    }
    if (!body?.imageUrl) {
      throw new HttpException({ error: 'Missing image url' }, HttpStatus.BAD_REQUEST);
    }
    const updated = await this.profilesService.upsertImage(ownerId, body.imageUrl);
    return { ok: true, profile: updated };
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Get('users')
  async searchUsers(@Query('search') search?: string) {
    if (!search) {
      return { users: [] };
    }
    const users = await this.keycloakAdminService.searchUsers(search);
    return { users };
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard, RolesGuard)
  @Roles(ADMIN_ROLE)
  @Post('admin/users/:username/enabled')
  async setUserEnabled(
    @Param('username') username: string,
    @Body() body: AdminUserStatusDto,
  ) {
    if (!username) {
      throw new HttpException({ error: 'Missing username' }, HttpStatus.BAD_REQUEST);
    }
    const updated = await this.keycloakAdminService.setUserEnabled(username, body.enabled);
    if (!updated) {
      throw new HttpException({ error: 'User not found' }, HttpStatus.NOT_FOUND);
    }
    return { ok: true };
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard, RolesGuard)
  @Roles(ADMIN_ROLE)
  @Delete('admin/users/:username')
  async deleteUser(@Param('username') username: string) {
    if (!username) {
      throw new HttpException({ error: 'Missing username' }, HttpStatus.BAD_REQUEST);
    }
    const deleted = await this.keycloakAdminService.deleteUserByUsername(username);
    if (!deleted) {
      throw new HttpException({ error: 'User not found' }, HttpStatus.NOT_FOUND);
    }
    return { ok: true };
  }

  @Get('health')
  health() {
    return { status: 'ok', service: 'users', time: new Date().toISOString() };
  }

  @Get('users/health')
  serviceHealth() {
    return { status: 'ok', service: 'users', time: new Date().toISOString() };
  }
}
