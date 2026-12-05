import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { UsersController } from '../src/apps/users/users.controller';
import { ReviewsController } from '../src/apps/reviews/reviews.controller';
import { SocialController } from '../src/apps/social/social.controller';
import { BooklistsController } from '../src/booklists/booklists.controller';
import { NotificationsController } from '../src/apps/notifications/notifications.controller';

// Direct controller unit tests. HTTP routing, pipes and guards are exercised
// independently by endpoints.spec.ts. No real network or database is used here.
const alice = { user: { preferred_username: 'alice' } };
const usernameOnly = { user: { username: 'alice' } };
const noIdentity = { user: {} };

async function expectStatus(promise: Promise<unknown>, status: number, error: string) {
  await expect(promise).rejects.toBeInstanceOf(HttpException);
  await promise.catch((err: HttpException) => {
    expect(err.getStatus()).toBe(status);
    expect(err.getResponse()).toEqual({ error });
  });
}

describe('UsersController business branches', () => {
  const signup = {
    username: 'alice', password: 'synthetic-password', firstName: 'Alice',
    lastName: 'Example', age: 24, email: 'alice@example.com',
  };
  const login = { username: 'alice', password: 'synthetic-password' };
  const admin = {
    createUser: jest.fn(), findUserByUsername: jest.fn(), searchUsers: jest.fn(),
    setUserEnabled: jest.fn(), deleteUserByUsername: jest.fn(),
  };
  const auth = { loginWithPassword: jest.fn() };
  const profiles = { upsertImage: jest.fn(), findByUsername: jest.fn() };
  const controller = new UsersController(admin as never, auth as never, profiles as never);

  it.each(Object.keys(signup) as (keyof typeof signup)[])(
    'rejects signup without %s before calling Keycloak', async field => {
      await expectStatus(controller.signup({ ...signup, [field]: '' } as typeof signup), 400, 'Missing required fields');
      expect(admin.createUser).not.toHaveBeenCalled();
    },
  );
  it('creates a user with valid signup data', async () => {
    admin.createUser.mockResolvedValueOnce(undefined);
    await expect(controller.signup(signup)).resolves.toEqual({ ok: true });
    expect(admin.createUser).toHaveBeenCalledWith(signup);
  });
  it('preserves a signup conflict reported by Keycloak', async () => {
    admin.createUser.mockRejectedValueOnce(Object.assign(new Error('Already exists'), { status: 409 }));
    await expectStatus(controller.signup(signup), 409, 'Already exists');
  });
  it('maps an unexpected signup dependency failure to 502', async () => {
    admin.createUser.mockRejectedValueOnce({});
    await expectStatus(controller.signup(signup), 502, 'Failed to create user');
  });
  it.each([{ username: '', password: 'x' }, { username: 'alice', password: '' }])(
    'rejects incomplete login data', async body => {
      await expectStatus(controller.login(body), 400, 'Missing required fields');
      expect(auth.loginWithPassword).not.toHaveBeenCalled();
    },
  );
  it('returns the login response from the authentication service', async () => {
    const token = { access_token: 'synthetic-token' };
    auth.loginWithPassword.mockResolvedValueOnce(token);
    await expect(controller.login(login)).resolves.toEqual(token);
    expect(auth.loginWithPassword).toHaveBeenCalledWith(login.username, login.password);
  });
  it('preserves a rejected login status', async () => {
    auth.loginWithPassword.mockRejectedValueOnce(Object.assign(new Error('Invalid credentials'), { status: 401 }));
    await expectStatus(controller.login(login), 401, 'Invalid credentials');
  });
  it('maps an unexpected login dependency failure to 502', async () => {
    auth.loginWithPassword.mockRejectedValueOnce({});
    await expectStatus(controller.login(login), 502, 'Login failed');
  });
  it('returns 404 for a missing profile', async () => {
    admin.findUserByUsername.mockResolvedValueOnce(null);
    await expectStatus(controller.profile('missing'), 404, 'User not found');
    expect(profiles.findByUsername).not.toHaveBeenCalled();
  });
  it('maps an unexpected profile dependency failure to 502', async () => {
    admin.findUserByUsername.mockRejectedValueOnce({});
    await expectStatus(controller.profile('alice'), 502, 'Failed to load profile');
  });
  it('rejects profile image changes without an identity', async () => {
    await expectStatus(controller.updateProfileImage({ imageUrl: 'https://example.com/avatar.png' }, noIdentity), 403, 'Missing owner');
    expect(profiles.upsertImage).not.toHaveBeenCalled();
  });
  it('rejects an empty image URL', async () => {
    await expectStatus(controller.updateProfileImage({ imageUrl: '' }, alice), 400, 'Missing image url');
    expect(profiles.upsertImage).not.toHaveBeenCalled();
  });
  it('passes the caller identity to the profile update', async () => {
    const imageUrl = 'https://example.com/avatar.png';
    const profile = { username: 'alice', imageUrl };
    profiles.upsertImage.mockResolvedValueOnce(profile);
    await expect(controller.updateProfileImage({ imageUrl }, usernameOnly)).resolves.toEqual({ ok: true, profile });
    expect(profiles.upsertImage).toHaveBeenCalledWith('alice', imageUrl);
  });
  it('returns no results for empty user searches', async () => {
    await expect(controller.searchUsers()).resolves.toEqual({ users: [] });
    expect(admin.searchUsers).not.toHaveBeenCalled();
  });
  it('passes a false enabled flag without changing it', async () => {
    admin.setUserEnabled.mockResolvedValueOnce(true);
    await expect(controller.setUserEnabled('bob', { enabled: false })).resolves.toEqual({ ok: true });
    expect(admin.setUserEnabled).toHaveBeenCalledWith('bob', false);
  });
  it('returns 404 when an admin status update finds no user', async () => {
    admin.setUserEnabled.mockResolvedValueOnce(false);
    await expectStatus(controller.setUserEnabled('bob', { enabled: true }), 404, 'User not found');
  });
  it('returns 404 when an admin deletion finds no user', async () => {
    admin.deleteUserByUsername.mockResolvedValueOnce(false);
    await expectStatus(controller.deleteUser('bob'), 404, 'User not found');
  });
  it('reports successful admin deletion', async () => {
    admin.deleteUserByUsername.mockResolvedValueOnce(true);
    await expect(controller.deleteUser('bob')).resolves.toEqual({ ok: true });
    expect(admin.deleteUserByUsername).toHaveBeenCalledWith('bob');
  });
});

