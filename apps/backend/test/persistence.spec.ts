import 'reflect-metadata';
import { FriendsService } from '../src/friends/friends.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { ProfileSchema } from '../src/profiles/profile.schema';
import { ProfilesService } from '../src/profiles/profiles.service';
import { CommentsService } from '../src/comments/comments.service';
import { ReviewsService } from '../src/reviews/reviews.service';
import { BooklistsService } from '../src/booklists/booklists.service';

// A fresh query double for every test; no actual database connections.
function query(result: unknown = []) {
  const q = {
    sort: jest.fn(), limit: jest.fn(), lean: jest.fn(), select: jest.fn(),
    exec: jest.fn().mockResolvedValue(result),
  };
  q.sort.mockReturnValue(q);
  q.limit.mockReturnValue(q);
  q.lean.mockReturnValue(q);
  q.select.mockReturnValue(q);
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
  let m: ReturnType<typeof model> & { init: jest.Mock };
  let service: ProfilesService;
  beforeEach(() => {
    m = { ...model(), init: jest.fn().mockResolvedValue(undefined) };
    service = new ProfilesService(m as never);
  });
  it('finds the subject profile without matching a historical username', async () => {
    const row = { ownerSubject: 'reader-subject' };
    const q = query(row);
    m.findOne.mockReturnValue(q);
    expect(await service.findBySubject('reader-subject')).toEqual(row);
    expect(m.findOne).toHaveBeenCalledWith({ ownerSubject: 'reader-subject' });
    expect(q.select).toHaveBeenCalledWith('ownerSubject publicDisplayName imageUrl -_id');
  });
  it('does not look up an empty subject', async () => {
    expect(await service.findBySubject('')).toBeNull();
    expect(m.findOne).not.toHaveBeenCalled();
  });
  it('loads subject-owned projections in one bounded-query batch', async () => {
    m.find.mockReturnValue(query([]));
    await service.findBySubjects(['reader-subject', 'another-subject']);
    expect(m.find).toHaveBeenCalledWith({ ownerSubject: { $in: ['reader-subject', 'another-subject'] } });
    m.find.mockClear();
    expect(await service.findBySubjects([])).toEqual([]);
    expect(m.find).not.toHaveBeenCalled();
  });
  it('upserts only the specified subject image', async () => {
    const imageUrl = 'https://example.com/image.png';
    m.findOneAndUpdate.mockReturnValue(query({ ownerSubject: 'reader-subject', imageUrl }));
    expect(await service.upsertImage('reader-subject', imageUrl)).toMatchObject({ imageUrl });
    expect(m.findOneAndUpdate).toHaveBeenCalledWith(
      { ownerSubject: 'reader-subject' }, { $set: { imageUrl } }, { new: true, upsert: true, runValidators: true },
    );
  });
  it('does not upsert without an identity', async () => {
    expect(await service.upsertImage('', 'image')).toBeNull();
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it('uses a unique immutable subject index in a collection independent of legacy profiles', () => {
    expect(ProfileSchema.get('collection')).toBe('subject_profiles');
    expect(ProfileSchema.path('ownerSubject').options.immutable).toBe(true);
    expect(ProfileSchema.indexes()).toContainEqual([{ ownerSubject: 1 }, expect.objectContaining({ unique: true })]);
  });
  it('does not upsert until the subject index has initialized', async () => {
    const error = new Error('index unavailable');
    m.init.mockRejectedValueOnce(error);
    await expect(service.upsertImage('reader-subject', 'https://example.com/image.png')).rejects.toBe(error);
    expect(m.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it('retries a concurrent first-write collision only on the same subject without upsert', async () => {
    const imageUrl = 'https://example.com/image.png';
    const conflict = Object.assign(new Error('duplicate key'), { code: 11000, keyPattern: { ownerSubject: 1 } });
    const firstWrite = query();
    firstWrite.exec.mockRejectedValueOnce(conflict);
    m.findOneAndUpdate.mockReturnValueOnce(firstWrite).mockReturnValueOnce(query({ imageUrl }));
    expect(await service.upsertImage('reader-subject', imageUrl)).toEqual({ imageUrl });
    expect(m.findOneAndUpdate).toHaveBeenLastCalledWith(
      { ownerSubject: 'reader-subject' }, { $set: { imageUrl } }, { new: true, runValidators: true },
    );
  });
  it.each([new Error('storage error'), Object.assign(new Error('different index'), {
    code: 11000, keyPattern: { _id: 1 },
  })])('does not retry unrelated persistence errors', async error => {
    const write = query();
    write.exec.mockRejectedValueOnce(error);
    m.findOneAndUpdate.mockReturnValueOnce(write);
    await expect(service.upsertImage('reader-subject', 'https://example.com/image.png')).rejects.toBe(error);
    expect(m.findOneAndUpdate).toHaveBeenCalledTimes(1);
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
  let service: BooklistsService;
  const listId = '507f1f77bcf86cd799439011';
  const alice = 'alice-subject';
  const bob = 'bob-subject';
  const owned = { $eq: alice, $not: { $type: 'array' } };
  const publicList = {
    _id: listId,
    ownerId: 'legacy-alice',
    ownerSubject: alice,
    ownerUsername: 'alice',
    name: 'Books',
    visibility: 'public',
    publicationConfirmed: true,
    totalItems: 1,
    internalField: 'private metadata',
  };
  const legacyList = { _id: listId, ownerId: 'alice', name: 'Books', visibility: 'public' };
  const summary = {
    id: listId,
    name: 'Books',
    description: '',
    ownerUsername: 'alice',
    visibility: 'public',
    totalItems: 1,
  };
  const item = {
    _id: 'item1',
    booklistId: listId,
    bookId: 'book1',
    addedBySubject: alice,
    position: 0,
    notes: 'Owner only',
  };

  beforeEach(() => {
    lists = model();
    items = model();
    lists.findOne.mockReturnValue(query(null));
    lists.findOneAndUpdate.mockReturnValue(query(null));
    service = new BooklistsService(lists as never, items as never);
  });

  it.each([
    [undefined, 'private', false],
    ['private', 'private', false],
    ['public', 'public', true],
    ['unlisted', 'unlisted', false],
  ] as const)('creates a subject-owned list with requested visibility %s', async (visibility, expected, confirmed) => {
    lists.create.mockImplementation(async (values) => ({ _id: listId, ...values }));
    const payload = {
      name: 'Books',
      visibility,
      publicationConfirmed: true,
      ownerSubject: bob,
    };
    expect(await service.create(alice, payload)).toEqual({
      id: listId, name: 'Books', description: '', visibility: expected, totalItems: 0,
    });
    expect(lists.create).toHaveBeenCalledWith({
      ownerSubject: alice,
      ownerUsername: undefined,
      name: 'Books',
      description: undefined,
      coverUrl: undefined,
      visibility: expected,
      publicationConfirmed: confirmed,
      totalItems: 0,
    });
  });

  it('finds only subject-owned lists across visibilities without an old username match', async () => {
    lists.find.mockReturnValue(query([
      publicList,
      { ...publicList, visibility: 'private', publicationConfirmed: false },
      { ...publicList, visibility: 'unlisted', publicationConfirmed: false },
    ]));
    expect(await service.findByOwner(alice)).toEqual([
      summary, { ...summary, visibility: 'private' }, { ...summary, visibility: 'unlisted' },
    ]);
    expect(lists.find).toHaveBeenCalledWith({ ownerSubject: owned, mutationLock: { $exists: false } });
  });

  it('requires deliberate publication and a subject bound record in public owner discovery', async () => {
    const q = query([
      publicList,
      legacyList,
      { ...publicList, visibility: 'unlisted' },
      { ...publicList, ownerSubject: '', publicationConfirmed: true },
      { ...publicList, publicationConfirmed: false },
    ]);
    lists.find.mockReturnValue(q);
    expect(await service.findPublicByOwner('alice')).toEqual([summary]);
    expect(lists.find).toHaveBeenCalledWith({
      ownerUsername: 'alice',
      visibility: 'public',
      publicationConfirmed: true,
      ownerSubject: { $type: 'string', $regex: /\S/ },
      mutationLock: { $exists: false },
    });
    expect(q.sort).toHaveBeenCalledWith({ updatedAt: -1 });
  });

  it('does not query when owner scope is empty', async () => {
    expect(await service.findByOwner(' ')).toEqual([]);
    expect(await service.findPublicByOwner('')).toEqual([]);
    expect(lists.find).not.toHaveBeenCalled();
  });

  it('applies public provenance before searching and limiting escaped input', async () => {
    const q = query([publicList, legacyList]);
    lists.find.mockReturnValue(q);
    expect(await service.searchPublicLists(' A.* ', 4)).toEqual([summary]);
    const filter = lists.find.mock.calls[0][0];
    expect(filter).toEqual(expect.objectContaining({ visibility: 'public', publicationConfirmed: true }));
    expect(filter.$or[0].name.test('A.*')).toBe(true);
    expect(filter.$or[0].name.test('Anything')).toBe(false);
    expect(filter.$or[2].ownerUsername.test('A.*')).toBe(true);
    expect(q.limit).toHaveBeenCalledWith(4);
  });

  it('does not query for whitespace-only searches', async () => {
    expect(await service.searchPublicLists('   ')).toEqual([]);
    expect(lists.find).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 'private'],
    [bob, 'private'],
    [bob, 'unlisted'],
  ] as const)('denies child reads to %s on a %s parent', async (subject, visibility) => {
    lists.findOne.mockReturnValue(query({ ...publicList, visibility }));
    expect(await service.listItems(listId, subject)).toBeNull();
    expect(items.find).not.toHaveBeenCalled();
  });

  it('denies child reads for a missing or unresolved legacy parent', async () => {
    lists.findOne.mockReturnValueOnce(query(null)).mockReturnValueOnce(query(legacyList));
    expect(await service.listItems(listId, alice)).toBeNull();
    expect(await service.listItems(listId, 'alice')).toBeNull();
    expect(items.find).not.toHaveBeenCalled();
  });

  it.each(['public', 'private', 'unlisted'] as const)('returns owner notes for an owned %s list', async (visibility) => {
    lists.findOne.mockReturnValue(query({ ...publicList, visibility }));
    items.find.mockReturnValue(query([item]));
    expect(await service.listItems(listId.toUpperCase(), alice)).toEqual([
      { bookId: 'book1', position: 0, notes: 'Owner only' },
    ]);
    expect(lists.findOne).toHaveBeenNthCalledWith(1, {
      _id: listId.toUpperCase(), mutationLock: { $exists: false },
    });
    expect(items.find).toHaveBeenCalledWith({ booklistId: listId });
  });

  it('excludes notes, ids and actor information in the public item projection', async () => {
    lists.findOne.mockReturnValue(query(publicList));
    items.find.mockReturnValue(query([item]));
    expect(await service.listItems(listId)).toEqual([{ bookId: 'book1', position: 0 }]);
    expect(await service.listItems(listId, bob)).toEqual([{ bookId: 'book1', position: 0 }]);
  });

  it('conceals items when the parent becomes unavailable during the read', async () => {
    lists.findOne.mockReturnValueOnce(query(publicList)).mockReturnValueOnce(query(null));
    items.find.mockReturnValue(query([item]));
    expect(await service.listItems(listId, alice)).toBeNull();
  });

  it('rejects malformed parent ids before any persistence call', async () => {
    expect(await service.listItems('not-an-id', alice)).toBeNull();
    expect(await service.addItem('not-an-id', alice, { bookId: 'book1' })).toBeNull();
    expect(await service.deleteList('not-an-id', alice)).toBe(false);
    expect(lists.findOne).not.toHaveBeenCalled();
    expect(lists.findOneAndUpdate).not.toHaveBeenCalled();
    expect(items.find).not.toHaveBeenCalled();
  });

  it('performs no writes when the ownership-qualified reservation matches nothing', async () => {
    expect(await service.addItem(listId, bob, { bookId: 'book1' })).toBeNull();
    expect(await service.deleteList(listId, bob)).toBe(false);
    expect(lists.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: listId, ownerSubject: { ...owned, $eq: bob }, mutationLock: { $exists: false } },
      { $set: { mutationLock: expect.any(String) } },
      { new: true, timestamps: false },
    );
    expect(items.create).not.toHaveBeenCalled();
    expect(items.deleteMany).not.toHaveBeenCalled();
    expect(lists.updateOne).not.toHaveBeenCalled();
    expect(lists.deleteOne).not.toHaveBeenCalled();
  });

  it('inserts with canonical parent and subject and atomically increments and releases', async () => {
    lists.findOneAndUpdate.mockReturnValue(query(publicList));
    lists.updateOne.mockReturnValue(query({ matchedCount: 1 }));
    items.create.mockResolvedValue(item);
    const payload = { bookId: 'book1', notes: 'Owner only', addedBySubject: bob };
    expect(await service.addItem(listId.toUpperCase(), alice, payload)).toEqual({
      bookId: 'book1', position: 0, notes: 'Owner only',
    });
    const mutationLock = lists.findOneAndUpdate.mock.calls[0][1].$set.mutationLock;
    expect(items.create).toHaveBeenCalledWith({
      booklistId: listId, bookId: 'book1', addedBySubject: alice, position: 0, notes: 'Owner only',
    });
    expect(lists.updateOne).toHaveBeenCalledWith(
      { _id: listId, ownerSubject: owned, mutationLock },
      { $inc: { totalItems: 1 }, $unset: { mutationLock: 1 } },
    );
  });

  it('deletes children and then the locked, owner-qualified parent', async () => {
    lists.findOneAndUpdate.mockReturnValue(query(publicList));
    items.deleteMany.mockReturnValue(query({ acknowledged: true }));
    lists.deleteOne.mockReturnValue(query({ deletedCount: 1 }));
    expect(await service.deleteList(listId, alice)).toBe(true);
    const mutationLock = lists.findOneAndUpdate.mock.calls[0][1].$set.mutationLock;
    expect(items.deleteMany).toHaveBeenCalledWith({ booklistId: listId });
    expect(lists.deleteOne).toHaveBeenCalledWith({ _id: listId, ownerSubject: owned, mutationLock });
    expect(items.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(lists.deleteOne.mock.invocationCallOrder[0]);
  });

  it('leaves the reservation in place if insertion or counter update fails', async () => {
    lists.findOneAndUpdate.mockReturnValue(query(publicList));
    items.create.mockRejectedValueOnce(new Error('Uncertain insertion outcome'));
    await expect(service.addItem(listId, alice, { bookId: 'book1' })).rejects.toThrow('Uncertain insertion outcome');
    expect(lists.updateOne).not.toHaveBeenCalled();

    items.create.mockResolvedValue(item);
    lists.updateOne.mockReturnValue(query({ matchedCount: 0 }));
    await expect(service.addItem(listId, alice, { bookId: 'book1' })).rejects.toThrow('Booklist update could not be completed');
    expect(lists.updateOne).toHaveBeenCalledTimes(1);
    expect(items.deleteMany).not.toHaveBeenCalled();
  });

  it('does not remove the parent after an unacknowledged child deletion', async () => {
    lists.findOneAndUpdate.mockReturnValue(query(publicList));
    items.deleteMany.mockReturnValue(query({ acknowledged: false }));
    await expect(service.deleteList(listId, alice)).rejects.toThrow('Booklist deletion could not be completed');
    expect(lists.deleteOne).not.toHaveBeenCalled();
    expect(lists.updateOne).not.toHaveBeenCalled();
  });

  it('does not report success when the guarded parent deletion matches nothing', async () => {
    lists.findOneAndUpdate.mockReturnValue(query(publicList));
    items.deleteMany.mockReturnValue(query({ acknowledged: true }));
    lists.deleteOne.mockReturnValue(query({ deletedCount: 0 }));
    await expect(service.deleteList(listId, alice)).rejects.toThrow('Booklist deletion could not be completed');
  });

  it('rejects concurrent deletion while a write holds the reservation', async () => {
    lists.findOneAndUpdate.mockReturnValueOnce(query(publicList)).mockReturnValueOnce(query(null));
    lists.findOne.mockReturnValue(query({ ...publicList, mutationLock: 'in-use' }));
    let finishInsertion!: (item: unknown) => void;
    items.create.mockReturnValue(new Promise((resolve) => { finishInsertion = resolve; }));
    lists.updateOne.mockReturnValue(query({ matchedCount: 1 }));

    const insertion = service.addItem(listId, alice, { bookId: 'book1' });
    await expect(service.deleteList(listId, alice)).rejects.toThrow('Booklist mutation already in progress');
    expect(items.deleteMany).not.toHaveBeenCalled();
    expect(lists.deleteOne).not.toHaveBeenCalled();

    finishInsertion(item);
    await expect(insertion).resolves.toEqual({ bookId: 'book1', position: 0, notes: 'Owner only' });
  });
});
