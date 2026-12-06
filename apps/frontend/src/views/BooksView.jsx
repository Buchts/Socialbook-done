import { useEffect, useRef, useState } from 'react';
import BookCover from '../components/BookCover';
import Icon from '../components/Icon';
import { Alert, Card, EmptyState } from '../components/ui';
import { apiUrl } from '../lib/api';

const PAGE_SIZE = 24;
const SORTS = [
  { value: 'popular', label: 'Most reviewed' },
  { value: 'rating', label: 'Highest rated' },
  { value: 'recent', label: 'Recently active' },
  { value: 'title', label: 'Title A–Z' },
];

const bookPath = (title) => `/book/${encodeURIComponent(title)}`;

const useDebounced = (value, delay = 300) => {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
};

const BookCard = ({ book, navigate }) => (
  <li>
    <a
      className="book-card"
      href={bookPath(book.title)}
      onClick={(event) => {
        event.preventDefault();
        navigate(bookPath(book.title));
      }}
    >
      <BookCover title={book.title} author={book.author} src={book.coverUrl || undefined} size="fill" />
      <span className="book-card-title">{book.title}</span>
      <span className="book-card-meta">
        {typeof book.avgRating === 'number' ? (
          <>
            <span className="book-card-rating">★ {book.avgRating.toFixed(1)}</span>
            <span>
              {book.reviewCount} review{book.reviewCount === 1 ? '' : 's'}
            </span>
          </>
        ) : (
          <span>{book.author || 'Not reviewed yet'}</span>
        )}
      </span>
    </a>
  </li>
);

const SkeletonGrid = ({ count = 12 }) => (
  <ul className="book-grid" aria-hidden="true">
    {Array.from({ length: count }, (_, index) => (
      <li key={index}>
        <div className="book-card is-skeleton">
          <span className="cover cover-fill skeleton" />
          <span className="skeleton skeleton-line" />
          <span className="skeleton skeleton-line short" />
        </div>
      </li>
    ))}
  </ul>
);

/** Books from Open Library that nobody on Socialbook has reviewed yet. */
const OpenLibraryResults = ({ query, exclude, navigate }) => {
  const [state, setState] = useState({ loading: true, books: [] });

  useEffect(() => {
    let active = true;
    setState({ loading: true, books: [] });
    const params = new URLSearchParams({ q: query, limit: '18', fields: 'title,author_name,cover_i' });
    fetch(`https://openlibrary.org/search.json?${params}`)
      .then((response) => (response.ok ? response.json() : { docs: [] }))
      .then((data) => {
        if (!active) return;
        const seen = new Set(exclude.map((title) => title.toLowerCase()));
        const books = [];
        for (const doc of data.docs || []) {
          const key = doc.title?.toLowerCase();
          if (!doc.title || !doc.cover_i || seen.has(key)) continue;
          seen.add(key);
          books.push({
            title: doc.title,
            author: doc.author_name?.[0],
            coverUrl: `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`,
          });
          if (books.length === 12) break;
        }
        setState({ loading: false, books });
      })
      .catch(() => active && setState({ loading: false, books: [] }));
    return () => {
      active = false;
    };
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state.loading && state.books.length === 0) return null;

  return (
    <section className="page-stack-section">
      <div className="section-head">
        <h2 className="section-title">Not on Socialbook yet</h2>
        <span className="muted small">From Open Library. Open one to write the first review.</span>
      </div>
      {state.loading ? (
        <SkeletonGrid count={6} />
      ) : (
        <ul className="book-grid">
          {state.books.map((book) => (
            <BookCard key={`${book.title}-${book.author}`} book={book} navigate={navigate} />
          ))}
        </ul>
      )}
    </section>
  );
};

const BooksView = ({ navigate }) => {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('popular');
  const [genre, setGenre] = useState('');
  const [state, setState] = useState({ loading: true, error: '', books: [], total: 0, hasMore: false, page: 1 });
  const [genres, setGenres] = useState([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const debouncedQuery = useDebounced(query.trim());
  const requestId = useRef(0);

  const load = async (page) => {
    const params = new URLSearchParams({ sort, page: String(page), limit: String(PAGE_SIZE) });
    if (debouncedQuery) params.set('search', debouncedQuery);
    if (genre) params.set('genre', genre);
    const response = await fetch(apiUrl(`/books?${params}`));
    if (!response.ok) throw new Error('Could not load books. Please try again.');
    return response.json();
  };

  useEffect(() => {
    const id = ++requestId.current;
    setState((prev) => ({ ...prev, loading: true, error: '' }));
    load(1)
      .then((data) => {
        if (id !== requestId.current) return;
        setState({
          loading: false,
          error: '',
          books: data.books || [],
          total: data.total || 0,
          hasMore: Boolean(data.hasMore),
          page: 1,
        });
        if (!debouncedQuery && !genre && Array.isArray(data.genres)) setGenres(data.genres);
      })
      .catch((err) => id === requestId.current && setState((prev) => ({ ...prev, loading: false, error: err.message })));
  }, [debouncedQuery, sort, genre]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const data = await load(state.page + 1);
      setState((prev) => ({
        ...prev,
        books: [...prev.books, ...(data.books || [])],
        hasMore: Boolean(data.hasMore),
        page: prev.page + 1,
      }));
    } catch (err) {
      setState((prev) => ({ ...prev, error: err.message }));
    } finally {
      setLoadingMore(false);
    }
  };

  const filtered = Boolean(debouncedQuery || genre);

  return (
    <div className="page-stack">
      <div className="library-toolbar">
        <div className="input-icon library-search">
          <Icon name="search" size={16} />
          <input
            className="input"
            type="search"
            placeholder="Search by title"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Search books by title"
            autoFocus
          />
        </div>
        <select className="input library-sort" value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Sort books">
          {SORTS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {genres.length > 0 && (
        <div className="chip-row" role="group" aria-label="Filter by genre">
          <button className={`chip chip-button${genre ? '' : ' is-active'}`} type="button" onClick={() => setGenre('')}>
            All genres
          </button>
          {genres.map((name) => (
            <button
              key={name}
              className={`chip chip-button${genre === name ? ' is-active' : ''}`}
              type="button"
              onClick={() => setGenre(genre === name ? '' : name)}
            >
              {name}
            </button>
          ))}
        </div>
      )}

      <Alert>{state.error}</Alert>

      <section>
        {!state.loading && (
          <p className="muted small library-count">
            {state.total} book{state.total === 1 ? '' : 's'}
            {filtered ? ' found' : ' on Socialbook'}
          </p>
        )}
        {state.loading ? (
          <SkeletonGrid />
        ) : state.books.length === 0 ? (
          <Card>
            <EmptyState icon="search" title={filtered ? 'No books match' : 'No books yet'}>
              {filtered ? 'Try another title or genre.' : 'Books appear here once readers review them.'}
            </EmptyState>
          </Card>
        ) : (
          <ul className="book-grid">
            {state.books.map((book) => (
              <BookCard key={book.title} book={book} navigate={navigate} />
            ))}
          </ul>
        )}
        {state.hasMore && !state.loading && (
          <div className="library-more">
            <button className="btn btn-secondary" type="button" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? 'Loading…' : 'Load more books'}
            </button>
          </div>
        )}
      </section>

      {debouncedQuery.length >= 2 && !state.loading && !state.hasMore && (
        <OpenLibraryResults query={debouncedQuery} exclude={state.books.map((book) => book.title)} navigate={navigate} />
      )}
    </div>
  );
};

export default BooksView;
