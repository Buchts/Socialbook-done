import 'reflect-metadata';

import { Global, INestApplication, Module } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import request = require('supertest');

import { applyCommonAppMiddleware } from '../src/apps/app-bootstrap';
import { BooklistsApiModule } from '../src/apps/booklists/booklists.module';
import { Booklist } from '../src/booklists/booklist.schema';
import { BooklistItem } from '../src/booklists/booklist-item.schema';
import { BooklistsController } from '../src/booklists/booklists.controller';
import { DatabaseModule } from '../src/database/database.module';
import { QueueService } from '../src/queue/queue.service';
import { startJwtFixture } from './helpers/http-jwt';

const connectionToken = getConnectionToken();

@Global()
@Module({
  providers: [{ provide: connectionToken, useValue: {} }],
  exports: [connectionToken],
})
class TestDatabaseModule {}

const listIds = {
  public: '505000000000000000000001',
  private: '505000000000000000000002',
  unlisted: '505000000000000000000003',
  legacy: '505000000000000000000004',
  ambiguous: '505000000000000000000005',
  administrator: '505000000000000000000006',
  unknown: '505000000000000000000007',
  created: '505000000000000000000008',
};

const aliceSubject = 'booklists-alice-subject';
const bobSubject = 'booklists-bob-subject';
const adminSubject = 'booklists-admin-subject';

type Row = Record<string, unknown> & { _id: string };
type Filter = Record<string, unknown>;

function matchesField(field: unknown, condition: unknown): boolean {
  if (condition instanceof RegExp) {
    return typeof field === 'string' && condition.test(field);
  }
  if (!condition || typeof condition !== 'object') return field === condition;

  const filter = condition as Filter;
  for (const [operator, value] of Object.entries(filter)) {
    switch (operator) {
      case '$exists':
        if ((field !== undefined) !== value) return false;
        break;
      case '$type':
        if (value === 'array' ? !Array.isArray(field) : typeof field !== value) return false;
        break;
      case '$eq':
        if (field !== value) return false;
        break;
      case '$not':
        if (matchesField(field, value)) return false;
        break;
      case '$regex':
        if (!matchesField(field, value)) return false;
        break;
      default:
        throw new Error(`Unsupported fixture filter operator: ${operator}`);
    }
  }
  return true;
}

function matches(row: Row, filter: Filter): boolean {
  return Object.entries(filter).every(([key, value]) => {
    if (key === '$or') {
      return (value as Filter[]).some(clause => matches(row, clause));
    }
    return matchesField(row[key], value);
  });
}

function query<T>(result: () => T) {
  return {
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: async () => result(),
  };
}

function fixtureList(visibility: 'public' | 'private' | 'unlisted'): Row {
  return {
    _id: listIds[visibility],
    name: `Alice's ${visibility} books`,
    description: 'List description',
    coverUrl: 'https://example.test/cover.png',
    ownerSubject: aliceSubject,
    ownerUsername: 'alice',
    visibility,
    publicationConfirmed: visibility === 'public',
    totalItems: 1,
    internalTag: 'should never be serialized',
  };
}

const listModel = {
  find: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn(),
  findOneAndUpdate: jest.fn(),
  updateOne: jest.fn(),
  deleteOne: jest.fn(),
};

const itemModel = {
  find: jest.fn(),
  create: jest.fn(),
  deleteMany: jest.fn(),
};

