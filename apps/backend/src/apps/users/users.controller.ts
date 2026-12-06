import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { KeycloakAdminService } from '../../auth/keycloak-admin.service';
import { RequireAdminRole, RequireAppRoles } from '../../auth/roles.decorator';
import { AdminUserStatusDto, ProfileImageDto } from '../../dto/app.dto';
import { ProfilesService } from '../../profiles/profiles.service';
import { isProfileImageUrl, isPublicUsername, MAX_PUBLIC_USERNAME_LENGTH, publicProfile } from '../../profiles/public-profile';
import { PublicProfileResponse, ReaderSearchResponse, profileImageRequest } from './public-users.openapi';

type AuthRequest = {
  user?: Record<string, unknown>;
};

function usersError(statusCode: number, code: string, message: string): never {
  throw new HttpException({ statusCode, code, message }, statusCode);
}

function profileNotFound(): never {
  return usersError(404, 'PROFILE_NOT_FOUND', 'Profile not found');
}

async function withProfileStore<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch {
    return usersError(503, 'PROFILE_STORE_UNAVAILABLE', 'Profile storage is temporarily unavailable');
  }
}

@Controller()
export class UsersController {
  constructor(
    private readonly keycloakAdminService: KeycloakAdminService,
    private readonly profilesService: ProfilesService,
  ) {}

  @Get('profile/:username')
  @ApiParam({ name: 'username', schema: { type: 'string', maxLength: MAX_PUBLIC_USERNAME_LENGTH } })
  @ApiOkResponse({ type: PublicProfileResponse })
  @ApiBadRequestResponse({ description: 'Invalid public username' })
  @ApiNotFoundResponse({ description: 'Unknown or concealed profile' })
  @ApiBadGatewayResponse({ description: 'Invalid or failed identity provider response' })
  @ApiServiceUnavailableResponse({ description: 'Identity provider or profile storage unavailable' })
  async profile(@Param('username') username: string) {
    if (!isPublicUsername(username)) {
      return usersError(400, 'INVALID_USERNAME', 'Invalid public username');
    }

    const reader = await this.keycloakAdminService.lookupPublicReader(username);
    if (!reader) return profileNotFound();

    const profile = await withProfileStore(() => this.profilesService.findBySubject(reader.subject));
    return publicProfile(reader.username, profile);
  }

  @RequireAppRoles()
  @Post('profile/image')
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiBody({ schema: profileImageRequest })
  @ApiOkResponse({ type: PublicProfileResponse })
  @ApiBadRequestResponse({ description: 'Invalid image or unexpected request fields' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
  @ApiForbiddenResponse({ description: 'Application realm role required' })
  @ApiNotFoundResponse({ description: 'Unknown or concealed profile' })
  @ApiBadGatewayResponse({ description: 'Invalid or failed identity provider response' })
  @ApiServiceUnavailableResponse({ description: 'Identity provider or profile storage unavailable' })
  async updateProfileImage(@Body() body: ProfileImageDto, @Req() req: AuthRequest) {
    const subject = req.user?.sub;
    if (typeof subject !== 'string' || !subject.trim()) {
      return usersError(403, 'MISSING_PROFILE_SUBJECT', 'Profile identity is unavailable');
    }
    const imageUrl = body?.imageUrl;
    if (!isProfileImageUrl(imageUrl) || Object.keys(body).some(key => key !== 'imageUrl')) {
      return usersError(400, 'INVALID_PROFILE_IMAGE', 'Provide only a valid public image URL');
    }

    const reader = await this.keycloakAdminService.lookupPublicReaderBySubject(subject);
    if (!reader || reader.subject !== subject) return profileNotFound();

    const updated = await withProfileStore(() => this.profilesService.upsertImage(subject, imageUrl));
    if (!updated) return usersError(503, 'PROFILE_STORE_UNAVAILABLE', 'Profile update could not be completed');

    return publicProfile(reader.username, updated);
  }

  @RequireAppRoles()
  @Get('users')
  @Header('Cache-Control', 'private, no-store')
  @ApiBearerAuth()
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Search public usernames. Omitted or blank input returns an empty list.',
    schema: { type: 'string', maxLength: MAX_PUBLIC_USERNAME_LENGTH },
  })
  @ApiOkResponse({ type: ReaderSearchResponse })
  @ApiBadRequestResponse({ description: 'Invalid, duplicate or unexpected search parameter' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
  @ApiForbiddenResponse({ description: 'Application realm role required' })
  @ApiBadGatewayResponse({ description: 'Invalid or failed identity provider response' })
  @ApiServiceUnavailableResponse({ description: 'Identity provider or profile storage unavailable' })
  async searchUsers(@Req() req: { originalUrl: string }) {
    // Use the original query so duplicate and structured keys cannot be coerced or dropped.
    const queryStart = req.originalUrl.indexOf('?');
    const query = queryStart === -1 ? '' : req.originalUrl.slice(queryStart + 1);
    const params = new URLSearchParams(query);
    const input = params.get('search') ?? '';
    if (params.size > 1 || (params.size === 1 && !params.has('search'))
      || input.length > MAX_PUBLIC_USERNAME_LENGTH) {
      return usersError(400, 'INVALID_READER_SEARCH', 'Provide at most one valid search parameter');
    }
    const search = input.trim();
    if (!search) return { users: [] };
    if (!isPublicUsername(search)) {
      return usersError(400, 'INVALID_READER_SEARCH', 'Search must use public username characters');
    }

    const readers = await this.keycloakAdminService.searchPublicReaders(search);
    if (!readers.length) return { users: [] };

    const profiles = await withProfileStore(
      () => this.profilesService.findBySubjects(readers.map(reader => reader.subject)),
    );
    const profileBySubject = new Map(profiles.map(profile => [profile.ownerSubject, profile]));
    return {
      users: readers.map(reader => publicProfile(reader.username, profileBySubject.get(reader.subject))),
    };
  }

  @RequireAdminRole()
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

  @RequireAdminRole()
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