describe('ReviewsController business branches', () => {
  const app = {
    addBookReview: jest.fn(), addReviewComment: jest.fn(), addReplyToComment: jest.fn(),
    getBookDetails: jest.fn(), hasRequiredReviewFields: jest.fn(), addReview: jest.fn(),
  };
  const queue = { enqueueImport: jest.fn() };
  const controller = new ReviewsController(app as never, queue as never);
  const review = { rating: 4, review: 'Good book', genre: 'Fantasy' };
  const reply = { reviewId: 'r1', message: 'A reply' };

  it('rejects book reviews without identity', async () => {
    await expectStatus(controller.addBookReview('Book', review, noIdentity), 403, 'Missing owner');
    expect(app.addBookReview).not.toHaveBeenCalled();
  });
  it.each([{ ...review, review: '' }, { ...review, genre: '' }])(
    'rejects incomplete book review data', async body => {
      await expectStatus(controller.addBookReview('Book', body, alice), 400, 'Missing required fields');
      expect(app.addBookReview).not.toHaveBeenCalled();
    },
  );
  it.each([0, 6, NaN, Infinity, undefined])('rejects invalid rating %p', async rating => {
    await expectStatus(controller.addBookReview('Book', { ...review, rating }, alice), 400, 'Invalid rating');
    expect(app.addBookReview).not.toHaveBeenCalled();
  });
  it('passes the identity and decoded book title when adding a review', async () => {
    const saved = { id: 'r1', user: 'alice' };
    app.addBookReview.mockResolvedValueOnce(saved);
    await expect(controller.addBookReview('Test%20Book', review, usernameOnly)).resolves.toEqual(saved);
    expect(app.addBookReview).toHaveBeenCalledWith('Test Book', 'alice', expect.objectContaining(review));
  });
  it('rejects a comment without identity', async () => {
    await expectStatus(controller.addReviewComment('r1', { message: 'Hi' }, noIdentity), 403, 'Missing owner');
    expect(app.addReviewComment).not.toHaveBeenCalled();
  });
  it('rejects an empty comment', async () => {
    await expectStatus(controller.addReviewComment('r1', { message: '' }, alice), 400, 'Missing comment');
    expect(app.addReviewComment).not.toHaveBeenCalled();
  });
  it('returns a successfully updated review after a comment', async () => {
    const updated = { id: 'r1' };
    app.addReviewComment.mockResolvedValueOnce(updated);
    await expect(controller.addReviewComment('r1', { message: 'Hi' }, usernameOnly)).resolves.toEqual(updated);
    expect(app.addReviewComment).toHaveBeenCalledWith('r1', 'alice', 'Hi');
  });
  it('rejects a reply without identity', async () => {
    await expectStatus(controller.addCommentReply('c1', reply, noIdentity), 403, 'Missing owner');
    expect(app.addReplyToComment).not.toHaveBeenCalled();
  });
  it.each([{ ...reply, message: '' }, { ...reply, reviewId: '' }])(
    'rejects an incomplete reply', async body => {
      await expectStatus(controller.addCommentReply('c1', body, alice), 400, 'Missing reply');
      expect(app.addReplyToComment).not.toHaveBeenCalled();
    },
  );
  it('returns 404 when the parent comment does not exist', async () => {
    app.addReplyToComment.mockResolvedValueOnce(null);
    await expectStatus(controller.addCommentReply('c1', reply, alice), 404, 'Comment not found');
  });
  it('passes the caller identity and parent comment ID to reply creation', async () => {
    const created = { id: 'c2' };
    app.addReplyToComment.mockResolvedValueOnce(created);
    await expect(controller.addCommentReply('c1', reply, usernameOnly)).resolves.toEqual(created);
    expect(app.addReplyToComment).toHaveBeenCalledWith('r1', 'c1', 'alice', 'A reply');
  });
  it('rejects empty import queries', async () => {
    await expectStatus(controller.requestImport({ query: '' }), 400, 'Missing import query');
    expect(queue.enqueueImport).not.toHaveBeenCalled();
  });
  it('passes a valid import request to the queue', async () => {
    queue.enqueueImport.mockResolvedValueOnce(undefined);
    await expect(controller.requestImport({ query: 'Book', source: 'catalog' })).resolves.toEqual({ ok: true });
    expect(queue.enqueueImport).toHaveBeenCalledWith({ query: 'Book', source: 'catalog' });
  });
  it('requests book details using the decoded title', async () => {
    app.getBookDetails.mockResolvedValueOnce({ book: 'Test Book', reviews: [] });
    await expect(controller.getBook('Test%20Book')).resolves.toEqual({ book: 'Test Book', reviews: [] });
    expect(app.getBookDetails).toHaveBeenCalledWith('Test Book');
  });
  it('rejects incomplete data for the legacy create-review route', async () => {
    app.hasRequiredReviewFields.mockReturnValueOnce(false);
    await expectStatus(controller.createReview({ user: '', book: 'Book', ...review }), 400, 'Missing required fields');
    expect(app.addReview).not.toHaveBeenCalled();
  });
});

