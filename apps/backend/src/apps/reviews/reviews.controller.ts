import { ApiBearerAuth, ApiQuery, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AppService } from '../../app.service';
import { usernameFromPayload } from '../../auth/current-user';
import { KeycloakAuthGuard } from '../../auth/keycloak.guard';
import { QueueService } from '../../queue/queue.service';
import type { BookSort } from '../../reviews/reviews.service';
import {
  BookReviewDto,
  CommentDto,
  CreateReviewDto,
  ImportDto,
  ReplyDto,
} from '../../dto/app.dto';

type AuthRequest = {
  user?: Record<string, unknown>;
};

@Controller()
export class ReviewsController {
  constructor(
    private readonly appService: AppService,
    private readonly queueService: QueueService,
  ) {}

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @ApiQuery({ name: 'cursor', required: false, description: 'Opaque nextCursor from the previous page' })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 30 } })
  @UseGuards(KeycloakAuthGuard)
  @Get('feed')
  async getFeed(@Query('cursor') cursor?: string, @Query('limit') pageSize?: string) {
    const limit = pageSize === undefined ? 30 : Number(pageSize);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new HttpException({ error: 'Limit must be between 1 and 100' }, HttpStatus.BAD_REQUEST);
    }
    return this.appService.getFeed(cursor, limit);
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Get('shelf')
  getShelf(@Req() req: AuthRequest) {
    return this.appService.getShelf(this.requireUsername(req));
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Get('recommendations')
  getRecommendations(@Req() req: AuthRequest) {
    return this.appService.getRecommendations(this.requireUsername(req));
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Get('reviews')
  async getReviews() {
    return this.appService.getReviews();
  }

  @ApiQuery({ name: 'search', required: false, description: 'Case-insensitive title match' })
  @ApiQuery({ name: 'genre', required: false })
  @ApiQuery({ name: 'sort', required: false, enum: ['popular', 'rating', 'recent', 'title'] })
  @ApiQuery({ name: 'page', required: false, schema: { type: 'integer', minimum: 1, default: 1 } })
  @ApiQuery({ name: 'limit', required: false, schema: { type: 'integer', minimum: 1, maximum: 60, default: 24 } })
  @Get('books')
  async getBooks(
    @Query('search') search?: string,
    @Query('genre') genre?: string,
    @Query('sort') sort = 'popular',
    @Query('page') pageParam?: string,
    @Query('limit') limitParam?: string,
  ) {
    const page = pageParam === undefined ? 1 : Number(pageParam);
    const limit = limitParam === undefined ? 24 : Number(limitParam);
    if (!Number.isInteger(page) || page < 1 || page > 1000) {
      throw new HttpException({ error: 'Page must be between 1 and 1000' }, HttpStatus.BAD_REQUEST);
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 60) {
      throw new HttpException({ error: 'Limit must be between 1 and 60' }, HttpStatus.BAD_REQUEST);
    }
    if (!['popular', 'rating', 'recent', 'title'].includes(sort)) {
      throw new HttpException({ error: 'Unknown sort' }, HttpStatus.BAD_REQUEST);
    }
    if ((search?.length ?? 0) > 200 || (genre?.length ?? 0) > 100) {
      throw new HttpException({ error: 'Search is too long' }, HttpStatus.BAD_REQUEST);
    }
    return this.appService.getBooks({ search, genre, sort: sort as BookSort, page, limit });
  }

  @Get('books/:book')
  async getBook(@Param('book') book: string) {
    if (!book) {
      throw new HttpException({ error: 'Missing book' }, HttpStatus.BAD_REQUEST);
    }
    return this.appService.getBookDetails(book);
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Post('books/:book/reviews')
  async addBookReview(
    @Param('book') book: string,
    @Body() body: BookReviewDto,
    @Req() req: AuthRequest,
  ) {
    const ownerId =
      usernameFromPayload(req.user);
    if (!ownerId) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.FORBIDDEN);
    }
    if (!book || !body?.review || !body?.genre) {
      throw new HttpException({ error: 'Missing required fields' }, HttpStatus.BAD_REQUEST);
    }
    const rating = Number(body.rating);
    if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
      throw new HttpException({ error: 'Invalid rating' }, HttpStatus.BAD_REQUEST);
    }
    return this.appService.addBookReview(book, ownerId, {
      rating,
      review: body.review,
      genre: body.genre,
      status: body.status,
      coverUrl: body.coverUrl,
    });
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Post('reviews')
  async createReview(@Body() body: CreateReviewDto, @Req() req: AuthRequest) {
    const review = { ...body, user: this.requireUsername(req) };
    if (!this.appService.hasRequiredReviewFields(review) || review.rating < 1 || review.rating > 5) {
      throw new HttpException({ error: 'Missing required fields' }, HttpStatus.BAD_REQUEST);
    }

    return this.appService.addReview(review);
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Post('reviews/:reviewId/comments')
  async addReviewComment(
    @Param('reviewId') reviewId: string,
    @Body() body: CommentDto,
    @Req() req: AuthRequest,
  ) {
    const ownerId =
      usernameFromPayload(req.user);
    if (!ownerId) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.FORBIDDEN);
    }
    if (!reviewId || !body?.message) {
      throw new HttpException({ error: 'Missing comment' }, HttpStatus.BAD_REQUEST);
    }
    const updated = await this.appService.addReviewComment(reviewId, ownerId, body.message);
    if (!updated) {
      throw new HttpException({ error: 'Review not found' }, HttpStatus.NOT_FOUND);
    }
    return updated;
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Post('comments/:commentId/replies')
  async addCommentReply(
    @Param('commentId') commentId: string,
    @Body() body: ReplyDto,
    @Req() req: AuthRequest,
  ) {
    const ownerId =
      usernameFromPayload(req.user);
    if (!ownerId) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.FORBIDDEN);
    }
    if (!commentId || !body?.message || !body?.reviewId) {
      throw new HttpException({ error: 'Missing reply' }, HttpStatus.BAD_REQUEST);
    }
    const created = await this.appService.addReplyToComment(
      body.reviewId,
      commentId,
      ownerId,
      body.message,
    );
    if (!created) {
      throw new HttpException({ error: 'Comment not found' }, HttpStatus.NOT_FOUND);
    }
    return created;
  }

  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Missing, invalid or expired access token' })
  @UseGuards(KeycloakAuthGuard)
  @Post('imports')
  @HttpCode(HttpStatus.ACCEPTED)
  async requestImport(@Body() body: ImportDto) {
    if (!body?.query) {
      throw new HttpException({ error: 'Missing import query' }, HttpStatus.BAD_REQUEST);
    }
    try {
      if (await this.queueService.enqueueImport({ query: body.query, source: body.source })) {
        return { ok: true };
      }
    } catch {
      // The queue may be unavailable even while the API and database remain healthy.
    }
    throw new HttpException({ error: 'Import queue unavailable' }, HttpStatus.SERVICE_UNAVAILABLE);
  }

  @Get('health')
  health() {
    return { service: 'reviews', ...this.appService.health() };
  }

  @Get('reviews/health')
  serviceHealth() {
    return { service: 'reviews', ...this.appService.health() };
  }

  private requireUsername(req: AuthRequest) {
    const username = usernameFromPayload(req.user);
    if (typeof username !== 'string' || !username) {
      throw new HttpException({ error: 'Missing owner' }, HttpStatus.FORBIDDEN);
    }
    return username;
  }
}
