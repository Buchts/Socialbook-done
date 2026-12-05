import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import {
  ImportDto,
  CommentDto,
  ReplyDto,
  ProfileImageDto,
  BookReviewDto,
  FriendDto,
  CreateReviewDto,
  AdminUserStatusDto,
} from '../src/dto/app.dto';

describe('Application DTO validation', () => {
  const review = {
    user: 'alice',
    book: 'Example Book',
    rating: 4,
    review: 'A good book',
    genre: 'Fantasy',
  };

  it('accepts an import without optional source', () => {
    const dto = plainToInstance(ImportDto, {
      query: 'Example Book',
    });

    expect(validateSync(dto)).toHaveLength(0);
  });

  it('rejects an invalid import query', () => {
    const dto = plainToInstance(ImportDto, {
      query: 123,
    });

    expect(validateSync(dto).map(e => e.property))
      .toContain('query');
  });

  it('rejects a nonstring comment', () => {
    const dto = plainToInstance(CommentDto, {
      message: 123,
    });

    expect(validateSync(dto).map(e => e.property))
      .toContain('message');
  });

  it('rejects a reply without a review ID', () => {
    const dto = plainToInstance(ReplyDto, {
      message: 'Example reply',
    });

    expect(validateSync(dto).map(e => e.property))
      .toContain('reviewId');
  });

  it('rejects a nonstring profile image', () => {
    const dto = plainToInstance(ProfileImageDto, {
      imageUrl: 123,
    });

    expect(validateSync(dto).map(e => e.property))
      .toContain('imageUrl');
  });

  it('accepts an empty optional book review DTO', () => {
    const dto = plainToInstance(BookReviewDto, {});
    expect(validateSync(dto)).toHaveLength(0);
  });

  it('rejects a nonnumeric book rating', () => {
    const dto = plainToInstance(BookReviewDto, {
      rating: 'invalid',
    });

    expect(validateSync(dto).map(e => e.property))
      .toContain('rating');
  });

  it('rejects a missing friend ID', () => {
    const dto = plainToInstance(FriendDto, {});
    expect(validateSync(dto).map(e => e.property))
      .toContain('friendId');
  });

  it('accepts valid review data', () => {
    const dto = plainToInstance(CreateReviewDto, review);
    expect(validateSync(dto)).toHaveLength(0);
  });

  it('rejects a review without a rating', () => {
    const dto = plainToInstance(CreateReviewDto, {
      ...review,
      rating: undefined,
    });

    expect(validateSync(dto).map(e => e.property))
      .toContain('rating');
  });

  it('accepts a boolean admin status', () => {
    const dto = plainToInstance(AdminUserStatusDto, {
      enabled: false,
    });

    expect(dto.enabled).toBe(false);
    expect(validateSync(dto)).toHaveLength(0);
  });
});
