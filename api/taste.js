// Live reading stats for Meg and Kaitlyn, pulled from their public Fable profiles.
// GET /api/taste -> { year, updated, people: [{ key, name, url, pic, books, goal, avg, genres, allGenres, allTotal,
//                     authors, topRated, fiveStars, months, bestStreak }] }
// Cached at the edge for 6 hours, so Fable is asked at most a few times a day.
const PEOPLE = [
  { key: 'meg', name: 'Meg', id: 'cc7130f6-e4fe-4c0e-b098-0b05b502bff0', url: 'https://fable.co/fabler/megan-smith-474418166728' },
  { key: 'kait', name: 'Kaitlyn', id: '4e501a19-8883-4ba9-af5c-fa514c620645', url: 'https://fable.co/fabler/kait-182618409330' },
];
const API = 'https://api.fable.co/api/users/';

const getJSON = async (url) => {
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error('fable ' + r.status);
  return r.json();
};

// Fable titles come as "Title by Author, Translator". Split once on the first " by ".
const splitTitle = (t) => {
  const s = String(t || '');
  const i = s.indexOf(' by ');
  let title = i > 0 ? s.slice(0, i) : s;
  const m = title.match(/^(.*), (The|A|An)$/);
  if (m) title = m[2] + ' ' + m[1];
  const author = i > 0 ? s.slice(i + 4).split(',')[0].replace(/\s*\(.*$/, '').trim() : '';
  return { title, author };
};

// Fable book pages live at /book/<title-by-author slug>-<ISBN>; the ISBN is the cover's file name.
const bookUrl = (b, fallback) => {
  const isbn = ((b && b.cover_image_small) || '').match(/(\d{13}|\d{9}[\dX])\.(?:jpe?g|png|webp)/i);
  if (!isbn) return fallback;
  const slug = String((b && b.title) || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return 'https://fable.co/book/' + (slug ? slug + '-' : '') + isbn[1];
};

const pickYear = (y, p) => {
  const ratings = (y.ratings && y.ratings.results) || [];
  const five = (ratings.find((r) => Number(r.rating) === 5) || {}).books || [];
  const months = ((y.mom_books_read && y.mom_books_read.results) || []).map((m) => ({
    month: String(m.month || '').slice(0, 3),
    count: Number(m.count) || 0,
  }));
  return {
    key: p.key,
    name: p.name,
    url: p.url,
    pic: (y.user && (y.user.pic_resize || y.user.pic)) || null,
    books: (y.mom_books_read && y.mom_books_read.total_count) || 0,
    goal: (y.reading_goal && y.reading_goal.number_goal) || null,
    avg: (y.ratings && y.ratings.average) || null,
    genres: ((y.genres && y.genres.results) || []).slice(0, 5).map((g) => ({ name: g.name, count: g.count })),
    authors: ((y.authors && y.authors.results) || [])
      .filter((a) => !/Goldstein|Moser|translat/i.test(a.name || ''))
      .slice(0, 3)
      .map((a) => ({ name: a.name, count: a.count })),
    fiveStars: five.slice(0, 8).map((b) => ({ title: b.title, image: b.image })),
    months,
    bestStreak: (y.streaks && y.streaks.best_streak && y.streaks.best_streak.count) || 0,
  };
};

// All-time genres: Fable's per-year stats each list a top five, so add them up across every year.
const allTimeGenres = (list) => {
  const tally = new Map();
  let total = 0;
  for (const y of list) {
    total += (y.mom_books_read && y.mom_books_read.total_count) || 0;
    for (const g of (y.genres && y.genres.results) || []) tally.set(g.name, (tally.get(g.name) || 0) + (Number(g.count) || 0));
  }
  const genres = [...tally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, count]) => ({ name, count }));
  return { genres, total };
};

export default async function handler(req, res) {
  const year = new Date().getFullYear();
  try {
    const people = await Promise.all(
      PEOPLE.map(async (p) => {
        const [list, top] = await Promise.all([
          getJSON(API + p.id + '/stats/'),
          getJSON(API + p.id + '/top_rated_books?min=4').catch(() => []),
        ]);
        const sorted = [...list].sort((a, b) => b.year - a.year);
        const y = list.find((x) => x.year === year) || sorted[0];
        const all = allTimeGenres(list);
        const topRated = (Array.isArray(top) ? top : [])
          .map((t, i) => ({ i, rating: Number(t.view_user_rating) || 0, image: t.book && t.book.cover_image_small, url: bookUrl(t.book, p.url), ...splitTitle(t.book && t.book.title) }))
          .filter((t) => t.rating >= 4 && t.image)
          .sort((a, b) => b.rating - a.rating || a.i - b.i)
          .slice(0, 15)
          .map(({ i, ...t }) => t);
        return { ...pickYear(y, p), year: y.year, allGenres: all.genres, allTotal: all.total, years: list.length, topRated };
      }),
    );
    res.setHeader('Cache-Control', 's-maxage=21600, stale-while-revalidate=86400');
    return res.status(200).json({ year: people[0].year, updated: new Date().toISOString(), people });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: 'fable unavailable' });
  }
}
