import 'reflect-metadata';
import { FriendsService } from '../src/friends/friends.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { ProfilesService } from '../src/profiles/profiles.service';
import { CommentsService } from '../src/comments/comments.service';
import { ReviewsService } from '../src/reviews/reviews.service';
import { BooklistsService } from '../src/booklists/booklists.service';

// A fresh query double for every test; no actual database connections.
function query(result: unknown = []) {
  const q = {
    sort: jest.fn(), limit: jest.fn(), lean: jest.fn(),
    exec: jest.fn().mockResolvedValue(result),
  };
  q.sort.mockReturnValue(q);
  q.limit.mockReturnValue(q);
  q.lean.mockReturnValue(q);
  return q;
}
function model() {
  return {
    find: jest.fn(), findOne: jest.fn(), findById: jest.fn(),
    findOneAndUpdate: jest.fn(), findByIdAndUpdate: jest.fn(),
    create: jest.fn(), deleteMany: jest.fn(), deleteOne: jest.fn(),
    updateOne: jest.fn(),
  };
}

describe('FriendsService', () => {
  let m: ReturnType<typeof model>;
  let service: FriendsService;
  beforeEach(() => { m = model(); service = new FriendsService(m as never); });
  it('scopes friend queries to the owner and sorts newest first', async () => {
    const rows = [{ ownerId: 'alice', friendId: 'bob' }];
    const q = query(rows); m.find.mockReturnValue(q);
    expect(await service.listFriends('alice')).toEqual(rows);
    expect(m.find).toHaveBeenCalledWith({ ownerId: 'alice' });
    expect(q.sort).toHaveBeenCalledWith({ createdAt: -1 });
  });
  it('does not query without an owner', async () => {
    expect(await service.listFriends('')).toEqual([]);
    expect(m.find).not.toHaveBeenCalled();
  });
  it('creates a friend relationship', async () => {
    const row = { ownerId: 'alice', friendId: 'bob' };
    m.create.mockResolvedValue({ toObject: () => row });
    expect(await service.addFriend('alice', 'bob')).toEqual(row);
    expect(m.create).toHaveBeenCalledWith(row);
  });
  it.each([['', 'bob'], ['alice', '']])('rejects missing relationship IDs (%s, %s)', async (a, b) => {
    expect(await service.addFriend(a, b)).toBeNull();
    expect(m.create).not.toHaveBeenCalled();
  });
  it('returns follower IDs and omits empty ones', async () => {
    m.find.mockReturnValue(query([{ ownerId: 'bob' }, { ownerId: '' }]));
    expect(await service.listFollowers('alice')).toEqual(['bob']);
    expect(m.find).toHaveBeenCalledWith({ friendId: 'alice' });
  });
  it('does not query followers for an empty ID', async () => {
    expect(await service.listFollowers('')).toEqual([]);
    expect(m.find).not.toHaveBeenCalled();
  });
});

