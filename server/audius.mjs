import { audiusGenres, audiusTrackRecord, mandopopChart } from '../public/audius.js';

const listLifetime = 5 * 60_000;

export function createAudiusHandler({ fetchImpl = fetch, key = process.env.AUDIUS_API_KEY, enabled = process.env.AUDIUS_DISABLED !== '1' } = {}) {
  const lists = new Map();

  async function getList(genre) {
    const previous = lists.get(genre);
    if (previous?.pending) return previous.pending;
    if (previous?.expires > Date.now()) return previous.tracks;
    const mandopop = genre === mandopopChart;
    const url = new URL('https://api.audius.co/v1/tracks/' + (mandopop ? 'search' : 'trending'));
    url.search = new URLSearchParams(mandopop ? { app_name: 'Groovebox', query: 'mandopop', limit: '50' }
      : { app_name: 'Groovebox', time: 'week', limit: '20', ...(genre && { genre }) });
    const pending = Promise.resolve().then(async () => {
      try {
        const response = await fetchImpl(url, {
          headers: key ? { 'x-api-key': key } : undefined,
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error('Audius request failed');
        const { data } = await response.json();
        if (!Array.isArray(data)) throw new Error('Invalid Audius track list');
        const tracks = new Map();
        const artistCounts = new Map();
        for (const source of data) {
          if (typeof source?.id !== 'string' || source.is_streamable !== true ||
              source.stream_conditions || source.access?.stream === false) continue;
          const track = audiusTrackRecord({
            id: 'audius:' + source.id, provider: 'audius', title: source.title, artist: source.user?.name,
            duration: source.duration, permalink: source.permalink,
          });
          if (!track || tracks.has(track.id)) continue;
          if (mandopop) {
            const labels = [source.genre, source.tags, track.title].join(' ');
            const count = artistCounts.get(track.artist) ?? 0;
            if (!/\p{Script=Han}/u.test(track.title) || !/\bmandopop\b|华语流行|華語流行/i.test(labels) || count >= 3) continue;
            artistCounts.set(track.artist, count + 1);
          }
          tracks.set(track.id, track);
          if (tracks.size === 10) break;
        }
        const results = [...tracks.values()];
        lists.set(genre, { expires: Date.now() + listLifetime, tracks: results });
        return results;
      } catch (error) {
        lists.delete(genre);
        throw error;
      }
    });
    lists.set(genre, { pending });
    return pending;
  }

  return async (req, res, url) => {
    if (url.pathname !== '/api/audius/trending') return false;
    const send = (status, content) => res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    }).end(JSON.stringify(content));
    const genre = url.searchParams.get('genre') || '';
    if (req.method !== 'GET') res.writeHead(405, { Allow: 'GET' }).end();
    else if (!enabled) send(200, { enabled: false, tracks: [] });
    else if (genre && genre !== mandopopChart && !audiusGenres.includes(genre)) send(400, { error: 'Unsupported Audius genre.' });
    else {
      try { send(200, { enabled: true, tracks: await getList(genre) }); }
      catch { send(502, { error: 'Audius recommendations are unavailable.' }); }
    }
    return true;
  };
}
