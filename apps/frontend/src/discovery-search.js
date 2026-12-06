const readerErrors = new Map([
  [400, 'Enter a valid reader username to search.'],
  [401, 'Sign in again to search for readers.'],
  [403, 'Your account does not have permission to search for readers.'],
  [502, 'Reader search could not get a response from the identity service.'],
  [503, 'Reader search is temporarily unavailable. Try again shortly.'],
]);

export function getSearchBranch(results, key, branch) {
  return (results?.key === key && results[branch]) || { loading: true, items: [] };
}

export function startDiscoverySearch({
  query,
  session,
  currentSession,
  loadBooklists,
  loadReaders,
  publish,
  delay = 300,
}) {
  if (!query.trim()) return;

  const controller = new AbortController();
  const { signal } = controller;
  const isCurrentSession = () => currentSession() === session;

  const run = async (branch, load) => {
    try {
      const data = await load(query, signal);
      if (!Array.isArray(data?.[branch])) throw new Error('Invalid search response');
      if (!signal.aborted && isCurrentSession()) {
        publish(branch, { loading: false, items: data[branch] });
      }
    } catch (error) {
      if (signal.aborted || !isCurrentSession()) return;
      const message = branch === 'users'
        ? readerErrors.get(error?.status) || 'Unable to search for readers.'
        : 'Unable to search public booklists.';
      publish(branch, { loading: false, items: [], error: message });
    }
  };

  const timer = setTimeout(() => {
    if (!isCurrentSession()) return;
    run('booklists', loadBooklists);
    run('users', loadReaders);
  }, delay);

  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}

export function publicDisplayName(profile, fallback = '') {
  return profile?.displayName || profile?.username || fallback;
}

export function publicProfilePath(username) {
  return `/profile/${encodeURIComponent(username)}`;
}