describe('NotificationsService', () => {
  let m: ReturnType<typeof model>;
  let service: NotificationsService;
  beforeEach(() => { m = model(); service = new NotificationsService(m as never); });
  it('creates an unread notification for the intended recipient', async () => {
    const input = { user: 'alice', actor: 'bob', message: 'New comment', reviewId: 'r1', commentId: 'c1', type: 'comment' };
    const row = { ...input, read: false };
    m.create.mockResolvedValue({ toObject: () => row });
    expect(await service.create(input)).toEqual(row);
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining(row));
  });
  it('scopes and limits notification queries', async () => {
    const q = query([{ user: 'alice' }]); m.find.mockReturnValue(q);
    expect(await service.listByUser('alice', 3)).toEqual([{ user: 'alice' }]);
    expect(m.find).toHaveBeenCalledWith({ user: 'alice' });
    expect(q.sort).toHaveBeenCalledWith({ created_at: -1 });
    expect(q.limit).toHaveBeenCalledWith(3);
  });
  it('returns no notifications without a user', async () => {
    expect(await service.listByUser('')).toEqual([]);
    expect(m.find).not.toHaveBeenCalled();
  });
  it('marks read using both notification ID and recipient in the update filter', async () => {
    m.findOneAndUpdate.mockReturnValue(query({ _id: 'n1', user: 'alice', read: true }));
    expect(await service.markRead('n1', 'alice')).toMatchObject({ read: true });
    expect(m.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'n1', user: 'alice' }, { $set: { read: true } }, { new: true },
    );
  });
  it('returns null when the recipient-scoped lookup matches nothing', async () => {
    m.findOneAndUpdate.mockReturnValue(query(null));
    expect(await service.markRead('n1', 'bob')).toBeNull();
    expect(m.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'n1', user: 'bob' }, { $set: { read: true } }, { new: true },
    );
  });
  it.each([['', 'alice'], ['n1', '']])('rejects a missing notification or user ID (%s, %s)', async (id, user) => {
    expect(await service.markRead(id, user)).toBeNull();
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe('ProfilesService', () => {
  let m: ReturnType<typeof model>;
  let service: ProfilesService;
  beforeEach(() => { m = model(); service = new ProfilesService(m as never); });
  it('finds the requested profile', async () => {
    const row = { username: 'alice' }; m.findOne.mockReturnValue(query(row));
    expect(await service.findByUsername('alice')).toEqual(row);
    expect(m.findOne).toHaveBeenCalledWith({ username: 'alice' });
  });
  it('does not look up an empty username', async () => {
    expect(await service.findByUsername('')).toBeNull();
    expect(m.findOne).not.toHaveBeenCalled();
  });
  it('upserts only the specified user image', async () => {
    const imageUrl = 'https://example.com/image.png';
    m.findOneAndUpdate.mockReturnValue(query({ username: 'alice', imageUrl }));
    expect(await service.upsertImage('alice', imageUrl)).toMatchObject({ imageUrl });
    expect(m.findOneAndUpdate).toHaveBeenCalledWith(
      { username: 'alice' }, { $set: { imageUrl } }, { new: true, upsert: true },
    );
  });
  it('does not upsert without an identity', async () => {
    expect(await service.upsertImage('', 'image')).toBeNull();
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe('CommentsService', () => {
  let m: ReturnType<typeof model>;
  let service: CommentsService;
  beforeEach(() => { m = model(); service = new CommentsService(m as never); });
  it('persists reply relationship and returns the stored object', async () => {
    const input = { reviewId: 'r1', user: 'alice', message: 'reply', parentCommentId: 'c1' };
    const row = { ...input, _id: 'c2' };
    m.create.mockResolvedValue({ toObject: () => row });
    expect(await service.create(input)).toEqual(row);
    expect(m.create).toHaveBeenCalledWith(input);
  });
  it('loads a comment by ID', async () => {
    m.findById.mockReturnValue(query({ _id: 'c1' }));
    expect(await service.findById('c1')).toEqual({ _id: 'c1' });
    expect(m.findById).toHaveBeenCalledWith('c1');
  });
  it('does not load an empty comment ID', async () => {
    expect(await service.findById('')).toBeNull();
    expect(m.findById).not.toHaveBeenCalled();
  });
  it('queries only the requested reviews in chronological order', async () => {
    const q = query([{ reviewId: 'r1' }]); m.find.mockReturnValue(q);
    expect(await service.listByReviewIds(['r1', 'r2'])).toEqual([{ reviewId: 'r1' }]);
    expect(m.find).toHaveBeenCalledWith({ reviewId: { $in: ['r1', 'r2'] } });
    expect(q.sort).toHaveBeenCalledWith({ created_at: 1 });
  });
  it('avoids a query for an empty review list', async () => {
    expect(await service.listByReviewIds([])).toEqual([]);
    expect(m.find).not.toHaveBeenCalled();
  });
});

describe('ReviewsService persistence', () => {
  let m: ReturnType<typeof model>;
  let service: ReviewsService;
  beforeEach(() => { m = model(); service = new ReviewsService(m as never); });
  it('loads stored reviews', async () => {
    const q = query([{ book: 'Example' }]); m.find.mockReturnValue(q);
    expect(await service.findAll()).toEqual([{ book: 'Example' }]);
    expect(q.lean).toHaveBeenCalled();
  });
  it('filters by book and sorts newest first', async () => {
    const q = query([{ book: 'Example' }]); m.find.mockReturnValue(q);
    expect(await service.findByBook('Example')).toEqual([{ book: 'Example' }]);
    expect(m.find).toHaveBeenCalledWith({ book: 'Example' });
    expect(q.sort).toHaveBeenCalledWith({ created_at: -1 });
  });
  it('does not query for an empty book', async () => {
    expect(await service.findByBook('')).toEqual([]);
    expect(m.find).not.toHaveBeenCalled();
  });
  it('loads a review by ID', async () => {
    m.findById.mockReturnValue(query({ _id: 'r1' }));
    expect(await service.findById('r1')).toEqual({ _id: 'r1' });
    expect(m.findById).toHaveBeenCalledWith('r1');
  });
  it('does not look up an empty review ID', async () => {
    expect(await service.findById('')).toBeNull();
    expect(m.findById).not.toHaveBeenCalled();
  });
  it('deletes only reviews with the supplied cover URL', async () => {
    const q = query({ deletedCount: 1 }); m.deleteMany.mockReturnValue(q);
    await service.deleteByCoverUrl('https://example.com/cover.png');
    expect(m.deleteMany).toHaveBeenCalledWith({ coverUrl: 'https://example.com/cover.png' });
    expect(q.exec).toHaveBeenCalled();
  });
  it('does not delete by an empty cover URL', async () => {
    await service.deleteByCoverUrl(''); expect(m.deleteMany).not.toHaveBeenCalled();
  });
  it('converts a numeric rating and preserves review fields', async () => {
    const input = { user: 'alice', book: 'Example', rating: '4', review: 'Good', genre: 'Fantasy' };
    const row = { ...input, rating: 4, status: 'review' };
    m.create.mockResolvedValue({ toObject: () => row });
    expect(await service.create(input)).toEqual(row);
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining(row));
  });
  it('propagates a failed database write', async () => {
    m.create.mockRejectedValue(new Error('database unavailable'));
    await expect(service.create({ user: 'alice', book: 'Example', rating: 4 })).rejects.toThrow('database unavailable');
  });
  it('appends a comment to the requested review', async () => {
    const row = { _id: 'r1' }; m.findByIdAndUpdate.mockReturnValue(query(row));
    expect(await service.addComment('r1', { user: 'alice', message: 'Hi' })).toEqual(row);
    expect(m.findByIdAndUpdate).toHaveBeenCalledWith('r1', {
      $push: { comments: { user: 'alice', message: 'Hi', created_at: expect.any(Date) } },
    }, { new: true });
  });
});

describe('BooklistsService', () => {
  let lists: ReturnType<typeof model>;
  let items: ReturnType<typeof model>;
  let friends: { listFollowers: jest.Mock };
  let queue: { publishBooklistUpdated: jest.Mock };
  let service: BooklistsService;
  const publicList = { _id: 'l1', ownerId: 'alice', name: 'Books', visibility: 'public' };
  beforeEach(() => {
    lists = model(); items = model();
    friends = { listFollowers: jest.fn().mockResolvedValue([]) };
    queue = { publishBooklistUpdated: jest.fn().mockResolvedValue(undefined) };
    service = new BooklistsService(lists as never, items as never, friends as never, queue as never);
  });
  it('creates a private list without broadcasting it', async () => {
    const row = { ...publicList, visibility: 'private' };
    lists.create.mockResolvedValue(row);
    expect(await service.create('alice', { name: 'Books', visibility: 'private' })).toEqual(row);
    expect(lists.create).toHaveBeenCalledWith(expect.objectContaining({ ownerId: 'alice', visibility: 'private', totalItems: 0 }));
    expect(friends.listFollowers).not.toHaveBeenCalled();
    expect(queue.publishBooklistUpdated).not.toHaveBeenCalled();
  });
  it('publishes a public creation only to eligible followers', async () => {
    lists.create.mockResolvedValue(publicList);
    friends.listFollowers.mockResolvedValue(['bob', 'alice', '']);
    await service.create('alice', { name: 'Books', visibility: 'public' });
    expect(queue.publishBooklistUpdated).toHaveBeenCalledTimes(1);
    expect(queue.publishBooklistUpdated).toHaveBeenCalledWith({
      ownerId: 'alice', targetUser: 'bob', booklistId: 'l1', booklistName: 'Books', action: 'created', message: 'created a new booklist: Books',
    });
  });
  it('does not publish if there are no followers', async () => {
    lists.create.mockResolvedValue(publicList);
    await service.create('alice', { name: 'Books', visibility: 'public' });
    expect(queue.publishBooklistUpdated).not.toHaveBeenCalled();
  });
  it('queries public lists of the specified owner only', async () => {
    const q = query([publicList]); lists.find.mockReturnValue(q);
    expect(await service.findPublicByOwner('alice')).toEqual([publicList]);
    expect(lists.find).toHaveBeenCalledWith({ ownerId: 'alice', visibility: 'public' });
    expect(q.sort).toHaveBeenCalledWith({ updatedAt: -1 });
  });
  it('does not query public lists for an empty owner', async () => {
    expect(await service.findPublicByOwner('')).toEqual([]);
    expect(lists.find).not.toHaveBeenCalled();
  });
  it('escapes regex search input, filters to public lists and limits results', async () => {
    const q = query([publicList]); lists.find.mockReturnValue(q);
    expect(await service.searchPublicLists(' A.* ', 4)).toEqual([publicList]);
    const filter = lists.find.mock.calls[0][0];
    expect(filter.visibility).toBe('public');
    expect(filter.$or[0].name.test('A.*')).toBe(true);
    expect(filter.$or[0].name.test('Anything')).toBe(false);
    expect(q.limit).toHaveBeenCalledWith(4);
  });
  it('does not query for whitespace-only searches', async () => {
    expect(await service.searchPublicLists('   ')).toEqual([]);
    expect(lists.find).not.toHaveBeenCalled();
  });
  it('does not add items to a nonexistent list', async () => {
    lists.findById.mockResolvedValue(null);
    expect(await service.addItem('l1', 'alice', { bookId: 'b1' })).toBeNull();
    expect(items.create).not.toHaveBeenCalled();
    expect(lists.updateOne).not.toHaveBeenCalled();
  });
  it('adds an item for the owner and updates the item count', async () => {
    lists.findById.mockResolvedValue({ ...publicList, _id: { toString: () => 'l1' } });
    friends.listFollowers.mockResolvedValue(['bob']);
    const row = { booklistId: 'l1', bookId: 'b1', addedById: 'alice', position: 0 };
    items.create.mockResolvedValue(row);
    expect(await service.addItem('l1', 'alice', { bookId: 'b1' })).toEqual(row);
    expect(items.create).toHaveBeenCalledWith(expect.objectContaining(row));
    expect(lists.updateOne).toHaveBeenCalledWith({ _id: 'l1' }, { $inc: { totalItems: 1 } });
    expect(queue.publishBooklistUpdated).toHaveBeenCalledWith(expect.objectContaining({ action: 'item_added', booklistId: 'l1', targetUser: 'bob' }));
  });
  it('does not delete a list belonging to another user', async () => {
    lists.findById.mockResolvedValue(publicList);
    expect(await service.deleteList('l1', 'bob')).toBe(false);
    expect(items.deleteMany).not.toHaveBeenCalled();
    expect(lists.deleteOne).not.toHaveBeenCalled();
  });
  it('does not delete a missing list', async () => {
    lists.findById.mockResolvedValue(null);
    expect(await service.deleteList('l1', 'alice')).toBe(false);
    expect(lists.deleteOne).not.toHaveBeenCalled();
  });
  it('deletes the owner\'s list and its items', async () => {
    lists.findById.mockResolvedValue(publicList);
    expect(await service.deleteList('l1', 'alice')).toBe(true);
    expect(items.deleteMany).toHaveBeenCalledWith({ booklistId: 'l1' });
    expect(lists.deleteOne).toHaveBeenCalledWith({ _id: 'l1' });
  });
  it.todo('reject item additions by a non-owner after the ownership fix');
  it.todo('enforce private-list access after the read authorization fix');
});