describe('SocialController business branches', () => {
  const friends = { listFriends: jest.fn(), addFriend: jest.fn() };
  const client = { listPublicByOwner: jest.fn() };
  const controller = new SocialController(friends as never, client as never);
  it('rejects friend listing without identity', async () => {
    await expectStatus(controller.listFriends(noIdentity), 403, 'Missing owner');
    expect(friends.listFriends).not.toHaveBeenCalled();
  });
  it('rejects friend creation without identity', async () => {
    await expectStatus(controller.addFriend({ friendId: 'bob' }, noIdentity), 403, 'Missing owner');
    expect(friends.addFriend).not.toHaveBeenCalled();
  });
  it('rejects an empty friend ID', async () => {
    await expectStatus(controller.addFriend({ friendId: '' }, alice), 400, 'Missing friend');
    expect(friends.addFriend).not.toHaveBeenCalled();
  });
  it('passes the authenticated identity to friend creation', async () => {
    const friend = { ownerId: 'alice', friendId: 'bob' };
    friends.addFriend.mockResolvedValueOnce(friend);
    await expect(controller.addFriend({ friendId: 'bob' }, usernameOnly)).resolves.toEqual({ ok: true, friend });
    expect(friends.addFriend).toHaveBeenCalledWith('alice', 'bob');
  });
  it('requests only public booklists for a friend', async () => {
    client.listPublicByOwner.mockResolvedValueOnce([]);
    await expect(controller.getFriendBooklists('bob')).resolves.toEqual({ booklists: [] });
    expect(client.listPublicByOwner).toHaveBeenCalledWith('bob');
  });
});

