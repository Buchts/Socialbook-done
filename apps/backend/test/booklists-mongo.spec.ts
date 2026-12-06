import { randomUUID } from 'crypto';
import { createConnection, Connection, Model, Types } from 'mongoose';
import { Booklist, BooklistSchema } from '../src/booklists/booklist.schema';
import {
  BooklistItem,
  BooklistItemSchema,
} from '../src/booklists/booklist-item.schema';
import { BooklistsService } from '../src/booklists/booklists.service';

const port = process.env.BOOKLISTS_MONGO_TEST_PORT;
const describeMongo = port ? describe : describe.skip;

describeMongo('Booklists against disposable standalone MongoDB', () => {
  let connection: Connection | undefined;
  let lists: Model<Booklist>;
  let items: Model<BooklistItem>;
  let service: BooklistsService;

  beforeAll(async () => {
    if (!port || !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
      throw new Error('Provide the loopback port of a disposable MongoDB instance');
    }
    const testDatabase = `socialbook_booklists_test_${randomUUID().replace(/-/g, '')}`;
    connection = createConnection(`mongodb://127.0.0.1:${port}/${testDatabase}`, {
      serverSelectionTimeoutMS: 3000,
      directConnection: true,
    });
    await connection.asPromise();
    lists = connection.model(Booklist.name, BooklistSchema);
    items = connection.model(BooklistItem.name, BooklistItemSchema);
    await Promise.all([lists.init(), items.init()]);
    service = new BooklistsService(lists, items);
  });

  afterAll(async () => {
    if (!connection) return;
    try {
      if (connection.readyState === 1) await connection.dropDatabase();
    } finally {
      await connection.close();
    }
  });

  it('conceals ambiguous legacy records and isolates actual child reads and writes by subject', async () => {
    const legacyId = new Types.ObjectId();
    await lists.collection.insertOne({
      _id: legacyId, ownerId: 'original-name', name: 'Legacy fixture', visibility: 'public',
    });
    await items.collection.insertOne({
      booklistId: String(legacyId), bookId: 'legacy-book', addedById: 'original-name', notes: 'legacy note',
    });
    const owned = await service.create('alice-subject', { name: 'Private fixture' }, 'original-name');
    const publicList = await service.create(
      'alice-subject',
      { name: 'Public fixture', visibility: 'public' },
      'original-name',
    );
    const unlisted = await service.create(
      'alice-subject',
      { name: 'Unlisted fixture', visibility: 'unlisted' },
    );

    expect((await service.searchPublicLists('fixture')).map(list => list.id)).toEqual([publicList.id]);
    expect((await service.findPublicByOwner('original-name')).map(list => list.id)).toEqual([publicList.id]);
    expect((await service.findByOwner('alice-subject')).map(list => list.id))
      .toEqual(expect.arrayContaining([owned.id, unlisted.id, publicList.id]));
    expect(await service.findByOwner('original-name')).toEqual([]);
    expect(await service.listItems(String(legacyId), 'original-name')).toBeNull();
    expect(await service.deleteList(String(legacyId), 'original-name')).toBe(false);

    for (const list of [owned, publicList, unlisted]) {
      expect(await service.addItem(list.id, 'bob-subject', { bookId: 'denied' })).toBeNull();
      expect(await service.deleteList(list.id, 'bob-subject')).toBe(false);
      expect(await service.addItem(list.id, 'alice-subject', { bookId: 'book', notes: 'owner note' }))
        .toEqual({ bookId: 'book', notes: 'owner note', position: 0 });
    }
    expect(await service.listItems(owned.id, 'bob-subject')).toBeNull();
    expect(await service.listItems(unlisted.id)).toBeNull();
    expect(await service.listItems(publicList.id, 'bob-subject')).toEqual([{ bookId: 'book', position: 0 }]);
    expect(await service.listItems(owned.id, 'alice-subject'))
      .toEqual([{ bookId: 'book', notes: 'owner note', position: 0 }]);
    expect(await items.countDocuments({ addedBySubject: 'alice-subject' })).toBe(3);
    expect(await items.countDocuments({ bookId: 'denied' })).toBe(0);
    expect(await lists.countDocuments({ ownerSubject: 'alice-subject', totalItems: 1 })).toBe(3);
    expect(await lists.countDocuments({ _id: legacyId, ownerId: 'original-name' })).toBe(1);
  });

  it('serializes competing add and delete requests without leaving orphan children', async () => {
    const list = await service.create('concurrent-owner', { name: 'Concurrent test' });
    const [addition, deletion] = await Promise.allSettled([
      service.addItem(list.id, 'concurrent-owner', { bookId: 'concurrent-book' }),
      service.deleteList(list.id, 'concurrent-owner'),
    ]);

    for (const result of [addition, deletion]) {
      if (result.status === 'rejected') expect(result.reason.getStatus()).toBe(409);
    }
    const parent = await lists.findById(list.id).lean().exec();
    const childCount = await items.countDocuments({ booklistId: list.id });
    if (parent) {
      expect(parent.mutationLock).toBeUndefined();
      expect(parent.totalItems).toBe(childCount);
      expect(await service.deleteList(list.id, 'concurrent-owner')).toBe(true);
    }
    expect(await lists.findById(list.id)).toBeNull();
    expect(await items.countDocuments({ booklistId: list.id })).toBe(0);
  });
});
