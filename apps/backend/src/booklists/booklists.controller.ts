import { ApiBearerAuth, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Min } from 'class-validator';
import { usernameFromPayload } from '../auth/current-user';
import { InternalApiGuard } from '../auth/internal-api.guard';
import { KeycloakAuthGuard } from '../auth/keycloak.guard';
import { OptionalKeycloakAuthGuard } from '../auth/optional-keycloak.guard';
import { BooklistsService } from './booklists.service';

class CreateBooklistPayload {
  @ApiProperty()
  @IsNotEmpty()
  @IsString()
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: ['public', 'private', 'unlisted'] })
  @IsOptional()
  @IsIn(['public', 'private', 'unlisted'])
  visibility?: 'public' | 'private' | 'unlisted';

  @ApiPropertyOptional({ format: 'uri' })
  @IsOptional()
  @IsString()
  coverUrl?: string;
}

class AddBooklistItemPayload {
  @ApiProperty()
  @IsNotEmpty()
  @IsString()
  bookId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;
}

type AuthRequest = {
  user?: Record<string, unknown>;
};

@Controller()
export class BooklistsController {
  constructor(private readonly booklistsService: BooklistsService) {}

  @Get('booklists/health')
  serviceHealth() {
    return { status: 'ok', service: 'booklists', time: new Date().toISOString() };
  }

  @Get('booklists')
  async searchBooklists(@Query('search') search?: string) {
    if (!search) {
      return { booklists: [] };
    }
    const lists = await this.booklistsService.searchPublicLists(search);
    return { booklists: lists };
  }

  @UseGuards(OptionalKeycloakAuthGuard)
  @Get('booklists/:ownerId')
  async listBooklists(@Param('ownerId') ownerId: string, @Req() req: AuthRequest) {
    if (!ownerId) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.BAD_REQUEST);
    }
    const viewer = usernameFromPayload(req.user);
    const lists = viewer === ownerId
      ? await this.booklistsService.findByOwner(ownerId)
      : await this.booklistsService.findPublicByOwner(ownerId);
    return { booklists: lists };
  }

  @UseGuards(InternalApiGuard)
  @Get('internal/booklists/public/:ownerId')
  async listPublicBooklists(@Param('ownerId') ownerId: string) {
    if (!ownerId) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.BAD_REQUEST);
    }
    const lists = await this.booklistsService.findPublicByOwner(ownerId);
    return { booklists: lists };
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Post('booklists')
  async createBooklist(@Body() body: CreateBooklistPayload, @Req() req: AuthRequest) {
    const ownerId = usernameFromPayload(req.user);
    if (!ownerId) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.FORBIDDEN);
    }
    if (!body?.name) {
      throw new HttpException({ error: 'Missing name' }, HttpStatus.BAD_REQUEST);
    }
    const created = await this.booklistsService.create(ownerId, body);
    return created;
  }

  @UseGuards(OptionalKeycloakAuthGuard)
  @Get('booklists/:booklistId/items')
  async listBooklistItems(@Param('booklistId') booklistId: string, @Req() req: AuthRequest) {
    if (!booklistId) {
      throw new HttpException({ error: 'Missing booklist' }, HttpStatus.BAD_REQUEST);
    }
    const viewer = usernameFromPayload(req.user);
    const items = await this.booklistsService.listItems(booklistId, String(viewer || ''));
    if (!items) throw new HttpException({ error: 'Booklist not found' }, HttpStatus.NOT_FOUND);
    return { items };
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Post('booklists/:booklistId/items')
  async addBooklistItem(
    @Param('booklistId') booklistId: string,
    @Body() body: AddBooklistItemPayload,
    @Req() req: AuthRequest,
  ) {
    const ownerId = usernameFromPayload(req.user);
    if (!ownerId) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.FORBIDDEN);
    }
    if (!booklistId || !body?.bookId) {
      throw new HttpException({ error: 'Missing required fields' }, HttpStatus.BAD_REQUEST);
    }
    const item = await this.booklistsService.addItem(booklistId, ownerId, body);
    if (!item) {
      throw new HttpException({ error: 'Booklist not found' }, HttpStatus.NOT_FOUND);
    }
    return item;
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Delete('booklists/:booklistId')
  async deleteBooklist(@Param('booklistId') booklistId: string, @Req() req: AuthRequest) {
    const ownerId = usernameFromPayload(req.user);
    if (!ownerId) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.FORBIDDEN);
    }
    if (!booklistId) {
      throw new HttpException({ error: 'Missing booklist' }, HttpStatus.BAD_REQUEST);
    }
    const deleted = await this.booklistsService.deleteList(booklistId, ownerId);
    if (!deleted) {
      throw new HttpException({ error: 'Booklist not found' }, HttpStatus.NOT_FOUND);
    }
    return { ok: true };
  }

  @Get('health')
  health() {
    return { status: 'ok', service: 'booklists', time: new Date().toISOString() };
  }

}