describe('Booklists application module authorization', () => {
  const originalEnv = process.env;
  let jwt: Awaited<ReturnType<typeof startJwtFixture>>;
  let app: INestApplication;
  let lists: Row[];
  let items: Row[];
  let publishListUpdate: jest.SpyInstance;
  let authorization: Record<
    'alice' | 'bob' | 'admin' | 'renamed' | 'recycled' | 'noUsername' |
    'noRoles' | 'malformed' | 'wrongAudience',
    string
  >;

  beforeAll(async () => {
    jwt = await startJwtFixture();
    process.env = { ...originalEnv, ...jwt.env };
    const user = { roles: ['user'] };
    authorization = {
      alice: await jwt.authorization(aliceSubject, { preferred_username: 'alice', realm_access: user }),
      bob: await jwt.authorization(bobSubject, { preferred_username: 'bob', realm_access: user }),
      admin: await jwt.authorization(adminSubject, { preferred_username: 'admin', realm_access: { roles: ['admin'] } }),
      renamed: await jwt.authorization(aliceSubject, { preferred_username: 'new-alice', realm_access: user }),
      recycled: await jwt.authorization(bobSubject, { preferred_username: 'alice', realm_access: user }),
      noUsername: await jwt.authorization(aliceSubject, { realm_access: user }),
      noRoles: await jwt.authorization(aliceSubject, { preferred_username: 'alice' }),
      malformed: await jwt.authorization(aliceSubject, { realm_access: { roles: ['user', 42] } }),
      wrongAudience: await jwt.authorization(aliceSubject, { realm_access: user, aud: 'wrong-audience' }),
    };

    const moduleRef = await Test.createTestingModule({ imports: [BooklistsApiModule] })
      .overrideModule(DatabaseModule).useModule(TestDatabaseModule)
      .overrideProvider(getModelToken(Booklist.name)).useValue(listModel)
      .overrideProvider(getModelToken(BooklistItem.name)).useValue(itemModel)
      .compile();

    app = moduleRef.createNestApplication();
    applyCommonAppMiddleware(app, { title: 'Booklists', description: 'Endpoint tests', path: 'docs' }, 'booklists');
    await app.init();
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      process.env = originalEnv;
      await jwt?.close();
    }
  });

  beforeEach(() => {
    lists = [
      fixtureList('public'),
      fixtureList('private'),
      fixtureList('unlisted'),
      {
        _id: listIds.legacy,
        name: 'Historical books',
        ownerId: 'alice',
        visibility: 'public',
      },
      {
        _id: listIds.ambiguous,
        name: 'Verified owner but ambiguous public flag',
        ownerSubject: aliceSubject,
        ownerUsername: 'alice',
        visibility: 'public',
      },
      {
        _id: listIds.administrator,
        name: 'Admin’s own list',
        ownerSubject: adminSubject,
        visibility: 'private',
      },
    ];
    items = lists.map((list, i) => ({
      _id: `fixture-item-${i}`,
      booklistId: list._id,
      bookId: 'catalog-1',
      position: 0,
      notes: 'Owner-only note',
      addedBySubject: aliceSubject,
      internalTag: 'should never be serialized',
    }));

    listModel.find.mockImplementation((filter: Filter) => query(
      () => lists.filter(row => matches(row, filter)).map(row => ({ ...row })),
    ));
    listModel.findOne.mockImplementation((filter: Filter) => query(() => {
      const row = lists.find(entry => matches(entry, filter));
      return row ? { ...row } : null;
    }));
    listModel.create.mockImplementation(async (fields: Filter) => {
      const row = { ...fields, _id: listIds.created };
      lists.push(row);
      return row;
    });
    listModel.findOneAndUpdate.mockImplementation((filter: Filter, change: { $set: Filter }) => query(() => {
      const row = lists.find(entry => matches(entry, filter));
      return row ? { ...Object.assign(row, change.$set) } : null;
    }));
    listModel.updateOne.mockImplementation((filter: Filter, change: {
      $unset?: Filter;
      $inc?: Record<string, number>;
    }) => query(() => {
      const row = lists.find(entry => matches(entry, filter));
      if (!row) return { matchedCount: 0, modifiedCount: 0 };
      for (const [field, value] of Object.entries(change.$inc ?? {})) {
        row[field] = Number(row[field] ?? 0) + value;
      }
      for (const field of Object.keys(change.$unset ?? {})) delete row[field];
      return { matchedCount: 1, modifiedCount: 1 };
    }));
    listModel.deleteOne.mockImplementation((filter: Filter) => query(() => {
      const remaining = lists.filter(row => !matches(row, filter));
      const deletedCount = lists.length - remaining.length;
      lists = remaining;
      return { acknowledged: true, deletedCount };
    }));

    itemModel.find.mockImplementation((filter: Filter) => query(
      () => items.filter(row => matches(row, filter)).map(row => ({ ...row })),
    ));
    itemModel.create.mockImplementation(async (fields: Filter) => {
      const row = { ...fields, _id: 'created-item' };
      items.push(row);
      return row;
    });
    itemModel.deleteMany.mockImplementation((filter: Filter) => query(() => {
      const remaining = items.filter(row => !matches(row, filter));
      const deletedCount = items.length - remaining.length;
      items = remaining;
      return { acknowledged: true, deletedCount };
    }));
    publishListUpdate = jest.spyOn(QueueService.prototype, 'publishBooklistUpdated');
  });

  const api = () => request(app.getHttpServer());
  const itemPath = (id: string) => `/api/booklists/${id}/items`;

  it('initializes the real API module with one Booklists controller registration', () => {
    const modules = app.get(ModulesContainer);
    const registrations = [...modules.values()].filter(module => module.controllers.has(BooklistsController));
    expect(registrations).toHaveLength(1);
  });

  it.each(['/api/health', '/api/booklists/health'])('serves %s as a health route', async path => {
    const response = await api().get(path).expect(200);
    expect(response.body.status).toBe('ok');
    expect(listModel.find).not.toHaveBeenCalled();
    expect(listModel.findOne).not.toHaveBeenCalled();
  });

  describe.each([
    '/api/booklists?search=books',
    '/api/booklists/alice',
    '/api/internal/booklists/public/alice',
  ])('public discovery at %s', path => {
    it.each(['anonymous', 'alice', 'bob', 'admin'] as const)('returns only the explicit public projection for %s', async viewer => {
      const call = api().get(path);
      if (viewer !== 'anonymous') call.set('Authorization', authorization[viewer]);

      await call.expect(200).expect({
        booklists: [{
          id: listIds.public,
          name: "Alice's public books",
          description: 'List description',
          coverUrl: 'https://example.test/cover.png',
          ownerUsername: 'alice',
          totalItems: 1,
          visibility: 'public',
        }],
      });
    });
  });

  describe('owner collection', () => {
    it.each([
      ['anonymous', 401],
      ['wrongAudience', 401],
      ['noRoles', 403],
      ['malformed', 403],
    ] as const)('rejects %s without querying lists', async (viewer, status) => {
      const call = api().get('/api/me/booklists');
      if (viewer !== 'anonymous') call.set('Authorization', authorization[viewer]);

      await call.expect(status);
      expect(listModel.find).not.toHaveBeenCalled();
    });

    it.each([
      ['alice', [listIds.public, listIds.private, listIds.unlisted, listIds.ambiguous]],
      ['renamed', [listIds.public, listIds.private, listIds.unlisted, listIds.ambiguous]],
      ['noUsername', [listIds.public, listIds.private, listIds.unlisted, listIds.ambiguous]],
      ['bob', []],
      ['recycled', []],
      ['admin', [listIds.administrator]],
    ] as const)('returns only the subject-owned lists for %s', async (viewer, ids) => {
      const { body } = await api().get('/api/me/booklists')
        .set('Authorization', authorization[viewer])
        .expect(200)
        .expect('Cache-Control', 'private, no-store');

      const summaries = body.booklists as Array<Record<string, unknown>>;
      expect(summaries.map(summary => summary.id).sort()).toEqual([...ids].sort());
      for (const summary of summaries) {
        expect(summary).not.toHaveProperty('ownerSubject');
        expect(summary).not.toHaveProperty('publicationConfirmed');
        expect(summary).not.toHaveProperty('internalTag');
      }
    });

    it('rejects caller-supplied owner selectors', async () => {
      await api().get(`/api/me/booklists?ownerSubject=${aliceSubject}`)
        .set('Authorization', authorization.bob).expect(400);
      expect(listModel.find).not.toHaveBeenCalled();
    });
  });

  describe('parent-authorized item reads', () => {
    it.each(['anonymous', 'bob', 'admin', 'noRoles', 'malformed'] as const)('returns only public fields for %s', async viewer => {
      const call = api().get(itemPath(listIds.public));
      if (viewer !== 'anonymous') call.set('Authorization', authorization[viewer]);

      await call.expect(200).expect({ items: [{ bookId: 'catalog-1', position: 0 }] });
    });

    it.each(['private', 'unlisted', 'ambiguous'] as const)('returns owner notes for an eligible %s list', async parent => {
      await api().get(itemPath(listIds[parent])).set('Authorization', authorization.noUsername)
        .expect(200)
        .expect('Cache-Control', 'private, no-store')
        .expect({ items: [{ bookId: 'catalog-1', position: 0, notes: 'Owner-only note' }] });
    });

    it('prevents a public read from reusing a preceding owner representation', async () => {
      const path = itemPath(listIds.public);
      await api().get(path).set('Authorization', authorization.alice)
        .expect('Cache-Control', 'private, no-store')
        .expect(200)
        .expect({ items: [{ bookId: 'catalog-1', position: 0, notes: 'Owner-only note' }] });
      await api().get(path).expect(200).expect({ items: [{ bookId: 'catalog-1', position: 0 }] });
    });

    it.each(['anonymous', 'bob', 'admin', 'noRoles', 'malformed', 'recycled'] as const)(
      'conceals inaccessible and absent parents from %s before reading children',
      async viewer => {
        const responses = [];
        for (const id of [listIds.private, listIds.unlisted, listIds.legacy, listIds.ambiguous, listIds.unknown]) {
          const call = api().get(itemPath(id));
          if (viewer !== 'anonymous') call.set('Authorization', authorization[viewer]);
          responses.push((await call.expect(404)).body);
        }

        for (const body of responses) expect(body).toEqual(responses[0]);
        expect(itemModel.find).not.toHaveBeenCalled();
      },
    );

    it('denies access to a legacy list even to the matching username', async () => {
      await api().get(itemPath(listIds.legacy)).set('Authorization', authorization.alice).expect(404);
      expect(itemModel.find).not.toHaveBeenCalled();
    });

    it.each(['', 'Bearer ', 'Basic synthetic', 'Bearer invalid.jwt'])(
      'rejects malformed or empty supplied Authorization header %j',
      async value => {
        await api().get(itemPath(listIds.public)).set('Authorization', value).expect(401);
        expect(listModel.findOne).not.toHaveBeenCalled();
        expect(itemModel.find).not.toHaveBeenCalled();
      },
    );

    it('rejects a signed token with the wrong audience even for a public list', async () => {
      await api().get(itemPath(listIds.public)).set('Authorization', authorization.wrongAudience).expect(401);
      expect(listModel.findOne).not.toHaveBeenCalled();
      expect(itemModel.find).not.toHaveBeenCalled();
    });
  });

  describe('booklist creation', () => {
    it.each([undefined, 'private', 'public', 'unlisted'])(
      'stores verified owner and intentional publication with visibility %j',
      async visibility => {
        const { body } = await api().post('/api/booklists').set('Authorization', authorization.alice)
          .send({ name: 'New list', ...(visibility === undefined ? {} : { visibility }) }).expect(201);

        const fields = listModel.create.mock.calls[0][0];
        expect(fields).toMatchObject({
          ownerSubject: aliceSubject,
          ownerUsername: 'alice',
          visibility: visibility ?? 'private',
        });
        expect(fields.publicationConfirmed === true).toBe(visibility === 'public');
        expect(body).toHaveProperty('id', listIds.created);
        expect(body).not.toHaveProperty('ownerSubject');
        expect(body).not.toHaveProperty('publicationConfirmed');
        expect(publishListUpdate).not.toHaveBeenCalled();
      },
    );

    it('can create a private list with a valid subject and no display username', async () => {
      await api().post('/api/booklists').set('Authorization', authorization.noUsername)
        .send({ name: 'New list' }).expect(201);
      expect(listModel.create).toHaveBeenCalledWith(expect.objectContaining({ ownerSubject: aliceSubject }));
    });

    it.each([
      { visibility: 'friends' }, { visibility: null }, { ownerId: 'bob' },
      { ownerSubject: bobSubject }, { ownerUsername: 'bob' }, { publicationConfirmed: true },
    ])('rejects invalid or reserved fields %j', async fields => {
      await api().post('/api/booklists').set('Authorization', authorization.alice)
        .send({ name: 'Invalid list', ...fields }).expect(400);
      expect(listModel.create).not.toHaveBeenCalled();
      expect(publishListUpdate).not.toHaveBeenCalled();
    });
  });

  function expectNoProtectedWrites() {
    expect(itemModel.create).not.toHaveBeenCalled();
    expect(listModel.updateOne).not.toHaveBeenCalled();
    expect(itemModel.deleteMany).not.toHaveBeenCalled();
    expect(listModel.deleteOne).not.toHaveBeenCalled();
    expect(publishListUpdate).not.toHaveBeenCalled();
    expect(lists.every(list => list.mutationLock === undefined)).toBe(true);
  }

  describe('owner-only mutations', () => {
    it.each([
      ['anonymous', 401],
      ['wrongAudience', 401],
      ['noRoles', 403],
      ['malformed', 403],
    ] as const)('rejects %s before requesting a lock', async (viewer, status) => {
      const add = api().post(itemPath(listIds.private)).send({ bookId: 'new-book' });
      const remove = api().delete(`/api/booklists/${listIds.private}`);
      if (viewer !== 'anonymous') {
        add.set('Authorization', authorization[viewer]);
        remove.set('Authorization', authorization[viewer]);
      }

      await add.expect(status);
      await remove.expect(status);
      expect(listModel.findOneAndUpdate).not.toHaveBeenCalled();
      expectNoProtectedWrites();
    });

    it.each(['bob', 'admin', 'recycled'] as const)('denies %s across all visibilities and missing list', async viewer => {
      for (const id of [listIds.public, listIds.private, listIds.unlisted, listIds.unknown]) {
        await api().post(itemPath(id)).set('Authorization', authorization[viewer])
          .send({ bookId: 'new-book' }).expect(404);
        await api().delete(`/api/booklists/${id}`).set('Authorization', authorization[viewer]).expect(404);
      }
      expectNoProtectedWrites();
    });

    it('denies a matching display username on an unresolved legacy record', async () => {
      await api().post(itemPath(listIds.legacy)).set('Authorization', authorization.alice)
        .send({ bookId: 'new-book' }).expect(404);
      await api().delete(`/api/booklists/${listIds.legacy}`).set('Authorization', authorization.alice).expect(404);
      expectNoProtectedWrites();
    });

    it.each([
      { ownerId: 'bob' }, { addedBySubject: bobSubject }, { addedById: 'bob' },
      { booklistId: listIds.administrator }, { bookId: '   ' },
    ])('rejects invalid or reserved item fields %j', async fields => {
      await api().post(itemPath(listIds.private)).set('Authorization', authorization.alice)
        .send({ bookId: 'new-book', ...fields }).expect(400);
      expect(listModel.findOneAndUpdate).not.toHaveBeenCalled();
      expectNoProtectedWrites();
    });

    it.each(['public', 'private', 'unlisted'] as const)('allows the renamed owner to add an item to a %s list', async visibility => {
      const id = listIds[visibility];
      await api().post(itemPath(id)).set('Authorization', authorization.renamed)
        .send({ bookId: 'new-book', position: 1, notes: 'Owner note' })
        .expect(201)
        .expect({ bookId: 'new-book', position: 1, notes: 'Owner note' });

      expect(itemModel.create).toHaveBeenCalledWith(expect.objectContaining({
        booklistId: id,
        bookId: 'new-book',
        addedBySubject: aliceSubject,
      }));
      expect(lists.find(row => row._id === id)?.totalItems).toBe(2);
      expect(publishListUpdate).not.toHaveBeenCalled();
    });

    it('allows the owner to delete an owned parent and its items with an empty 204', async () => {
      const id = listIds.private;
      await api().delete(`/api/booklists/${id}`).set('Authorization', authorization.renamed)
        .expect(204).expect('');

      expect(lists.some(row => row._id === id)).toBe(false);
      expect(items.some(row => row.booklistId === id)).toBe(false);
      expect(items.some(row => row.booklistId === listIds.public)).toBe(true);
      expect(publishListUpdate).not.toHaveBeenCalled();
    });
  });
});
