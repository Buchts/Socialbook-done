import { Injectable } from '@nestjs/common';
import { Review } from './reviews/review.schema';
import { ReviewPayload, ReviewsService } from './reviews/reviews.service';
import { QueueService } from './queue/queue.service';
import { CommentsService } from './comments/comments.service';

type FeedItem = {
  id?: string;
  user: string;
  action: string;
  book: string;
  rating?: number;
  review?: string;
  status: string;
  created_at: string;
  coverUrl?: string;
};

type Shelf = {
  want_to_read: string[];
  currently_reading: string[];
  finished: string[];
  history: { label: string; finished: number }[];
};

@Injectable()
export class AppService {
  constructor(
    private readonly reviewsService: ReviewsService,
    private readonly queueService: QueueService,
    private readonly commentsService: CommentsService,
  ) {}

  private readonly buildTag =
    process.env.BACKEND_IMAGE_TAG ?? process.env.BUILD_TAG ?? 'unknown';

  private catalog: { title: string; genre: string; avg: number }[] = [
    { title: 'Tomorrow, and Tomorrow, and Tomorrow', genre: 'Novel', avg: 4.8 },
    { title: 'Station Eleven', genre: 'Sci-Fi', avg: 4.7 },
    { title: 'The Thursday Murder Club', genre: 'Mystery', avg: 4.4 },
    { title: 'Lessons in Chemistry', genre: 'Novel', avg: 4.5 },
    { title: 'Fourth Wing', genre: 'Fantasy', avg: 4.2 },
    { title: 'The Anthropocene Reviewed', genre: 'Non-Fiction', avg: 4.6 },
  ];

  async getFeed(cursor?: string, limit = 30) {
    const reviews = await this.reviewsService.findFeedPage(cursor, limit);
    return {
      feed: reviews.slice(0, limit).map((review) => this.toFeedItem(review)),
      nextCursor: reviews.length > limit ? reviews[limit - 1]._id?.toString() : undefined,
      lastRefreshed: new Date().toISOString(),
    };
  }

  async getShelf(user: string) {
    const activity = await this.reviewsService.findReadingActivity(user);
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const yearStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
    const shelf: Shelf = {
      want_to_read: [],
      currently_reading: [],
      finished: [],
      history: [
        { label: 'This Month', finished: 0 },
        { label: 'This Year', finished: 0 },
      ],
    };
    const seen = new Set<string>();
    for (const { book, status, created_at } of activity) {
      if (seen.has(book)) continue;
      if (status !== 'finished' && status !== 'currently_reading' && status !== 'want_to_read') {
        continue;
      }
      seen.add(book);
      shelf[status].push(book);
      if (status === 'finished' && created_at) {
        if (created_at >= monthStart) shelf.history[0].finished++;
        if (created_at >= yearStart) shelf.history[1].finished++;
      }
    }
    return { shelf };
  }

