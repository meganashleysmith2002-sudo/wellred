// Live reading stats for Meg and Kaitlyn, pulled from their public Fable profiles.
// GET /api/taste -> { year, updated, people: [{ key, name, url, books, goal, avg, genres, authors, fiveStars, months, bestStreak }] }
// Cached at the edge for 6 hours, so Fable is asked at most a few times a day.
const PEOPLE = [
  { key: 'meg', name: 'Meg', id: 'cc7130f6-e4fe-4c0e-b098-0b05b502bff0', url: 'https://fable.co/fabler/megan-smith-474418166728' },
  { key: 'kait', name: 'Kaitlyn', id: '4e501a19-8883-4ba9-af5c-fa514c620645', url: 'https://fable.co/fabler/kait-182618409330' },
];

const pick = (y, p) => {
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

export default async function handler(req, res) {
  const year = new Date().getFullYear();
  try {
    const people = await Promise.all(
      PEOPLE.map(async (p) => {
        const r = await fetch('https://api.fable.co/api/users/' + p.id + '/stats/', {
          headers: { Accept: 'application/json' },
        });
        if (!r.ok) throw new Error('fable ' + r.status);
        const list = await r.json();
        const y = list.find((x) => x.year === year) || list.sort((a, b) => b.year - a.year)[0];
        return { ...pick(y, p), year: y.year };
      }),
    );
    res.setHeader('Cache-Control', 's-maxage=21600, stale-while-revalidate=86400');
    return res.status(200).json({ year: people[0].year, updated: new Date().toISOString(), people });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: 'fable unavailable' });
  }
}
