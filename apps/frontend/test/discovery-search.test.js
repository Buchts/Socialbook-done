import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import {
  getSearchBranch,
  publicDisplayName,
  publicProfilePath,
  startDiscoverySearch,
} from '../src/discovery-search.js';

const deferred = () => {
  let resolve;
  const promise = new Promise((complete) => { resolve = complete; });
  return { promise, resolve };
};

const fixture = (options = {}) => {
  const updates = new Map();
  const finished = deferred();
  const cancel = startDiscoverySearch({
    query: 'reader',
    session: 'session-one',
    currentSession: () => 'session-one',
    delay: 0,
    loadBooklists: async () => ({ booklists: [{ id: 'public-list' }] }),
    loadReaders: async () => ({ users: [{ username: 'reader' }] }),
    publish: (branch, result) => {
      updates.set(branch, result);
      if (updates.size === 2) finished.resolve();
    },
    ...options,
  });
  return { updates, finished: finished.promise, cancel };
};

test('a late response cannot overwrite a newer query even if the request ignores abort', async () => {
  const started = deferred();
  const slow = deferred();
  const old = fixture({
    query: 'old',
    loadReaders: (_, signal) => {
      started.resolve(signal);
      return slow.promise;
    },
  });
  const signal = await started.promise;
  old.cancel();
  assert.equal(signal.aborted, true);

  const fresh = fixture({
    query: 'new',
    loadReaders: async (query) => ({ users: [{ username: query }] }),
  });
  await fresh.finished;
  slow.resolve({ users: [{ username: 'old' }] });
  await setImmediate();
  assert.equal(old.updates.has('users'), false);
  assert.deepEqual(fresh.updates.get('users').items, [{ username: 'new' }]);
});

for (const nextSession of ['', 'session-two']) {
  test(`an in-flight reader result is discarded on ${nextSession ? 'account switch' : 'logout'}`, async () => {
    let currentSession = 'session-one';
    const started = deferred();
    const slow = deferred();
    const old = fixture({
      currentSession: () => currentSession,
      loadReaders: () => {
        started.resolve();
        return slow.promise;
      },
    });
    await started.promise;
    currentSession = nextSession;
    slow.resolve({ users: [{ username: 'old-account-result' }] });
    await setImmediate();
    assert.equal(old.updates.has('users'), false);
    old.cancel();
  });
}

test('older query and session scopes are masked while the current request is pending', () => {
  const previous = { key: 'old-scope', users: { loading: false, items: [{ username: 'old' }] } };
  assert.deepEqual(getSearchBranch(previous, 'new-scope', 'users'), { loading: true, items: [] });
  assert.deepEqual(getSearchBranch(previous, 'old-scope', 'users'), previous.users);
});

test('blank inputs schedule no reader or booklist search', () => {
  const search = fixture({
    query: ' \t ',
    loadReaders: () => assert.fail('Blank reader query was sent'),
    loadBooklists: () => assert.fail('Blank booklist query was sent'),
  });
  assert.equal(search.cancel, undefined);
  assert.equal(search.updates.size, 0);
});

test('a successful empty reader search is distinct from failure', async () => {
  const search = fixture({ loadReaders: async () => ({ users: [] }) });
  await search.finished;
  assert.deepEqual(search.updates.get('users'), { loading: false, items: [] });
});

const statuses = [
  [401, 'Sign in again to search for readers.'],
  [403, 'Your account does not have permission to search for readers.'],
  [502, 'Reader search could not get a response from the identity service.'],
  [503, 'Reader search is temporarily unavailable. Try again shortly.'],
];

for (const [status, error] of statuses) {
  test(`reader HTTP ${status} shows bounded feedback and preserves public booklist results`, async () => {
    const search = fixture({
      loadReaders: async () => {
        throw Object.assign(new Error('synthetic upstream diagnostic'), { status });
      },
    });
    await search.finished;
    assert.deepEqual(search.updates.get('users'), { loading: false, items: [], error });
    assert.deepEqual(search.updates.get('booklists').items, [{ id: 'public-list' }]);
  });
}

test('successful reader results publish independently before a booklist failure', async () => {
  const booklists = deferred();
  const booklistsFailed = deferred();
  const readersPublished = deferred();
  const result = fixture({
    loadBooklists: async () => {
      await booklists.promise;
      throw new Error('synthetic upstream diagnostic');
    },
    publish: (branch, update) => {
      if (branch === 'users') readersPublished.resolve(update);
      else booklistsFailed.resolve(update);
    },
  });
  assert.deepEqual(await readersPublished.promise, { loading: false, items: [{ username: 'reader' }] });
  booklists.resolve();
  assert.deepEqual(await booklistsFailed.promise, {
    loading: false,
    items: [],
    error: 'Unable to search public booklists.',
  });
  result.cancel();
});

test('public navigation and headings use the username without private fields or IDs', () => {
  const reader = { username: 'reader/a', id: 'synthetic-provider-id', firstName: 'Private' };
  assert.equal(publicProfilePath(reader.username), '/profile/reader%2Fa');
  assert.equal(publicDisplayName(reader), 'reader/a');
  assert.equal(publicDisplayName({ ...reader, displayName: 'Public display' }), 'Public display');
});
