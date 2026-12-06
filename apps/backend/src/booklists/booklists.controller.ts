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
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { OptionalKeycloakAuthGuard } from '../auth/optional-keycloak.guard';
import { APP_REALM_ROLES, getRealmRoles } from '../auth/realm-roles';
import { RequireAppRoles } from '../auth/roles.decorator';
import { AddBooklistItemDto, CreateBooklistDto } from './booklists.dto';
import { BooklistsService } from './booklists.service';

type AuthRequest = {
  user?: {
    sub?: string;
    preferred_username?: unknown;
    username?: unknown;
    realm_access?: unknown;
  };
};

@Controller()
export class BooklistsController {
  constructor(private readonly booklistsService: BooklistsService) {}

  @Get('health')
  health() {
    return { status: 'ok', service: 'booklists', time: new Date().toISOString() };
  }

  // Register this literal path before the public owner selector.
  @Get('booklists/health')
  serviceHealth() {
    return this.health();
  }

  @Get('booklists')
  async searchBooklists(@Query('search') search?: string) {
    if (search !== undefined && typeof search !== 'string') {
      throw new HttpException({ error: 'Invalid search' }, HttpStatus.BAD_REQUEST);
    }
    if (!search) {
      return { booklists: [] };
    }
    const lists = await this.booklistsService.searchPublicLists(search);
    return { booklists: lists };
  }

  @RequireAppRoles()
  @Header('Cache-Control', 'private, no-store')
  @Get('me/booklists')
  async listMyBooklists(@Query() query: Record<string, unknown>, @Req() req: AuthRequest) {
    if (Object.keys(query).length > 0) {
      throw new HttpException(
        { error: 'Owner collection does not accept query parameters' },
        HttpStatus.BAD_REQUEST,
      );
    }
    const lists = await this.booklistsService.findByOwner(this.requireSubject(req));
    return { booklists: lists };
  }

  @Get(['booklists/:ownerId', 'internal/booklists/public/:ownerId'])
  async listPublicBooklists(@Param('ownerId') ownerId: string) {
    const lists = await this.booklistsService.findPublicByOwner(ownerId);
    return { booklists: lists };
  }

  @RequireAppRoles()
  @Header('Cache-Control', 'private, no-store')
  @Post('booklists')
  async createBooklist(@Body() body: CreateBooklistDto, @Req() req: AuthRequest) {
    const subject = this.requireSubject(req);
    const ownerUsername = [req.user?.preferred_username, req.user?.username].find(
      (value): value is string => typeof value === 'string' && value.trim().length > 0,
    );
    return this.booklistsService.create(subject, body, ownerUsername);
  }

  @UseGuards(OptionalKeycloakAuthGuard)
  @Header('Cache-Control', 'private, no-store')
  @Get('booklists/:booklistId/items')
  async listBooklistItems(@Param('booklistId') booklistId: string, @Req() req: AuthRequest) {
    const realmRoles = getRealmRoles(req.user?.realm_access);
    const subject = APP_REALM_ROLES.some((role) => realmRoles.includes(role))
      ? req.user?.sub
      : undefined;
    const items = await this.booklistsService.listItems(booklistId, subject);
    if (!items) {
      throw new HttpException({ error: 'Booklist not found' }, HttpStatus.NOT_FOUND);
    }
    return { items };
  }

  @RequireAppRoles()
  @Header('Cache-Control', 'private, no-store')
  @Post('booklists/:booklistId/items')
  async addBooklistItem(
    @Param('booklistId') booklistId: string,
    @Body() body: AddBooklistItemDto,
    @Req() req: AuthRequest,
  ) {
    const item = await this.booklistsService.addItem(booklistId, this.requireSubject(req), body);
    if (!item) {
      throw new HttpException({ error: 'Booklist not found' }, HttpStatus.NOT_FOUND);
    }
    return item;
  }

  @RequireAppRoles()
  @Delete('booklists/:booklistId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteBooklist(@Param('booklistId') booklistId: string, @Req() req: AuthRequest) {
    const deleted = await this.booklistsService.deleteList(booklistId, this.requireSubject(req));
    if (!deleted) {
      throw new HttpException({ error: 'Booklist not found' }, HttpStatus.NOT_FOUND);
    }
  }

  private requireSubject(req: AuthRequest): string {
    const subject = req.user?.sub;
    if (!subject) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.FORBIDDEN);
    }
    return subject;
  }
}
