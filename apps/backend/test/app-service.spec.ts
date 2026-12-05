import 'reflect-metadata';
import { AppService } from '../src/app.service';

const date = new Date('2026-01-01T12:00:00Z');
const payload = { user: 'alice', book: 'Example', rating: 4, review: 'Good', genre: 'Fantasy' };
const row = { ...payload, _id: 'r1', created_at: date };

describe('AppService', () => {
  let reviews: { findAll: jest.Mock; findByBook: jest.Mock; findById: jest.Mock; create: jest.Mock };
  let comments: { listByReviewIds: jest.Mock; findById: jest.Mock; create: jest.Mock };
  let queue: { publishReviewCreated: jest.Mock; publishReviewCommented: jest.Mock };
  let service: AppService;
  beforeEach(() => {
    reviews = { findAll: jest.fn().mockResolvedValue([row]), findByBook: jest.fn().mockResolvedValue([row]), findById: jest.fn().mockResolvedValue(row), create: jest.fn().mockResolvedValue(row) };
    comments = { listByReviewIds: jest.fn().mockResolvedValue([]), findById: jest.fn(), create: jest.fn().mockResolvedValue({ _id: 'c1' }) };
    queue = { publishReviewCreated: jest.fn().mockResolvedValue(undefined), publishReviewCommented: jest.fn().mockResolvedValue(undefined) };
    service = new AppService(reviews as never, queue as never, comments as never);
  });
  it('maps reviews into feed entries with ISO timestamps', async () => {
    const result = await service.getFeed();
    expect(result.feed).toEqual([expect.objectContaining({ id: 'r1', user: 'alice', book: 'Example', rating: 4, action: 'reviewed', status: 'review', created_at: date.toISOString() })]);
    expect(Number.isNaN(Date.parse(result.lastRefreshed))).toBe(false);
  });
  it('returns an empty feed when no reviews exist', async () => {
    reviews.findAll.mockResolvedValue([]);
    expect((await service.getFeed()).feed).toEqual([]);
  });
  it('maps persisted reviews to response objects', async () => {
    expect(await service.getReviews()).toEqual({ reviews: [expect.objectContaining({ id: 'r1', ...payload, created_at: date.toISOString(), comments: [] })] });
  });
  it('preserves string timestamps and supplies missing timestamps', async () => {
    reviews.findAll.mockResolvedValue([{ ...row, created_at: date.toISOString() }, { ...row, created_at: undefined }]);
    const { reviews: result } = await service.getReviews();
    expect(result[0].created_at).toBe(date.toISOString());
    expect(Number.isNaN(Date.parse(result[1].created_at))).toBe(false);
  });
  it('loads the book and constructs nested comment threads', async () => {
    comments.listByReviewIds.mockResolvedValue([
      { _id: 'c1', reviewId: 'r1', user: 'bob', message: 'Hi', created_at: date },
      { _id: 'c2', reviewId: 'r1', user: 'alice', message: 'Reply', parentCommentId: 'c1', created_at: date },
      { _id: 'c3', reviewId: 'r1', user: 'carol', message: 'Another', created_at: date },
    ]);
    const result = await service.getBookDetails('Example');
    expect(reviews.findByBook).toHaveBeenCalledWith('Example');
    expect(comments.listByReviewIds).toHaveBeenCalledWith(['r1']);
    expect(result.book).toBe('Example');
    expect(result.reviews[0].comments).toEqual([
      expect.objectContaining({ id: 'c1', replies: [expect.objectContaining({ id: 'c2', parentCommentId: 'c1', replies: [] })] }),
      expect.objectContaining({ id: 'c3', replies: [] }),
    ]);
  });
  it('returns empty comments for a book review without comments', async () => {
    const result = await service.getBookDetails('Example');
    expect(result.reviews[0].comments).toEqual([]);
  });
  it('returns an empty review list for a book with no reviews', async () => {
    reviews.findByBook.mockResolvedValue([]);
    expect(await service.getBookDetails('Unknown')).toEqual({ book: 'Unknown', reviews: [] });
    expect(comments.listByReviewIds).toHaveBeenCalledWith([]);
  });
  it('creates a book review using the provided authenticated identity and publishes its event', async () => {
    const input = { rating: 4, review: 'Good', genre: 'Fantasy' };
    const result = await service.addBookReview('Example', 'alice', input);
    expect(reviews.create).toHaveBeenCalledWith({ ...input, book: 'Example', user: 'alice' });
    expect(queue.publishReviewCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1', user: 'alice', book: 'Example', rating: 4 }));
    expect(result).toMatchObject({ id: 'r1', ...payload });
  });
  it('does not publish a review when persistence fails', async () => {
    reviews.create.mockRejectedValue(new Error('database unavailable'));
    await expect(service.addBookReview('Example', 'alice', { rating: 4, review: 'Good', genre: 'Fantasy' })).rejects.toThrow('database unavailable');
    expect(queue.publishReviewCreated).not.toHaveBeenCalled();
  });
  it('does not create a comment on a nonexistent review', async () => {
    reviews.findById.mockResolvedValue(null);
    expect(await service.addReviewComment('missing', 'bob', 'Hi')).toBeNull();
    expect(comments.create).not.toHaveBeenCalled();
    expect(queue.publishReviewCommented).not.toHaveBeenCalled();
  });
  it('creates a comment and targets the review author in the event', async () => {
    expect(await service.addReviewComment('r1', 'bob', 'Hi')).toMatchObject({ id: 'r1' });
    expect(comments.create).toHaveBeenCalledWith({ reviewId: 'r1', user: 'bob', message: 'Hi' });
    expect(queue.publishReviewCommented).toHaveBeenCalledWith({ reviewId: 'r1', commentId: 'c1', user: 'bob', message: 'Hi', targetUser: 'alice' });
  });
  it('rejects a reply when the parent comment does not exist', async () => {
    comments.findById.mockResolvedValue(null);
    expect(await service.addReplyToComment('r1', 'missing', 'alice', 'Hi')).toBeNull();
    expect(comments.create).not.toHaveBeenCalled();
    expect(queue.publishReviewCommented).not.toHaveBeenCalled();
  });
  it('preserves reply relationships and targets the parent author', async () => {
    comments.findById.mockResolvedValue({ _id: 'parent', reviewId: 'r1', user: 'bob' });
    const reply = { reviewId: 'r1', parentCommentId: 'parent', user: 'alice', message: 'Hi' };
    expect(await service.addReplyToComment('r1', 'parent', 'alice', 'Hi')).toEqual({ _id: 'c1' });
    expect(comments.create).toHaveBeenCalledWith(reply);
    expect(queue.publishReviewCommented).toHaveBeenCalledWith({ ...reply, commentId: 'c1', targetUser: 'bob' });
  });
  it('creates a review and emits the event', async () => {
    expect(await service.addReview(payload)).toMatchObject(payload);
    expect(reviews.create).toHaveBeenCalledWith(payload);
    expect(queue.publishReviewCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1', book: 'Example' }));
  });
  it('recognizes complete review data', () => {
    expect(service.hasRequiredReviewFields(payload)).toBe(true);
  });
  it.each(['user', 'book', 'rating', 'review', 'genre'])('rejects missing required field %s', field => {
    expect(service.hasRequiredReviewFields({ ...payload, [field]: undefined })).toBe(false);
  });
  it('rejects null and empty required fields', () => {
    expect(service.hasRequiredReviewFields({ ...payload, rating: null as never })).toBe(false);
    expect(service.hasRequiredReviewFields({ ...payload, book: '' })).toBe(false);
  });
  it('returns a health response with a valid timestamp', () => {
    const result = service.health();
    expect(result.status).toBe('ok');
    expect(typeof result.build).toBe('string');
    expect(Number.isNaN(Date.parse(result.time))).toBe(false);
  });
  it('returns recommendations in descending score order', () => {
    const { recommendations } = service.getRecommendations();
    expect(recommendations.length).toBeGreaterThan(0);
    const scores = recommendations.map(entry => entry.score);
    expect(scores).toEqual([...scores].sort((a,b) => b-a));
  });
  it.todo('isolates shelf state per user with persisted data');
  it.todo('rejects a reply whose parent belongs to a different review');
  it.todo('recovers a persisted review event after a broker failure');
});
