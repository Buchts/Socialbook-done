import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import {
  SignupDto,
  LoginDto,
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
  const signup = {
    username: 'alice',
    email: 'alice@example.com',
    password: 'synthetic-password',
    firstName: 'Alice',
    lastName: 'Example',
    age: 24,
  };

  const review = {
    user: 'alice',
    book: 'Example Book',
    rating: 4,
    review: 'A good book',
    genre: 'Fantasy',
  };

  it('accepts valid signup data', () => {
    const dto = plainToInstance(SignupDto, signup);
    expect(validateSync(dto)).toHaveLength(0);
  });

  it('rejects invalid email addresses', () => {
    const dto = plainToInstance(SignupDto, {
      ...signup,
      email: 'invalid-email',
    });

    expect(validateSync(dto).map(e => e.property))
      .toContain('email');
  });

  it('rejects a nonnumeric age', () => {
    const dto = plainToInstance(SignupDto, {
      ...signup,
      age: 'invalid',
    });

    expect(validateSync(dto).map(e => e.property))
      .toContain('age');
  });

  it('converts a numeric age string', () => {
    const dto = plainToInstance(SignupDto, {
      ...signup,
      age: '24',
    });

    expect(dto.age).toBe(24);
    expect(validateSync(dto)).toHaveLength(0);
  });

  it('accepts valid login data', () => {
    const dto = plainToInstance(LoginDto, {
      username: 'alice',
      password: 'test-password',
    });

    expect(validateSync(dto)).toHaveLength(0);
  });

  it('rejects login without a password', () => {
    const dto = plainToInstance(LoginDto, {
      username: 'alice',
    });

    expect(validateSync(dto).map(e => e.property))
      .toContain('password');
  });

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