describe('BooklistsController business branches', () => {
  const service = { create: jest.fn(), addItem: jest.fn(), deleteList: jest.fn(), searchPublicLists: jest.fn() };
  const controller = new BooklistsController(service as never);
  it('rejects creation without identity', async () => {
    await expectStatus(controller.createBooklist({ name: 'Books' }, noIdentity), 403, 'Missing owner');
    expect(service.create).not.toHaveBeenCalled();
  });
  it('rejects item addition without identity', async () => {
    await expectStatus(controller.addBooklistItem('l1', { bookId: 'b1' }, noIdentity), 403, 'Missing owner');
    expect(service.addItem).not.toHaveBeenCalled();
  });
  it('returns 404 when item addition finds no list', async () => {
    service.addItem.mockResolvedValueOnce(null);
    await expectStatus(controller.addBooklistItem('l1', { bookId: 'b1' }, usernameOnly), 404, 'Booklist not found');
    expect(service.addItem).toHaveBeenCalledWith('l1', 'alice', { bookId: 'b1' });
  });
  it('rejects deletion without identity', async () => {
    await expectStatus(controller.deleteBooklist('l1', noIdentity), 403, 'Missing owner');
    expect(service.deleteList).not.toHaveBeenCalled();
  });
  it('returns 404 for a deletion refused by the service', async () => {
    service.deleteList.mockResolvedValueOnce(false);
    await expectStatus(controller.deleteBooklist('l1', usernameOnly), 404, 'Booklist not found');
    expect(service.deleteList).toHaveBeenCalledWith('l1', 'alice');
  });
  it('returns success for an owner-scoped deletion', async () => {
    service.deleteList.mockResolvedValueOnce(true);
    await expect(controller.deleteBooklist('l1', alice)).resolves.toEqual({ ok: true });
    expect(service.deleteList).toHaveBeenCalledWith('l1', 'alice');
  });
  it('returns no results for a missing search query', async () => {
    await expect(controller.searchBooklists()).resolves.toEqual({ booklists: [] });
    expect(service.searchPublicLists).not.toHaveBeenCalled();
  });
});

describe('NotificationsController business branches', () => {
  const service = { markRead: jest.fn() };
  const controller = new NotificationsController(service as never);
  it('rejects marking notifications without identity', async () => {
    await expectStatus(controller.markNotificationRead('n1', noIdentity), 403, 'Missing owner');
    expect(service.markRead).not.toHaveBeenCalled();
  });
  it('returns the updated notification for the authenticated recipient', async () => {
    const updated = { id: 'n1', user: 'alice', read: true };
    service.markRead.mockResolvedValueOnce(updated);
    await expect(controller.markNotificationRead('n1', usernameOnly)).resolves.toEqual(updated);
    expect(service.markRead).toHaveBeenCalledWith('n1', 'alice');
  });
});
