import { useEffect, useRef, useState } from 'react';
import { getKeycloak } from './keycloak';
import { hasKeycloakConfig } from './keycloak-config';
import {
  getSearchBranch,
  publicDisplayName,
  publicProfilePath,
  startDiscoverySearch,
} from './discovery-search';

const API_BASE = import.meta.env.VITE_API_BASE || '/api';
const apiUrl = (path) => {
  const base = API_BASE.endsWith('/') ? API_BASE.slice(0, -1) : API_BASE;
  return `${base}${path}`;
};

const DASHBOARD_PATH = '/dashboard';
const BOOKLISTS_PATH = '/booklists';
const EMPTY_BOOKLIST_FORM = { name: '', description: '', visibility: 'private' };
const keyFor = (item) =>
  item.id || item._id || `${item.user ?? 'anon'}-${item.book ?? 'untitled'}-${item.created_at ?? ''}`;
const MIN_COVER_BYTES = 2048;
const COVER_TIMEOUT_MS = 5000;

// Initialize the singleton only once, including under React StrictMode.
let authInitialization;
const initializeAuth = () => {
  if (!authInitialization) {
    authInitialization = getKeycloak().init({
      onLoad: 'check-sso',
      flow: 'standard',
      pkceMethod: 'S256',
      checkLoginIframe: false,
    });
  }
  return authInitialization;
};

const refreshAccessToken = async () => {
  const keycloak = getKeycloak();
  if (!keycloak.authenticated || !keycloak.token) {
    throw Object.assign(new Error('Sign in to continue.'), { status: 401 });
  }
  try {
    await keycloak.updateToken(30);
  } catch {
    keycloak.clearToken();
    throw Object.assign(new Error('Session expired. Please sign in again.'), { status: 401 });
  }
  if (!keycloak.authenticated || !keycloak.token) {
    throw Object.assign(new Error('Session expired. Please sign in again.'), { status: 401 });
  }
  return keycloak.token;
};

const fetchWithToken = async (path, token, { session, ...options } = {}) => {
  const freshToken = token ? await refreshAccessToken() : null;
  if (session !== undefined && activeSession() !== session) {
    throw Object.assign(new Error('Session changed. Please sign in again.'), { status: 401 });
  }
  return fetch(apiUrl(path), {
    ...options,
    headers: {
      ...(options.headers || {}),
      ...(freshToken ? { Authorization: `Bearer ${freshToken}` } : {}),
    },
  });
};

const readApiResponse = async (response) => {
  if (!response.ok) {
    const message = await response.text();
    throw Object.assign(new Error(message || `Request failed: ${response.status}`), {
      status: response.status,
    });
  }
  if (response.status === 204) return;
  return response.json();
};

const authFetch = async (path, token, options = {}) => {
  if (!token) throw Object.assign(new Error('Missing access token'), { status: 401 });
  return readApiResponse(await fetchWithToken(path, token, options));
};

const booklistError = (error, fallback) => {
  if (error.status === 401) return 'Sign in again to manage your booklists.';
  if (error.status === 403) return 'Your account does not have permission for this action.';
  if (error.status === 404) return 'This booklist is unavailable.';
  return fallback;
};

const profileError = (error, fallback) => {
  if (error.status === 401) return 'Sign in again to update your profile image.';
  if (error.status === 403) return 'Your account does not have permission to update a profile image.';
  if (error.status === 404) return 'This profile is unavailable.';
  if (error.status === 502) return 'The identity service could not provide this profile.';
  if (error.status === 503) return 'The profile service is temporarily unavailable. Try again shortly.';
  return fallback;
};

const activeSession = () => {
  if (!hasKeycloakConfig()) return '';
  const keycloak = getKeycloak();
  const session = keycloak.authenticated && keycloak.tokenParsed;
  return typeof session?.sub === 'string' && session.sub
    ? JSON.stringify([session.sub, session.sid ?? ''])
    : '';
};

const getPathname = (value) => {
  try {
    return new URL(value).pathname.toLowerCase();
  } catch {
    return value.split('?')[0].toLowerCase();
  }
};

const isJpegUrl = (value) => {
  const path = getPathname(value);
  return path.endsWith('.jpg') || path.endsWith('.jpeg');
};

const isGifUrl = (value) => getPathname(value).endsWith('.gif');

const probeCover = async (url) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), COVER_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Range: `bytes=0-${MIN_COVER_BYTES - 1}` },
      signal: controller.signal,
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('image/gif')) return false;
    if (!contentType.includes('image/jpeg')) return false;
    const lengthHeader = res.headers.get('content-length');
    if (lengthHeader) {
      const length = Number(lengthHeader);
      return Number.isFinite(length) && length >= MIN_COVER_BYTES;
    }
    const buffer = await res.arrayBuffer();
    return buffer.byteLength >= MIN_COVER_BYTES;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
};

const filterValidCovers = async (items = []) => {
  const checks = await Promise.all(
    items.map(async (item) => ((await probeCover(item.coverUrl)) ? item : null)),
  );
  return checks.filter(Boolean);
};

const initials = (name = '') =>
  name
    .split(' ')
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

const formatRefreshTime = (value) => {
  if (!value) return 'Not refreshed yet';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'Unknown';
  return parsed.toLocaleString();
};