  async getRecommendations(user: string) {
    const activity = await this.reviewsService.findReadingActivity(user);
    const ratings = new Map<string, { total: number; count: number }>();
    const ratedBooks = new Set<string>();
    for (const { book, genre, rating } of activity) {
      if (ratedBooks.has(book)) continue;
      ratedBooks.add(book);
      const aggregate = ratings.get(genre) ?? { total: 0, count: 0 };
      aggregate.total += rating;
      aggregate.count++;
      ratings.set(genre, aggregate);
    }
    const recommendations = this.catalog
      .filter(({ title }) => !ratedBooks.has(title))
      .map((book) => {
        const aggregate = ratings.get(book.genre);
        const score = aggregate ? 0.65 * (aggregate.total / aggregate.count) + 0.35 * book.avg : book.avg;
        const reason = aggregate ? `Based on your ${book.genre} ratings` : 'Popular in the catalog';
        return { ...book, score: Number(score.toFixed(2)), reason };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
    return { recommendations };
  }

  async getReviews() {
    const reviews = await this.reviewsService.findAll();
    return { reviews: reviews.map((review) => this.toResponse(review)) };
  }

  async getBooks(options: Parameters<ReviewsService['searchBooks']>[0]) {
    const page = options.page ?? 1;
    const limit = options.limit ?? 24;
    const { items, total, genres } = await this.reviewsService.searchBooks({ ...options, page, limit });
    return { books: items, total, page, limit, hasMore: page * limit < total, genres };
  }

  async getBookDetails(book: string) {
    const reviews = await this.reviewsService.findByBook(book);
    const reviewIds = reviews
      .map((review) => (review as any)._id?.toString?.())
      .filter(Boolean);
    const comments = await this.commentsService.listByReviewIds(reviewIds);
    const commentThreads = this.buildCommentThreads(comments);
    return {
      book,
      reviews: reviews.map((review) => {
        const id = (review as any)._id?.toString?.();
        return {
          ...this.toResponse(review),
          comments: commentThreads[id] || [],
        };
      }),
    };
  }

  async addBookReview(
    book: string,
    user: string,
    payload: Omit<ReviewPayload, 'book' | 'user'>,
  ) {
    const created = await this.reviewsService.create({
      ...payload,
      book,
      user,
    });

    try {
      await this.queueService.publishReviewCreated(this.toFeedItem(created));
    } catch (err) {
      console.warn('RabbitMQ publish failed:', err);
    }

    return this.toResponse(created);
  }

  async addReviewComment(reviewId: string, user: string, message: string) {
    const review = await this.reviewsService.findById(reviewId);
    if (!review) {
      return null;
    }
    await this.commentsService.create({
      reviewId, user, message, notificationTarget: review.user !== user ? review.user : undefined,
    });
    return this.toResponse(review as Review);
  }

  async addReplyToComment(
    reviewId: string,
    parentCommentId: string,
    user: string,
    message: string,
  ) {
    const parent = await this.commentsService.findById(parentCommentId);
    if (!parent || parent.reviewId !== reviewId) {
      return null;
    }
    return this.commentsService.create({
      reviewId,
      user,
      message,
      parentCommentId,
      notificationTarget: parent.user !== user ? parent.user : undefined,
    });
  }

  async addReview(payload: ReviewPayload) {
    const created = await this.reviewsService.create(payload);

    try {
      await this.queueService.publishReviewCreated(this.toFeedItem(created));
    } catch (err) {
      console.warn('RabbitMQ publish failed:', err);
    }

    return this.toResponse(created);
  }

  hasRequiredReviewFields(payload: ReviewPayload) {
    const required: (keyof ReviewPayload)[] = ['user', 'book', 'rating', 'review', 'genre'];
    return required.every(
      (field) => payload[field] !== undefined && payload[field] !== null && payload[field] !== '',
    );
  }

  health() {
    return { status: 'ok', time: new Date().toISOString(), build: this.buildTag };
  }

  private toFeedItem(review: Review): FeedItem {
    return {
      id: (review as any)._id?.toString?.() ?? undefined,
      user: review.user,
      action: 'reviewed',
      book: review.book,
      rating: review.rating,
      review: review.review,
      status: review.status ?? 'review',
      created_at: this.formatCreatedAt(review.created_at),
      coverUrl: review.coverUrl,
    };
  }

  private toResponse(review: Review) {
    return {
      id: (review as any)._id?.toString?.() ?? undefined,
      user: review.user,
      book: review.book,
      rating: review.rating,
      review: review.review,
      genre: review.genre,
      created_at: this.formatCreatedAt(review.created_at),
      coverUrl: (review as any).coverUrl,
      comments: [],
    };
  }

  private buildCommentThreads(comments: any[]) {
    const byReview: Record<string, any[]> = {};
    const byId: Record<string, any> = {};
    comments.forEach((comment) => {
      const id = comment._id?.toString?.() ?? '';
      byId[id] = {
        id,
        reviewId: comment.reviewId,
        user: comment.user,
        message: comment.message,
        created_at: this.formatCreatedAt(comment.created_at),
        parentCommentId: comment.parentCommentId,
        replies: [],
      };
    });
    Object.values(byId).forEach((comment: any) => {
      if (comment.parentCommentId && byId[comment.parentCommentId]) {
        byId[comment.parentCommentId].replies.push(comment);
      } else {
        if (!byReview[comment.reviewId]) {
          byReview[comment.reviewId] = [];
        }
        byReview[comment.reviewId].push(comment);
      }
    });
    return byReview;
  }

  private formatCreatedAt(value: unknown) {
    if (typeof value === 'string') return value;
    if (value instanceof Date) return value.toISOString();
    return new Date().toISOString();
  }


}
