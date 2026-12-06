import { ApiBearerAuth, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { usernameFromPayload } from '../../auth/current-user';
import { KeycloakAuthGuard } from '../../auth/keycloak.guard';
import { InternalApiGuard } from '../../auth/internal-api.guard';
import { FriendsService } from '../../friends/friends.service';
import { FriendDto } from '../../dto/app.dto';
import { BooklistsClientService } from './booklists-client.service';

type AuthRequest = {
  user?: Record<string, unknown>;
};

@Controller()
export class SocialController {
  constructor(
    private readonly friendsService: FriendsService,
    private readonly booklistsClientService: BooklistsClientService,
  ) {}

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Get('friends')
  async listFriends(@Req() req: AuthRequest) {
    const ownerId =
      usernameFromPayload(req.user);
    if (!ownerId) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.FORBIDDEN);
    }
    const friends = await this.friendsService.listFriends(ownerId);
    return { friends };
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Post('friends')
  async addFriend(@Body() body: FriendDto, @Req() req: AuthRequest) {
    const ownerId =
      usernameFromPayload(req.user);
    if (!ownerId) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.FORBIDDEN);
    }
    if (!body?.friendId) {
      throw new HttpException({ error: 'Missing friend' }, HttpStatus.BAD_REQUEST);
    }
    if (body.friendId === ownerId) {
      throw new HttpException({ error: 'Cannot add yourself' }, HttpStatus.BAD_REQUEST);
    }
    const friend = await this.friendsService.addFriend(ownerId, body.friendId);
    return { ok: true, friend };
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Get('friends/:friendId/booklists')
  async getFriendBooklists(@Param('friendId') friendId: string) {
    if (!friendId) {
      throw new HttpException({ error: 'Missing friend' }, HttpStatus.BAD_REQUEST);
    }
    try {
      const lists = await this.booklistsClientService.listPublicByOwner(friendId);
      return { booklists: lists };
    } catch {
      throw new HttpException({ error: 'Booklist service unavailable' }, HttpStatus.SERVICE_UNAVAILABLE);
    }
  }

  @Get('health')
  health() {
    return { status: 'ok', service: 'social', time: new Date().toISOString() };
  }

  @UseGuards(InternalApiGuard)
  @Get('internal/followers/:username')
  async listFollowers(@Param('username') username: string) {
    return { followers: await this.friendsService.listFollowers(username) };
  }

  @Get('social/health')
  serviceHealth() {
    return { status: 'ok', service: 'social', time: new Date().toISOString() };
  }
}