const App = () => {
  const canvasRef = useRef(null);
  const searchRevision = useRef(0);
  const [authState, setAuthState] = useState({ loading: true, authenticated: false });
  const [profile, setProfile] = useState(null);
  const [authError, setAuthError] = useState('');
  const [feed, setFeed] = useState([]);
  const [feedSource, setFeedSource] = useState('feed');
  const [path, setPath] = useState(window.location.pathname);
  const [profileState, setProfileState] = useState(null);
  const [booklists, setBooklists] = useState([]);
  const [booklistCollectionError, setBooklistCollectionError] = useState('');
  const [booklistsRevision, setBooklistsRevision] = useState(0);
  const [profileBooklists, setProfileBooklists] = useState({ username: '', lists: [], error: '' });
  const [activeBooklistId, setActiveBooklistId] = useState('');
  const [publicBooklistId, setPublicBooklistId] = useState('');
  const [booklistItemsState, setBooklistItemsState] = useState(null);
  const [booklistActionState, setBooklistActionState] = useState({ loading: false, error: '' });
  const [booklistCreateState, setBooklistCreateState] = useState({ loading: false, error: '' });
  const [booklistDeleteState, setBooklistDeleteState] = useState({ loading: false, error: '' });
  const [showBooklistForm, setShowBooklistForm] = useState(false);
  const [booklistPicker, setBooklistPicker] = useState({ openFor: '', selectedId: '' });
  const [booklistForm, setBooklistForm] = useState(EMPTY_BOOKLIST_FORM);
  const [profileImageForm, setProfileImageForm] = useState('');
  const [profileImageState, setProfileImageState] = useState({ loading: false, error: '', success: false });
  const [searchResults, setSearchResults] = useState(null);
  const [searchSession, setSearchSession] = useState('');
  const [bookState, setBookState] = useState({ loading: false, error: '', data: null });
  const [bookReviewForm, setBookReviewForm] = useState({
    rating: '',
    review: '',
    genre: '',
    status: 'review',
    coverUrl: '',
  });
  const [bookReviewState, setBookReviewState] = useState({ loading: false, error: '', success: false });
  const [friendsState, setFriendsState] = useState({ loading: false, error: '', friends: [] });
  const [friendForm, setFriendForm] = useState({ username: '' });
  const [friendBooklists, setFriendBooklists] = useState({});
  const [notificationsState, setNotificationsState] = useState({
    loading: false,
    error: '',
    items: [],
  });
  const [commentDrafts, setCommentDrafts] = useState({});
  const [commentState, setCommentState] = useState({ loading: false, error: '' });
  const [replyDrafts, setReplyDrafts] = useState({});
  const [replyState, setReplyState] = useState({ loading: false, error: '' });
  const [searchInput, setSearchInput] = useState({ value: '', revision: 0 });
  const [expandedItems, setExpandedItems] = useState(() => new Set());

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const drawMandelbrot = () => {
      const width = Math.floor(window.innerWidth);
      const height = Math.floor(window.innerHeight);
      const scale = 0.6;
      const renderWidth = Math.max(320, Math.floor(width * scale));
      const renderHeight = Math.max(240, Math.floor(height * scale));

      canvas.width = renderWidth;
      canvas.height = renderHeight;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(1, 0, 0, 1, 0, 0);

      const image = ctx.createImageData(renderWidth, renderHeight);
      const maxIter = 80;
      const zoom = 1.35;
      const centerX = -0.6;
      const centerY = 0.0;
      const aspect = renderWidth / renderHeight;

      for (let y = 0; y < renderHeight; y += 1) {
        for (let x = 0; x < renderWidth; x += 1) {
          const cx = (x / renderWidth - 0.5) * 3.2 * zoom * aspect + centerX;
          const cy = (y / renderHeight - 0.5) * 3.2 * zoom + centerY;
          let zx = 0;
          let zy = 0;
          let iter = 0;
          while (zx * zx + zy * zy <= 4 && iter < maxIter) {
            const xt = zx * zx - zy * zy + cx;
            zy = 2 * zx * zy + cy;
            zx = xt;
            iter += 1;
          }

          const idx = (y * renderWidth + x) * 4;
          if (iter === maxIter) {
            image.data[idx] = 10;
            image.data[idx + 1] = 6;
            image.data[idx + 2] = 16;
            image.data[idx + 3] = 255;
          } else {
            const t = iter / maxIter;
            const r = Math.floor(24 + 230 * Math.pow(t, 0.6));
            const g = Math.floor(18 + 120 * Math.pow(t, 1.4));
            const b = Math.floor(60 + 200 * Math.pow(t, 0.8));
            image.data[idx] = r;
            image.data[idx + 1] = g;
            image.data[idx + 2] = b;
            image.data[idx + 3] = 255;
          }
        }
      }

      ctx.putImageData(image, 0, 0);
    };

    const handleResize = () => {
      drawMandelbrot();
    };

    drawMandelbrot();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const handlePop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  useEffect(() => {
    if (authState.loading || path !== '/') return;
    window.history.replaceState({}, '', DASHBOARD_PATH);
    setPath(DASHBOARD_PATH);
  }, [path, authState.loading]);

  const navigate = (nextPath) => {
    if (nextPath === path) return;
    window.history.pushState({}, '', nextPath);
    setPath(nextPath);
  };

  const getActiveToken = () => {
    if (!hasKeycloakConfig()) return undefined;
    const keycloak = getKeycloak();
    return keycloak.authenticated ? keycloak.token : undefined;
  };
  const setSearchQuery = (value) => {
    searchRevision.current += 1;
    setSearchInput({ value, revision: searchRevision.current });
    setSearchResults(null);
  };
  const searchQuery = searchInput.value.trim();
  const searchKey = JSON.stringify([searchSession, searchInput.revision]);
  const profileMatch = path.match(/^\/profile\/([^/]+)$/);
  const profileUsername = profileMatch ? decodeURIComponent(profileMatch[1]) : '';
  const currentProfile = profileState?.username === profileUsername ? profileState : null;
  const bookMatch = path.match(/^\/book\/(.+)$/);
  const bookTitle = bookMatch ? decodeURIComponent(bookMatch[1]) : '';
  const isFriendsView = path === '/friends';
  const isNotificationsView = path === '/notifications';
  const isBooklistsView = path === BOOKLISTS_PATH;
  const activeBooklist = booklists.find((list) => list.id === activeBooklistId) || booklists[0];
  const publicLists = profileBooklists.username === profileUsername ? profileBooklists.lists : [];
  const activePublicBooklist = publicLists.find((list) => list.id === publicBooklistId);
  const selectedItemsId = isBooklistsView ? activeBooklist?.id : activePublicBooklist?.id;

  useEffect(() => {
    if (!hasKeycloakConfig()) {
      setAuthError(
        'Missing Keycloak configuration. Set VITE_KEYCLOAK_URL, VITE_KEYCLOAK_REALM, and VITE_KEYCLOAK_CLIENT_ID.',
      );
      setAuthState({ loading: false, authenticated: false });
      return;
    }

    let active = true;
    const keycloak = getKeycloak();
    const syncSession = () => {
      if (!active) return;
      setSearchSession(activeSession());
      const { preferred_username: preferredUsername, username: fallbackUsername } = keycloak.tokenParsed || {};
      const username = [preferredUsername, fallbackUsername]
        .find((handle) => typeof handle === 'string' && handle.trim());
      setProfile((current) => current?.username === username ? current : { username });
    };
    const endSession = () => {
      if (!active) return;
      setProfile(null);
      setProfileImageForm('');
      setProfileImageState({ loading: false, error: '', success: false });
      setSearchSession('');
      setSearchQuery('');
      setFeed([]);
      setBooklists([]);
      setBooklistCollectionError('');
      setBooklistItemsState(null);
      setActiveBooklistId('');
      setBooklistPicker({ openFor: '', selectedId: '' });
      setFriendsState({ loading: false, error: '', friends: [] });
      setFriendBooklists({});
      setNotificationsState({ loading: false, error: '', items: [] });
      setAuthState({ loading: false, authenticated: false });
      setAuthError('Session ended. Please sign in again.');
    };
    keycloak.onAuthSuccess = syncSession;
    keycloak.onAuthRefreshSuccess = syncSession;
    keycloak.onAuthLogout = endSession;

    initializeAuth()
      .then(async (authenticated) => {
        if (!active) return;
        setPath(window.location.pathname);
        setAuthState({ loading: false, authenticated });
        if (!authenticated) return;

        syncSession();
        await loadFeed();
      })
      .catch(() => {
        if (!active) return;
        setAuthError('Failed to initialize authentication. Reload to retry.');
        setAuthState({ loading: false, authenticated: false });
      });

    const refreshInterval = setInterval(() => {
      if (!keycloak.authenticated) return;
      refreshAccessToken().catch(endSession);
    }, 15000);

    return () => {
      active = false;
      clearInterval(refreshInterval);
      if (keycloak.onAuthSuccess === syncSession) keycloak.onAuthSuccess = undefined;
      if (keycloak.onAuthRefreshSuccess === syncSession) keycloak.onAuthRefreshSuccess = undefined;
      if (keycloak.onAuthLogout === endSession) {
        keycloak.onAuthLogout = undefined;
      }
    };
  }, []);

  useEffect(() => {
    if (!profileUsername) return;
    const request = new AbortController();
    const { signal } = request;
    setProfileState(null);
    setProfileImageForm('');
    setProfileImageState({ loading: false, error: '', success: false });
    const load = async () => {
      try {
        const response = await fetch(apiUrl(publicProfilePath(profileUsername)), {
          credentials: 'omit',
          signal,
        });
        const data = await readApiResponse(response);
        if (signal.aborted) return;
        setProfileState({ username: profileUsername, data });
        setProfileImageForm(data?.imageUrl || '');
      } catch (error) {
        if (signal.aborted) return;
        setProfileState({
          username: profileUsername,
          error: profileError(error, 'Unable to load this public profile.'),
        });
      }
    };
    load();
    return () => request.abort();
  }, [profileUsername, searchSession]);

  useEffect(() => {
    if (!profileUsername) return;
    const request = new AbortController();
    const { signal } = request;
    setPublicBooklistId('');
    setProfileBooklists({ username: '', lists: [], error: '' });
    const load = async () => {
      try {
        const path = `/booklists/${encodeURIComponent(profileUsername)}`;
        const data = await readApiResponse(await fetch(apiUrl(path), { signal }));
        if (signal.aborted) return;
        const lists = Array.isArray(data?.booklists) ? data.booklists : [];
        setProfileBooklists({ username: profileUsername, lists, error: '' });
      } catch (error) {
        if (signal.aborted) return;
        setProfileBooklists({
          username: profileUsername,
          lists: [],
          error: booklistError(error, 'Unable to load public booklists.'),
        });
      }
    };
    load();
    return () => request.abort();
  }, [profileUsername]);

  useEffect(() => {
    if (!authState.authenticated) return;
    const request = new AbortController();
    const { signal } = request;
    const load = async () => {
      try {
        const data = await authFetch('/me/booklists', getActiveToken(), { signal });
        if (signal.aborted) return;
        setBooklists(Array.isArray(data?.booklists) ? data.booklists : []);
        setBooklistCollectionError('');
      } catch (error) {
        if (signal.aborted) return;
        setBooklists([]);
        setBooklistCollectionError(booklistError(error, 'Unable to load your booklists.'));
      }
    };
    load();
    return () => request.abort();
  }, [authState.authenticated, booklistsRevision]);

  useEffect(() => {
    if (!selectedItemsId || (isBooklistsView && !authState.authenticated)) return;
    const request = new AbortController();
    const { signal } = request;
    setBooklistItemsState(null);
    const load = async () => {
      const path = `/booklists/${encodeURIComponent(selectedItemsId)}/items`;
      try {
        const data = isBooklistsView
          ? await authFetch(path, getActiveToken(), { signal })
          : await readApiResponse(await fetch(apiUrl(path), { signal }));
        if (signal.aborted) return;
        setBooklistItemsState({
          id: selectedItemsId,
          ownerView: isBooklistsView,
          items: Array.isArray(data?.items) ? data.items : [],
          error: '',
        });
      } catch (error) {
        if (signal.aborted) return;
        setBooklistItemsState({
          id: selectedItemsId,
          ownerView: isBooklistsView,
          items: [],
          error: booklistError(error, 'Unable to load booklist items.'),
        });
      }
    };
    load();
    return () => request.abort();
  }, [selectedItemsId, isBooklistsView, authState.authenticated, booklistsRevision]);

  useEffect(() => {
    if (!booklistPicker.openFor) return;
    if (booklists.some((list) => list.id === booklistPicker.selectedId)) {
      return;
    }
    setBooklistPicker((prev) => ({
      ...prev,
      selectedId: activeBooklist?.id || '',
    }));
  }, [booklistPicker.openFor, booklistPicker.selectedId, booklists, activeBooklist?.id]);

  useEffect(() => {
    if (!bookTitle) {
      setBookState({ loading: false, error: '', data: null });
      return;
    }
    let active = true;
    const load = async () => {
      setBookState({ loading: true, error: '', data: null });
      try {
        const response = await fetch(apiUrl(`/books/${encodeURIComponent(bookTitle)}`));
        if (!response.ok) {
          const message = await response.text();
          throw new Error(message || `Book request failed: ${response.status}`);
        }
        const data = await response.json();
        if (!active) return;
        setBookState({ loading: false, error: '', data });
      } catch (err) {
        if (!active) return;
        setBookState({ loading: false, error: err.message || 'Unable to load book.', data: null });
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [bookTitle]);

  useEffect(() => {
    if (!isFriendsView) return;
    const token = getActiveToken();
    if (!token) {
      setFriendsState({ loading: false, error: 'Sign in to see friends.', friends: [] });
      return;
    }
    let active = true;
    const load = async () => {
      setFriendsState({ loading: true, error: '', friends: [] });
      try {
        const data = await authFetch('/friends', token);
        const friends = Array.isArray(data?.friends) ? data.friends : [];
        if (!active) return;
        setFriendsState({ loading: false, error: '', friends });
      } catch (err) {
        if (!active) return;
        setFriendsState({ loading: false, error: err.message || 'Unable to load friends.', friends: [] });
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [isFriendsView, authState.authenticated]);

  useEffect(() => {
    if (!isNotificationsView) return;
    fetchNotifications();
  }, [isNotificationsView, authState.authenticated]);

  useEffect(() => {
    setSearchResults(null);
  }, [searchSession]);

  useEffect(() => {
    if (!authState.authenticated) return;
    return startDiscoverySearch({
      query: searchQuery,
      session: searchSession,
      currentSession: activeSession,
      loadBooklists: async (query, signal) =>
        readApiResponse(await fetch(apiUrl(`/booklists?search=${encodeURIComponent(query)}`), { signal })),
      loadReaders: (query, signal) =>
        authFetch(`/users?search=${encodeURIComponent(query)}`, getActiveToken(), {
          signal,
          session: searchSession,
        }),
      publish: (branch, result) => {
        if (searchRevision.current !== searchInput.revision) return;
        setSearchResults((previous) => ({
          ...(previous?.key === searchKey ? previous : { key: searchKey }),
          [branch]: result,
        }));
      },
    });
  }, [searchQuery, searchKey, searchSession, searchInput.revision, authState.authenticated]);

  const loadFeed = async () => {
    try {
      const token = getActiveToken();
      if (!token) throw new Error('Missing access token');

      const feedRes = await authFetch('/feed', token);
      const items = Array.isArray(feedRes?.feed) ? feedRes.feed : [];
      if (items.length > 0) {
        setFeed(items);
        setFeedSource('feed');
      } else {
        const recRes = await authFetch('/recommendations', token);
        const recommendations = Array.isArray(recRes?.recommendations)
          ? recRes.recommendations
          : [];
        const mapped = recommendations.map((rec, index) => ({
          id: `rec-${index}`,
          user: 'Socialbook',
          action: 'recommended',
          book: rec.title,
          rating: rec.avg,
          status: 'recommended',
          created_at: new Date().toISOString(),
          review: rec.reason,
        }));
        setFeed(mapped);
        setFeedSource('recommendations');
      }
      setAuthError('');
    } catch (err) {
      console.error('Failed to load data', err);
      setAuthError(err.message || 'Failed to load feed.');
    }
  };

  const handleFindBooks = () => {
    setSearchQuery('');
    loadFeed();
  };

  const toggleExpandedItem = (key) => {
    setExpandedItems((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const getBookDescription = (item) => {
    const user = item.user || 'A reader';
    const status = item.status || 'reviewed';
    const ratingText =
      typeof item.rating === 'number' ? `${item.rating.toFixed(1)}★` : 'no rating yet';
    return `${item.book} was ${status} by ${user} with ${ratingText}.`;
  };

  const handleKeycloakLogin = async () => {
    try {
      await initializeAuth();
      await getKeycloak().login({ redirectUri: window.location.origin + DASHBOARD_PATH });
    } catch {
      setAuthError('Unable to start sign in. Reload and try again.');
    }
  };

  const handleRegistration = async () => {
    try {
      await initializeAuth();
      await getKeycloak().register({ redirectUri: window.location.origin + DASHBOARD_PATH });
    } catch {
      setAuthError('Unable to start registration. Reload and try again.');
    }
  };

  const handleLogout = async () => {
    setSearchQuery('');
    setSearchSession('');
    try {
      await getKeycloak().logout({ redirectUri: window.location.origin + DASHBOARD_PATH });
    } catch {
      setSearchSession(activeSession());
      setAuthError('Unable to sign out. Please try again.');
    }
  };

  const handleBooklistChange = (event) => {
    const { name, value } = event.target;
    setBooklistForm((prev) => ({ ...prev, [name]: value }));
  };

  const openBooklistPicker = (targetBook) => {
    setBooklistPicker({
      openFor: targetBook,
      selectedId: activeBooklist?.id || '',
    });
    setBooklistActionState({ loading: false, error: '' });
  };

  const closeBooklistPicker = () => {
    setBooklistPicker({ openFor: '', selectedId: '' });
    setBooklistActionState({ loading: false, error: '' });
  };

  const handleBooklistTargetChange = (event) => {
    const { value } = event.target;
    setBooklistPicker((prev) => ({ ...prev, selectedId: value }));
  };

  const handleCreateBooklist = async (event) => {
    event.preventDefault();
    const token = getActiveToken();
    setBooklistCreateState({ loading: true, error: '' });
    try {
      await authFetch('/booklists', token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(booklistForm),
      });
      setBooklistsRevision((revision) => revision + 1);
      setBooklistCreateState({ loading: false, error: '' });
      setShowBooklistForm(false);
    } catch (err) {
      setBooklistCreateState({
        loading: false,
        error: booklistError(err, 'Unable to create the booklist. Check the name and visibility.'),
      });
    }
  };


  const handleProfileImageChange = (event) => {
    setProfileImageForm(event.target.value);
  };

  const handleProfileImageSave = async () => {
    if (!isOwnProfile) return;
    const token = getActiveToken();
    const session = activeSession();
    if (!token) {
      setProfileImageState({ loading: false, error: 'Sign in to update your profile image.', success: false });
      return;
    }
    if (!profileImageForm.trim()) {
      setProfileImageState({ loading: false, error: 'Add an image URL first.', success: false });
      return;
    }
    setProfileImageState({ loading: true, error: '', success: false });
    try {
      const data = await authFetch('/profile/image', token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl: profileImageForm.trim() }),
        session,
      });
      if (activeSession() !== session) return;
      setProfileState((current) => current?.username === profileUsername
        ? { username: profileUsername, data }
        : current);
      setProfileImageState({ loading: false, error: '', success: true });
    } catch (err) {
      if (activeSession() !== session) return;
      setProfileImageState({
        loading: false,
        error: profileError(err, 'Unable to update the profile image. Enter a valid image URL.'),
        success: false,
      });
    }
  };

  const handleBookReviewChange = (event) => {
    const { name, value } = event.target;
    setBookReviewForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleBookRating = (value) => {
    setBookReviewForm((prev) => ({ ...prev, rating: value }));
  };

  const renderStars = (value) => {
    const rating = Number(value) || 0;
    return (
      <span className="star-display" aria-label={`Rating ${rating} out of 5`}>
        {[1, 2, 3, 4, 5].map((star) => (
          <span key={star} className={rating >= star ? 'filled' : ''}>
            ★
          </span>
        ))}
      </span>
    );
  };

  const handleBookReviewSubmit = async (event) => {
    event.preventDefault();
    if (!bookTitle) return;
    const token = getActiveToken();
    if (!token) {
      setBookReviewState({ loading: false, error: 'Sign in to add a review.', success: false });
      return;
    }
    const rating = Number(bookReviewForm.rating);
    if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
      setBookReviewState({ loading: false, error: 'Rating must be between 1 and 5.', success: false });
      return;
    }
    if (!bookReviewForm.review.trim() || !bookReviewForm.genre.trim()) {
      setBookReviewState({ loading: false, error: 'Add a comment and genre.', success: false });
      return;
    }
    setBookReviewState({ loading: true, error: '', success: false });
    try {
      await authFetch(`/books/${encodeURIComponent(bookTitle)}/reviews`, token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rating,
          review: bookReviewForm.review.trim(),
          genre: bookReviewForm.genre.trim(),
          status: bookReviewForm.status,
          coverUrl: bookReviewForm.coverUrl?.trim() || undefined,
        }),
      });
      setBookReviewForm({
        rating: '',
        review: '',
        genre: '',
        status: 'review',
        coverUrl: '',
      });
      setBookReviewState({ loading: false, error: '', success: true });
      loadFeed();
      const response = await fetch(apiUrl(`/books/${encodeURIComponent(bookTitle)}`));
      if (response.ok) {
        const data = await response.json();
        setBookState({ loading: false, error: '', data });
      }
    } catch (err) {
      setBookReviewState({
        loading: false,
        error: err.message || 'Unable to add review.',
        success: false,
      });
    }
  };

  const handleMarkRead = () => {
    setBookReviewForm((prev) => ({ ...prev, status: 'finished' }));
  };

  const handleCommentChange = (reviewId, value) => {
    if (!reviewId) return;
    setCommentDrafts((prev) => ({ ...prev, [reviewId]: value }));
  };

  const handleCommentSubmit = async (reviewId) => {
    const token = getActiveToken();
    const message = (commentDrafts[reviewId] || '').trim();
    if (!token) {
      setCommentState({ loading: false, error: 'Sign in to comment.' });
      return;
    }
    if (!message) {
      setCommentState({ loading: false, error: 'Write a comment first.' });
      return;
    }
    setCommentState({ loading: true, error: '' });
    try {
      await authFetch(`/reviews/${reviewId}/comments`, token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
      });
      setCommentDrafts((prev) => ({ ...prev, [reviewId]: '' }));
      setCommentState({ loading: false, error: '' });
      const response = await fetch(apiUrl(`/books/${encodeURIComponent(bookTitle)}`));
      if (response.ok) {
        const data = await response.json();
        setBookState({ loading: false, error: '', data });
      }
    } catch (err) {
      setCommentState({ loading: false, error: err.message || 'Unable to comment.' });
    }
  };

  const handleReplyChange = (commentId, value) => {
    if (!commentId) return;
    setReplyDrafts((prev) => ({ ...prev, [commentId]: value }));
  };

  const handleReplySubmit = async (reviewId, commentId) => {
    const token = getActiveToken();
    const message = (replyDrafts[commentId] || '').trim();
    if (!token) {
      setReplyState({ loading: false, error: 'Sign in to reply.' });
      return;
    }
    if (!message) {
      setReplyState({ loading: false, error: 'Write a reply first.' });
      return;
    }
    setReplyState({ loading: true, error: '' });
    try {
      await authFetch(`/comments/${commentId}/replies`, token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, reviewId }),
      });
      setReplyDrafts((prev) => ({ ...prev, [commentId]: '' }));
      setReplyState({ loading: false, error: '' });
      const response = await fetch(apiUrl(`/books/${encodeURIComponent(bookTitle)}`));
      if (response.ok) {
        const data = await response.json();
        setBookState({ loading: false, error: '', data });
      }
    } catch (err) {
      setReplyState({ loading: false, error: err.message || 'Unable to reply.' });
    }
  };

  const handleFriendChange = (event) => {
    const { value } = event.target;
    setFriendForm({ username: value });
  };

  const handleAddFriend = async (event) => {
    event.preventDefault();
    const token = getActiveToken();
    if (!token) {
      setFriendsState((prev) => ({ ...prev, error: 'Sign in to add friends.' }));
      return;
    }
    const friendId = friendForm.username.trim();
    if (!friendId) {
      setFriendsState((prev) => ({ ...prev, error: 'Enter a username.' }));
      return;
    }
    try {
      await authFetch('/friends', token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ friendId }),
      });
      setFriendForm({ username: '' });
      const data = await authFetch('/friends', token);
      const friends = Array.isArray(data?.friends) ? data.friends : [];
      setFriendsState({ loading: false, error: '', friends });
    } catch (err) {
      setFriendsState((prev) => ({
        ...prev,
        error: err.message || 'Unable to add friend.',
      }));
    }
  };

  const loadFriendBooklists = async (friendId) => {
    const token = getActiveToken();
    if (!token) return;
    try {
      const data = await authFetch(`/friends/${encodeURIComponent(friendId)}/booklists`, token);
      const lists = Array.isArray(data?.booklists) ? data.booklists : [];
      setFriendBooklists((prev) => ({ ...prev, [friendId]: lists }));
    } catch {
      setFriendBooklists((prev) => ({ ...prev, [friendId]: [] }));
    }
  };

  const fetchNotifications = async () => {
    const token = getActiveToken();
    if (!token) {
      setNotificationsState({ loading: false, error: 'Sign in to see notifications.', items: [] });
      return;
    }
    setNotificationsState((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const data = await authFetch('/notifications', token);
      const items = Array.isArray(data?.notifications) ? data.notifications : [];
      setNotificationsState({ loading: false, error: '', items });
    } catch (err) {
      setNotificationsState({
        loading: false,
        error: err.message || 'Unable to load notifications.',
        items: [],
      });
    }
  };

  const handleAddToBooklist = async (selectedBookTitle, booklistIdOverride) => {
    const targetBooklistId = booklistIdOverride || activeBooklist?.id;
    if (!booklists.some((list) => list.id === targetBooklistId)) {
      setBooklistActionState({ loading: false, error: 'Choose one of your booklists.' });
      return;
    }
    const token = getActiveToken();
    if (!token) {
      setBooklistActionState({ loading: false, error: 'Sign in to update your lists.' });
      return;
    }
    setBooklistActionState({ loading: true, error: '' });
    try {
      await authFetch(`/booklists/${encodeURIComponent(targetBooklistId)}/items`, token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookId: selectedBookTitle }),
      });
      setBooklistsRevision((revision) => revision + 1);
      closeBooklistPicker();
    } catch (err) {
      setBooklistActionState({
        loading: false,
        error: booklistError(err, 'Unable to add the book to this list.'),
      });
    }
  };

  const handleDeleteBooklist = async (booklistId) => {
    if (!booklists.some((list) => list.id === booklistId)) return;
    const token = getActiveToken();
    if (!token) {
      setBooklistDeleteState({ loading: false, error: 'Sign in to delete booklists.' });
      return;
    }
    if (!window.confirm('Delete this booklist? This cannot be undone.')) {
      return;
    }
    setBooklistDeleteState({ loading: true, error: '' });
    try {
      await authFetch(`/booklists/${encodeURIComponent(booklistId)}`, token, { method: 'DELETE' });
      setBooklists((prev) => prev.filter((list) => list.id !== booklistId));
      setBooklistsRevision((revision) => revision + 1);
      setBooklistDeleteState({ loading: false, error: '' });
    } catch (err) {
      setBooklistDeleteState({
        loading: false,
        error: booklistError(err, 'Unable to delete this booklist.'),
      });
    }
  };

  const renderBooklistItems = (list, ownerView) => {
    if (!list) return <p className="empty-state">Select a list to view its books.</p>;
    if (booklistItemsState?.id !== list.id || booklistItemsState?.ownerView !== ownerView) {
      return <p className="empty-state">Loading booklist items…</p>;
    }
    const { items, error } = booklistItemsState;
    if (error) return <p className="empty-state" role="alert">{error}</p>;
    if (!items.length) return <p className="empty-state">No items yet.</p>;
    return (
      <ul className="queue-list">
        {items.map((item, index) => (
          <li key={item.id ?? `${item.bookId}-${item.position}-${index}`}>
            <div>
              <p className="title">{item.bookId}</p>
              {ownerView && item.notes && <p className="meta">{item.notes}</p>}
            </div>
          </li>
        ))}
      </ul>
    );
  };

  const handleImageError = (badKey) => {
    setFeed((prev) =>
      prev.map((item) => (keyFor(item) === badKey ? { ...item, coverUrl: null } : item)),
    );
  };

  const renderBooklistPicker = (selectedBookTitle) => {
    const isOpen = booklistPicker.openFor === selectedBookTitle;
    if (booklistCollectionError) {
      return <p className="empty-state">{booklistCollectionError}</p>;
    }
    if (!booklists.length) {
      return (
        <div className="booklist-picker-card">
          <p className="meta">Create a booklist first to save books.</p>
          <button className="ghost small" type="button" onClick={() => navigate(BOOKLISTS_PATH)}>
            Go to booklists
          </button>
        </div>
      );
    }

    return (
      <>
        <button
          className={`ghost small plus-button${isOpen ? ' active' : ''}`}
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            if (isOpen) {
              closeBooklistPicker();
            } else {
              openBooklistPicker(selectedBookTitle);
            }
          }}
          aria-label={`Add ${selectedBookTitle} to a booklist`}
        >
          +
        </button>
        {isOpen && (
          <div
            className="booklist-picker-card"
            onClick={(event) => event.stopPropagation()}
          >
            <label className="field">
              <span className="meta">Choose booklist</span>
              <select value={booklistPicker.selectedId} onChange={handleBooklistTargetChange}>
                {booklists.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="button-row">
              <button
                className="primary small"
                type="button"
                onClick={() => handleAddToBooklist(selectedBookTitle, booklistPicker.selectedId)}
                disabled={booklistActionState.loading}
              >
                {booklistActionState.loading ? 'Adding...' : 'Add'}
              </button>
              <button className="ghost small" type="button" onClick={closeBooklistPicker}>
                Cancel
              </button>
            </div>
            {booklistActionState.error && (
              <p className="empty-state">{booklistActionState.error}</p>
            )}
          </div>
        )}
      </>
    );
  };

  const displayName = publicDisplayName(profile, 'Reader');
  const statusLabel = authState.authenticated ? 'Online' : 'Signed out';
  const hasConfig = hasKeycloakConfig();
  const isProfileView = Boolean(profileUsername);
  const isBookView = Boolean(bookTitle);
  const isAdminView = path.startsWith('/admin');
  const isOwnProfile =
    authState.authenticated &&
    profile?.username &&
    currentProfile?.data?.username === profile.username;
  const normalizedQuery = searchQuery.toLowerCase();
  const filteredFeed = normalizedQuery
    ? feed.filter((item) => {
        const book = item.book?.toLowerCase() || '';
        const user = item.user?.toLowerCase() || '';
        const status = item.status?.toLowerCase() || '';
        return book.includes(normalizedQuery) || user.includes(normalizedQuery) || status.includes(normalizedQuery);
      })
    : feed;
  const visibleSearchKey = searchSession === activeSession() ? searchKey : null;
  const booklistSearch = getSearchBranch(searchResults, visibleSearchKey, 'booklists');
  const readerSearch = getSearchBranch(searchResults, visibleSearchKey, 'users');
  const feedLabel = feedSource === 'recommendations' ? 'Recommended reads' : 'Latest feed';
  const feedHeadline =
    feedSource === 'recommendations' ? 'Curated picks to start a list' : 'Fresh book activity';
  const filteredBooks = normalizedQuery
    ? Array.from(
        new Set(
          feed
            .map((item) => item.book)
            .filter((book) => book && book.toLowerCase().includes(normalizedQuery)),
        ),
      )
    : [];
  const realmRoles = getActiveToken() ? getKeycloak().tokenParsed?.realm_access?.roles : undefined;
  const isAdmin =
    Array.isArray(realmRoles) &&
    realmRoles.every((role) => typeof role === 'string') &&
    realmRoles.includes('admin');
  const rootClassName = isAdmin ? 'admin-mode' : '';

  return (
    <div className={rootClassName}>
      <canvas ref={canvasRef} className="mandelbrot-bg" aria-hidden="true" />
      <header className="topbar">
        <div className="brand">
          <span className="logo-book" aria-hidden="true" />
          <span className="wordmark">Socialbook</span>
          {isAdmin && <span className="admin-badge" aria-label="Admin">Admin</span>}
        </div>
        <div className="nav">
          <span className={`badge ${authState.authenticated ? 'success' : ''}`}>{statusLabel}</span>
          {authState.authenticated && (
            <>
              <span className="meta">{displayName}</span>
              <button className="ghost" type="button" onClick={handleLogout}>
                Logout
              </button>
            </>
          )}
        </div>
      </header>

      {authState.loading ? (
        <main className="auth-shell">
          <section className="auth-hero">
            <div className="hero-copy">
              <p className="label">Authenticating</p>
              <h1>Syncing your Socialbook</h1>
              <p className="lede">Waiting for Keycloak to finish the handshake.</p>
            </div>
          </section>
        </main>
      ) : !authState.authenticated ? (
        <main className="auth-shell">
          <section className="auth-hero">
            <div className="hero-copy">
              <p className="label">Sign in required</p>
              <h1>Welcome back to Socialbook</h1>
              <p className="lede">Log in to see your personalized reading feed.</p>
            </div>
            <div className="panel shadow">
              <p className="label">Secure sign in</p>
              <h3>Continue to Keycloak</h3>
              <p className="meta">Sign in or create your account directly with our identity provider.</p>
              {authError && <p className="empty-state" role="alert">{authError}</p>}
              {hasConfig && (
                <div className="actions">
                  <button className="primary" type="button" onClick={handleKeycloakLogin}>
                    Sign in
                  </button>
                  <button className="ghost" type="button" onClick={handleRegistration}>
                    Create account
                  </button>
                </div>
              )}
            </div>
          </section>
        </main>
      ) : isAdmin ? (
        <main className="admin-shell">
          <section className="admin-page">
            <header className="admin-header">
              <div>
                <p className="label">Admin</p>
                <h2>Socialbook Analytics</h2>
              </div>
              <div className="admin-actions">
                <button className="ghost" type="button" onClick={handleFindBooks}>
                  Refresh snapshots
                </button>
                <button className="primary" type="button" onClick={() => navigate(DASHBOARD_PATH)}>
                  Return to app
                </button>
              </div>
            </header>

            <section className="admin-grid">
              <article className="admin-card">
                <p className="meta">Weekly active readers</p>
                <h3>48.2k</h3>
                <p className="muted">+12.4% vs last week</p>
              </article>
              <article className="admin-card">
                <p className="meta">Retention (D7)</p>
                <h3>32.8%</h3>
                <p className="muted">Target 35%</p>
              </article>
              <article className="admin-card">
                <p className="meta">New stacks created</p>
                <h3>3,904</h3>
                <p className="muted">Top genre: Sci‑Fi</p>
              </article>
              <article className="admin-card">
                <p className="meta">Reviews posted</p>
                <h3>12,409</h3>
                <p className="muted">Avg rating 4.1</p>
              </article>
            </section>

            <section className="admin-split">
              <article className="panel admin-panel">
                <header className="panel-header">
                  <div>
                    <p className="label">Discovery</p>
                    <h3>Feed engagement</h3>
                  </div>
                  <span className="meta">Last 24h</span>
                </header>
                <div className="admin-chart">
                  <div className="chart-bar" style={{ height: '72%' }} />
                  <div className="chart-bar" style={{ height: '46%' }} />
                  <div className="chart-bar" style={{ height: '88%' }} />
                  <div className="chart-bar" style={{ height: '61%' }} />
                  <div className="chart-bar" style={{ height: '79%' }} />
                  <div className="chart-bar" style={{ height: '54%' }} />
                </div>
                <p className="meta">Scroll depth and saves outperform likes by 1.6×.</p>
              </article>
              <article className="panel admin-panel">
                <header className="panel-header">
                  <div>
                    <p className="label">System</p>
                    <h3>Service health</h3>
                  </div>
                  <span className="meta">Cluster snapshot</span>
                </header>
                <ul className="admin-list">
                  <li>
                    <span className="status-dot ok" aria-hidden="true" />
                    Reviews API
                    <span className="meta">p95 320ms</span>
                  </li>
                  <li>
                    <span className="status-dot ok" aria-hidden="true" />
                    Social API
                    <span className="meta">p95 410ms</span>
                  </li>
                  <li>
                    <span className="status-dot warn" aria-hidden="true" />
                    Notifications Worker
                    <span className="meta">Queue lag 2m</span>
                  </li>
                  <li>
                    <span className="status-dot ok" aria-hidden="true" />
                    Imports Worker
                    <span className="meta">Idle</span>
                  </li>
                </ul>
              </article>
            </section>

            <section className="panel admin-panel">
              <header className="panel-header">
                <div>
                  <p className="label">Audience</p>
                  <h3>Retention cohorts</h3>
                </div>
                <span className="meta">Last 6 weeks</span>
              </header>
              <div className="admin-cohorts">
                <div className="cohort-row">
                  <span className="meta">Week 1</span>
                  <div className="cohort-bars">
                    <span style={{ width: '78%' }} />
                    <span style={{ width: '52%' }} />
                    <span style={{ width: '31%' }} />
                  </div>
                </div>
                <div className="cohort-row">
                  <span className="meta">Week 2</span>
                  <div className="cohort-bars">
                    <span style={{ width: '72%' }} />
                    <span style={{ width: '49%' }} />
                    <span style={{ width: '28%' }} />
                  </div>
                </div>
                <div className="cohort-row">
                  <span className="meta">Week 3</span>
                  <div className="cohort-bars">
                    <span style={{ width: '69%' }} />
                    <span style={{ width: '44%' }} />
                    <span style={{ width: '25%' }} />
                  </div>
                </div>
              </div>
            </section>
          </section>
        </main>
      ) : (
        <main className="app-shell">
          <aside className="sidebar">
            <div className="sidebar-header">
              <div className="brand">
                <span className="logo-book" aria-hidden="true" />
                <span className="wordmark">Socialbook</span>
              </div>
              <span className="sidebar-meta">{statusLabel}</span>
            </div>
            <nav className="sidebar-nav">
              <button
                className={`sidebar-link${path === DASHBOARD_PATH ? ' active' : ''}`}
                type="button"
                onClick={() => navigate(DASHBOARD_PATH)}
              >
                Dashboard
              </button>
              <button
                className={`sidebar-link${isBooklistsView ? ' active' : ''}`}
                type="button"
                onClick={() => navigate(BOOKLISTS_PATH)}
              >
                Booklists
              </button>
              <button
                className={`sidebar-link${isProfileView ? ' active' : ''}`}
                type="button"
                onClick={() => navigate(publicProfilePath(profile?.username || profileUsername))}
                disabled={!profile?.username && !profileUsername}
              >
                Profile
              </button>
              {isAdmin && (
                <button
                  className={`sidebar-link${isAdminView ? ' active' : ''}`}
                  type="button"
                  onClick={() => navigate('/admin')}
                >
                  Admin
                </button>
              )}
            </nav>
            <div className="sidebar-section">
              <div className="sidebar-section-header">
                <span>Community</span>
              </div>
              <button
                className={`library-link${isFriendsView ? ' active' : ''}`}
                type="button"
                onClick={() => navigate('/friends')}
              >
                Friends
              </button>
              <button
                className={`library-link${isNotificationsView ? ' active' : ''}`}
                type="button"
                onClick={() => navigate('/notifications')}
              >
                Notifications
              </button>
            </div>
            <div className="sidebar-footer">
              <span className="meta">{profile?.username}</span>
              <button className="ghost" type="button" onClick={handleLogout}>
                Logout
              </button>
            </div>
          </aside>
          <section className="content">
            <header className="content-header">
              <div>
                <p className="label">
                  {isBookView
                    ? 'Book'
                  : isProfileView
                      ? 'Profile'
                      : isBooklistsView
                        ? 'Booklists'
                      : isFriendsView
                        ? 'Friends'
                        : isNotificationsView
                          ? 'Notifications'
                          : 'Dashboard'}
                </p>
                <h2>
                  {isBookView
                    ? bookTitle
                    : isProfileView
                      ? profileUsername
                      : isBooklistsView
                        ? 'Your booklists'
                      : isFriendsView
                        ? 'Your friends'
                        : isNotificationsView
                          ? 'Your notifications'
                          : `Welcome back, ${displayName}`}
                </h2>
              </div>
              <div className="content-actions">
                <label className="field search-field">
                  <span className="meta">Search</span>
                  <input
                    type="search"
                    placeholder="Search books, lists, or readers"
                    value={searchInput.value}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    aria-label="Search books"
                  />
                </label>
                {!isBookView && !isFriendsView && !isNotificationsView && !isBooklistsView && (
                  <button className="ghost" type="button" onClick={handleFindBooks}>
                    Refresh feed
                  </button>
                )}
              </div>
            </header>

            {isAdminView ? (
              <section className="panel stack">
                <header className="panel-header">
                  <div>
                    <p className="label">Admin</p>
                    <h3>Access denied</h3>
                  </div>
                </header>
                <p className="empty-state">You need the admin role to view analytics.</p>
              </section>
            ) : isNotificationsView ? (
              <section className="panel stack">
                <header className="panel-header">
                  <div>
                    <p className="label">Notifications</p>
                    <h3>Recent activity</h3>
                  </div>
                  <button className="ghost" type="button" onClick={fetchNotifications}>
                    Refresh
                  </button>
                </header>
                {notificationsState.error && (
                  <p className="empty-state">{notificationsState.error}</p>
                )}
                {notificationsState.loading ? (
                  <p className="empty-state">Loading notifications…</p>
                ) : notificationsState.items.length === 0 ? (
                  <p className="empty-state">No notifications yet.</p>
                ) : (
                  <ul className="queue-list">
                    {notificationsState.items.map((item) => (
                      <li key={item._id}>
                        <div>
                          <p className="title">
                            {item.type === 'booklist.updated'
                              ? `${item.actor || 'Someone'} updated a booklist`
                              : `${item.actor || 'Someone'} replied to your comment`}
                          </p>
                          <p className="meta">
                            {item.message || (item.type === 'booklist.updated' ? 'Booklist updated' : 'New reply')}
                          </p>
                        </div>
                        <span className="meta">{formatRefreshTime(item.created_at)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ) : isFriendsView ? (
              <section className="panel stack">
                <header className="panel-header">
                  <div>
                    <p className="label">Friends</p>
                    <h3>People you follow</h3>
                  </div>
                </header>
                <form className="form" onSubmit={handleAddFriend}>
                  <label className="field">
                    <span className="meta">Add friend</span>
                    <input
                      name="friend"
                      placeholder="Username"
                      value={friendForm.username}
                      onChange={handleFriendChange}
                      required
                    />
                  </label>
                  {friendsState.error && <p className="empty-state">{friendsState.error}</p>}
                  <button className="primary" type="submit">
                    Add friend
                  </button>
                </form>
                {friendsState.loading ? (
                  <p className="empty-state">Loading friends…</p>
                ) : friendsState.friends.length === 0 ? (
                  <p className="empty-state">No friends yet.</p>
                ) : (
                  <ul className="queue-list">
                    {friendsState.friends.map((friend) => (
                      <li key={friend.friendId || friend._id}>
                        <div>
                          <p className="title">{friend.friendId}</p>
                          <button
                            className="ghost small"
                            type="button"
                            onClick={() => navigate(publicProfilePath(friend.friendId))}
                          >
                            View profile
                          </button>
                        </div>
                        <button
                          className="ghost small"
                          type="button"
                          onClick={() => loadFriendBooklists(friend.friendId)}
                        >
                          Load booklists
                        </button>
                        {Array.isArray(friendBooklists[friend.friendId]) && (
                          <div className="friend-lists">
                            {friendBooklists[friend.friendId].length === 0 ? (
                              <p className="empty-state">No public lists.</p>
                            ) : (
                              <ul className="queue-list">
                                {friendBooklists[friend.friendId].map((list) => (
                                  <li key={list.id}>
                                    <div>
                                      <p className="title">{list.name}</p>
                                      <p className="meta">{list.description || 'No description'}</p>
                                    </div>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ) : isBookView ? (
              <section className="panel stack">
                <header className="panel-header">
                  <div>
                    <p className="label">Book</p>
                    <h3>{bookTitle}</h3>
                  </div>
                  <button className="ghost" type="button" onClick={() => navigate(DASHBOARD_PATH)}>
                    Back to dashboard
                  </button>
                </header>
                {bookState.loading ? (
                  <p className="empty-state">Loading book…</p>
                ) : bookState.error ? (
                  <p className="empty-state">{bookState.error}</p>
                ) : (
                  <>
                    {bookState.data?.reviews?.find((review) => review.coverUrl)?.coverUrl ? (
                      <div className="book-cover">
                        <img
                          src={bookState.data.reviews.find((review) => review.coverUrl).coverUrl}
                          alt={bookTitle}
                        />
                      </div>
                    ) : null}
                    <div className="book-actions">
                      <button className="ghost" type="button" onClick={handleMarkRead}>
                        Read book
                      </button>
                      {renderBooklistPicker(bookTitle)}
                    </div>
                    <p className="book-description">
                      Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed non risus. Suspendisse
                      lectus tortor, dignissim sit amet, adipiscing nec, ultricies sed, dolor. Cras
                      elementum ultrices diam. Maecenas ligula massa, varius a, semper congue, euismod non,
                      mi.
                    </p>
                    <form className="form" onSubmit={handleBookReviewSubmit}>
                      <label className="field">
                        <span className="meta">Your rating</span>
                        <div className="star-rating">
                          {[1, 2, 3, 4, 5].map((value) => (
                            <button
                              key={value}
                              type="button"
                              className={`star ${Number(bookReviewForm.rating) >= value ? 'selected' : ''}`}
                              onClick={() => handleBookRating(value)}
                              aria-label={`Rate ${value} star`}
                            >
                              ★
                            </button>
                          ))}
                        </div>
                      </label>
                      <label className="field">
                        <span className="meta">Your comment</span>
                        <textarea
                          name="review"
                          rows={4}
                          value={bookReviewForm.review}
                          onChange={handleBookReviewChange}
                          required
                        />
                      </label>
                      <label className="field">
                        <span className="meta">Genre</span>
                        <input
                          name="genre"
                          value={bookReviewForm.genre}
                          onChange={handleBookReviewChange}
                          required
                        />
                      </label>
                      <label className="field">
                        <span className="meta">Status</span>
                        <select
                          name="status"
                          value={bookReviewForm.status}
                          onChange={handleBookReviewChange}
                        >
                          <option value="review">Reviewed</option>
                          <option value="finished">Finished</option>
                          <option value="currently_reading">Currently reading</option>
                          <option value="want_to_read">Want to read</option>
                        </select>
                      </label>
                      <label className="field">
                        <span className="meta">Cover URL</span>
                        <input
                          name="coverUrl"
                          value={bookReviewForm.coverUrl}
                          onChange={handleBookReviewChange}
                          placeholder="https://..."
                        />
                      </label>
                      {bookReviewState.error && <p className="empty-state">{bookReviewState.error}</p>}
                      {bookReviewState.success && <p className="empty-state">Review added.</p>}
                      <button className="primary" type="submit" disabled={bookReviewState.loading}>
                        {bookReviewState.loading ? 'Saving...' : 'Post review'}
                      </button>
                    </form>
                    <div className="book-reviews">
                      <p className="label">Community reviews</p>
                      {Array.isArray(bookState.data?.reviews) && bookState.data.reviews.length > 0 ? (
                        <ul className="queue-list">
                          {bookState.data.reviews.map((review) => (
                            <li key={review.id || review._id}>
                              <div>
                                <p className="title">{review.user}</p>
                                <div className="meta">
                                  {typeof review.rating === 'number'
                                    ? renderStars(review.rating)
                                    : 'No rating'}
                                </div>
                                <p className="meta">{review.review}</p>
                                <div className="comment-form">
                                  <input
                                    type="text"
                                    placeholder="Add a comment"
                                    value={commentDrafts[review.id || review._id] || ''}
                                    onChange={(event) =>
                                      handleCommentChange(review.id || review._id, event.target.value)
                                    }
                                  />
                                  <button
                                    className="ghost small"
                                    type="button"
                                    onClick={() => handleCommentSubmit(review.id || review._id)}
                                    disabled={commentState.loading}
                                  >
                                    Comment
                                  </button>
                                </div>
                                {commentState.error && <p className="empty-state">{commentState.error}</p>}
                                {Array.isArray(review.comments) && review.comments.length > 0 && (
                                  <ul className="comment-list">
                                    {review.comments.map((comment) => (
                                      <li key={comment.id}>
                                        <p className="detail-text">
                                          <strong>{comment.user}:</strong> {comment.message}
                                        </p>
                                        <span className="meta">
                                          {formatRefreshTime(comment.created_at)}
                                        </span>
                                        {Array.isArray(comment.replies) && comment.replies.length > 0 && (
                                          <ul className="comment-list replies">
                                            {comment.replies.map((reply) => (
                                              <li key={reply.id}>
                                                <p className="detail-text">
                                                  <strong>{reply.user}:</strong> {reply.message}
                                                </p>
                                                <span className="meta">
                                                  {formatRefreshTime(reply.created_at)}
                                                </span>
                                              </li>
                                            ))}
                                          </ul>
                                        )}
                                        <div className="comment-form">
                                          <input
                                            type="text"
                                            placeholder="Reply to comment"
                                            value={replyDrafts[comment.id] || ''}
                                            onChange={(event) =>
                                              handleReplyChange(comment.id, event.target.value)
                                            }
                                          />
                                          <button
                                            className="ghost small"
                                            type="button"
                                            onClick={() =>
                                              handleReplySubmit(review.id || review._id, comment.id)
                                            }
                                            disabled={replyState.loading}
                                          >
                                            Reply
                                          </button>
                                        </div>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                              <span className="meta">{formatRefreshTime(review.created_at)}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="empty-state">No reviews yet. Be the first.</p>
                      )}
                    </div>
                  </>
                )}
              </section>
            ) : isProfileView ? (
              <section className="panel stack">
                <header className="panel-header">
                  <div>
                    <p className="label">Profile</p>
                    <h3>{publicDisplayName(currentProfile?.data, profileUsername)}</h3>
                  </div>
                  {currentProfile?.data?.displayName && (
                    <div className="meta">@{currentProfile.data.username}</div>
                  )}
                </header>
                {!currentProfile ? (
                  <p className="empty-state">Loading profile…</p>
                ) : currentProfile.error ? (
                  <p className="empty-state" role="alert">{currentProfile.error}</p>
                ) : (
                  <>
                    {currentProfile.data?.imageUrl ? (
                      <div className="profile-image">
                        <img
                          src={currentProfile.data.imageUrl}
                          alt={currentProfile.data.username}
                          referrerPolicy="no-referrer"
                        />
                      </div>
                    ) : (
                      <div className="profile-image placeholder">
                        <span>{initials(publicDisplayName(currentProfile.data, profileUsername))}</span>
                      </div>
                    )}
                    <div className="pill-row">
                      <span className="pill">{publicLists.length} public lists</span>
                      <span className="pill">Followers: 0</span>
                      <span className="pill">Following: 0</span>
                    </div>
                    {profileBooklists.username === profileUsername && profileBooklists.error && (
                      <p className="empty-state" role="alert">{profileBooklists.error}</p>
                    )}
                    {publicLists.length > 0 && (
                      <ul className="queue-list">
                        {publicLists.map((list) => (
                          <li key={list.id}>
                            <div>
                              <p className="title">{list.name}</p>
                              <button
                                className="ghost small"
                                type="button"
                                aria-expanded={publicBooklistId === list.id}
                                onClick={() => setPublicBooklistId(
                                  publicBooklistId === list.id ? '' : list.id,
                                )}
                              >
                                {publicBooklistId === list.id ? 'Hide books' : 'View books'}
                              </button>
                              {activePublicBooklist?.id === list.id && renderBooklistItems(list, false)}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    {isOwnProfile && (
                      <div className="profile-image-form">
                        <label className="field">
                          <span className="meta">Profile image URL</span>
                          <input
                            name="profileImage"
                            value={profileImageForm}
                            onChange={handleProfileImageChange}
                            placeholder="https://..."
                          />
                        </label>
                        {profileImageState.error && <p className="empty-state">{profileImageState.error}</p>}
                        {profileImageState.success && (
                          <p className="empty-state">Profile image updated.</p>
                        )}
                        <button
                          className="primary"
                          type="button"
                          onClick={handleProfileImageSave}
                          disabled={profileImageState.loading}
                        >
                          {profileImageState.loading ? 'Saving...' : 'Save image'}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>
            ) : isBooklistsView ? (
              <>
                <section className="hero-card">
                  <div>
                    <p className="label">Your library</p>
                    <h3>Build separate booklists for every mood.</h3>
                    <p className="meta">
                      Create lists, browse what is already inside them, and use the `+` button on any book to
                      file it where it belongs.
                    </p>
                    <div className="actions">
                      <button
                        className="cta"
                        type="button"
                        disabled={Boolean(booklistCollectionError)}
                        onClick={() => {
                          setBooklistForm(EMPTY_BOOKLIST_FORM);
                          setBooklistCreateState({ loading: false, error: '' });
                          setShowBooklistForm(true);
                        }}
                      >
                        Create a booklist
                      </button>
                      <button className="ghost" type="button" onClick={() => navigate(DASHBOARD_PATH)}>
                        Back to dashboard
                      </button>
                    </div>
                  </div>
                  <div className="hero-metrics">
                    <div>
                      <p className="label">Booklists</p>
                      <h4>{booklists.length}</h4>
                      <p className="meta">Curated collections</p>
                    </div>
                    <div>
                      <p className="label">Active list</p>
                      <h4>{activeBooklist?.name || 'None yet'}</h4>
                      <p className="meta">{activeBooklist?.totalItems ?? 0} saved books</p>
                    </div>
                  </div>
                </section>

                {showBooklistForm && (
                  <section className="panel stack">
                    <header className="panel-header">
                      <div>
                        <p className="label">New list</p>
                        <h3>Create a booklist</h3>
                      </div>
                      <button className="ghost" type="button" onClick={() => setShowBooklistForm(false)}>
                        Close
                      </button>
                    </header>
                    <form className="form" onSubmit={handleCreateBooklist}>
                      <label className="field">
                        <span className="meta">Name</span>
                        <input
                          name="name"
                          value={booklistForm.name}
                          onChange={handleBooklistChange}
                          required
                        />
                      </label>
                      <label className="field">
                        <span className="meta">Description</span>
                        <input
                          name="description"
                          value={booklistForm.description}
                          onChange={handleBooklistChange}
                        />
                      </label>
                      <label className="field">
                        <span className="meta">Visibility</span>
                        <select
                          name="visibility"
                          value={booklistForm.visibility}
                          onChange={handleBooklistChange}
                        >
                          <option value="private">Private</option>
                          <option value="public">Public</option>
                          <option value="unlisted">Unlisted</option>
                        </select>
                      </label>
                      {booklistForm.visibility === 'unlisted' && (
                        <p className="meta">Only you can open this list until sharing links are available.</p>
                      )}
                      {booklistCreateState.error && (
                        <p className="empty-state" role="alert">{booklistCreateState.error}</p>
                      )}
                      <button className="primary" type="submit" disabled={booklistCreateState.loading}>
                        {booklistCreateState.loading ? 'Creating…' : 'Create booklist'}
                      </button>
                    </form>
                  </section>
                )}

                <section className="booklists-layout">
                  <section className="panel stack">
                    <header className="panel-header">
                      <div>
                        <p className="label">Collections</p>
                        <h3>Your booklists</h3>
                      </div>
                    </header>
                    <p className="meta">Older lists with unverified ownership are temporarily unavailable.</p>
                    {booklistCollectionError ? (
                      <p className="empty-state" role="alert">{booklistCollectionError}</p>
                    ) : booklists.length === 0 ? (
                      <p className="empty-state">No booklists yet.</p>
                    ) : (
                      <ul className="library-list">
                        {booklists.map((list) => (
                          <li key={list.id} className="library-row">
                            <button
                              className={`library-link${activeBooklist?.id === list.id ? ' active' : ''}`}
                              type="button"
                              onClick={() => setActiveBooklistId(list.id)}
                            >
                              <span>{list.name}</span>
                              <span className="meta">{list.totalItems ?? 0}</span>
                            </button>
                            <button
                              className="ghost small danger"
                              type="button"
                              onClick={() => handleDeleteBooklist(list.id)}
                              disabled={booklistDeleteState.loading}
                            >
                              Delete
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    {booklistDeleteState.error && (
                      <p className="empty-state">{booklistDeleteState.error}</p>
                    )}
                  </section>

                  <section className="panel stack">
                    <header className="panel-header">
                      <div>
                        <p className="label">Selected list</p>
                        <h3>{activeBooklist?.name || 'Select a list'}</h3>
                      </div>
                      <div className="panel-actions">
                        <span className="meta">{activeBooklist?.visibility || '—'}</span>
                      </div>
                    </header>
                    {activeBooklist?.description && (
                      <p className="meta">{activeBooklist.description}</p>
                    )}
                    {activeBooklist?.visibility === 'unlisted' && (
                      <p className="meta">Only you can open this list until sharing links are available.</p>
                    )}
                    {renderBooklistItems(activeBooklist, true)}
                    {booklistActionState.error && (
                      <p className="empty-state">{booklistActionState.error}</p>
                    )}
                  </section>
                </section>
              </>
            ) : (
              <>
                <section className="hero-card">
                  <div>
                    <p className="label">For you</p>
                    <h3>Your listening queue, but for books.</h3>
                    <div className="actions">
                      <button className="cta" type="button" onClick={() => navigate(BOOKLISTS_PATH)}>
                        Open booklists
                      </button>
                      <button
                        className="ghost"
                        type="button"
                        disabled={!profile?.username}
                        onClick={() => navigate(publicProfilePath(profile.username))}
                      >
                        View profile
                      </button>
                    </div>
                  </div>
                  <div className="hero-metrics">
                    <div>
                      <p className="label">Booklists</p>
                      <h4>{booklists.length}</h4>
                      <p className="meta">Curated collections</p>
                    </div>
                  </div>
                </section>

                {normalizedQuery && (
                  <section className="panel stack">
                    <header className="panel-header">
                      <div>
                        <p className="label">Search</p>
                        <h3>Results for "{searchQuery}"</h3>
                      </div>
                    </header>
                    <div className="search-results">
                      <div>
                        <p className="detail-label">Books</p>
                        {filteredBooks.length === 0 ? (
                          <p className="empty-state">No matching books.</p>
                        ) : (
                          <ul className="queue-list">
                            {filteredBooks.map((book) => (
                              <li key={book}>
                                <div>
                                  <p className="title">{book}</p>
                                </div>
                                <button
                                  className="ghost small"
                                  type="button"
                                  onClick={() => navigate(`/book/${encodeURIComponent(book)}`)}
                                >
                                  View
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div>
                        <p className="detail-label">Booklists</p>
                        {booklistSearch.loading ? (
                          <p className="empty-state">Searching booklists…</p>
                        ) : booklistSearch.error ? (
                          <p className="empty-state" role="alert">{booklistSearch.error}</p>
                        ) : booklistSearch.items.length === 0 ? (
                          <p className="empty-state">No public lists found.</p>
                        ) : (
                          <ul className="queue-list">
                            {booklistSearch.items.map((list) => (
                              <li key={list.id}>
                                <div>
                                  <p className="title">{list.name}</p>
                                  <p className="meta">{list.description || 'No description'}</p>
                                </div>
                                {list.ownerUsername && (
                                  <button
                                    className="ghost small"
                                    type="button"
                                    onClick={() => navigate(publicProfilePath(list.ownerUsername))}
                                  >
                                    {list.ownerUsername}
                                  </button>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div>
                        <p className="detail-label">Readers</p>
                        {readerSearch.loading ? (
                          <p className="empty-state">Searching readers…</p>
                        ) : readerSearch.error ? (
                          <p className="empty-state" role="alert">{readerSearch.error}</p>
                        ) : readerSearch.items.length === 0 ? (
                          <p className="empty-state">No matching readers.</p>
                        ) : (
                          <ul className="queue-list">
                            {readerSearch.items.map((user) => (
                              <li key={user.username}>
                                <div>
                                  <p className="title">{publicDisplayName(user)}</p>
                                  {user.displayName && <p className="meta">@{user.username}</p>}
                                </div>
                                <button
                                  className="ghost small"
                                  type="button"
                                  onClick={() => navigate(publicProfilePath(user.username))}
                                >
                                  View
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </section>
                )}

                <section className="panel stack">
                  <header className="panel-header">
                    <div>
                      <p className="label">{feedLabel}</p>
                      <h3>{feedHeadline}</h3>
                    </div>
                  </header>
                  {authError && <p className="empty-state">{authError}</p>}
                  {feed.length === 0 ? (
                    <p className="empty-state">No reviews yet.</p>
                  ) : filteredFeed.length === 0 ? (
                    <p className="empty-state">No matches. Clear the search to see all books.</p>
                  ) : (
                    <ul className="feed-list books-list feed-list-clickable">
                      {filteredFeed.map((item) => {
                        const itemKey = keyFor(item);
                        const isExpanded = expandedItems.has(itemKey);
                        const description = getBookDescription(item);
                        const bookUrl = item.book ? `/book/${encodeURIComponent(item.book)}` : '';
                        return (
                          <li
                            key={itemKey}
                            className={`feed-item${isExpanded ? ' expanded' : ''}`}
                            role="button"
                            tabIndex={0}
                            aria-expanded={isExpanded}
                            onClick={() => toggleExpandedItem(itemKey)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                toggleExpandedItem(itemKey);
                              }
                            }}
                          >
                            {item.coverUrl ? (
                              <div className="cover-thumb" aria-hidden="true">
                                <img
                                  src={item.coverUrl}
                                  alt={item.book}
                                  loading="lazy"
                                  onError={() => handleImageError(itemKey)}
                                />
                              </div>
                            ) : (
                              <div className="avatar" aria-hidden="true">
                                {initials(item.user)}
                              </div>
                            )}
                            <div>
                              <p className="title">
                                {bookUrl ? (
                                  <a
                                    className="link-button"
                                    href={bookUrl}
                                    onClick={(event) => {
                                      event.preventDefault();
                                      event.stopPropagation();
                                      navigate(bookUrl);
                                    }}
                                  >
                                    {item.book}
                                  </a>
                                ) : (
                                  <span>{item.book}</span>
                                )}
                              </p>
                              <div className="tags">
                                {item.user && <span className="tag">{item.user}</span>}
                                {item.status && <span className="tag muted">{item.status}</span>}
                                {typeof item.rating === 'number' && (
                                  <span className="tag muted">{renderStars(item.rating)}</span>
                                )}
                              </div>
                              <div className="book-details">
                                {item.review && (
                                  <div>
                                    <p className="detail-label">Review</p>
                                    <p className="detail-text">{item.review}</p>
                                  </div>
                                )}
                                <div className="button-row">
                                  {renderBooklistPicker(item.book)}
                                </div>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </>
            )}
          </section>
        </main>
      )}
    </div>
  );
};

export default App;
