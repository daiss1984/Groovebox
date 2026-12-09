import { radioCountryCode, radioLanguage, radioStation, radioStationId } from '../public/radio.js';

const mirrors = ['https://de1.api.radio-browser.info', 'https://de2.api.radio-browser.info'];
const lifetime = 5 * 60_000;

export function createRadioHandler({ fetchImpl = fetch, enabled = process.env.RADIO_BROWSER_DISABLED !== '1' } = {}) {
  const cache = new Map();

  async function request(path, params) {
    for (const mirror of mirrors) {
      const upstream = new URL('/json/' + path, mirror);
      upstream.search = new URLSearchParams(params);
      try {
        const response = await fetchImpl(upstream, {
          headers: { 'User-Agent': 'Groovebox/1.0' },
          redirect: 'error',
          signal: AbortSignal.timeout(4500),
        });
        if (!response.ok) throw new Error('Radio Browser request failed');
        return await response.json();
      } catch { /* try the next Radio Browser mirror */ }
    }
    throw new Error('Radio Browser is unavailable');
  }

  function cached(key, load) {
    const existing = cache.get(key);
    if (existing?.pending) return existing.pending;
    if (existing?.expires > Date.now()) return existing.data;
    const pending = load().then(data => {
      cache.delete(key);
      cache.set(key, { data, expires: Date.now() + lifetime });
      if (cache.size > 100) {
        const oldest = [...cache].find(([, entry]) => !entry.pending);
        if (oldest) cache.delete(oldest[0]);
      }
      return data;
    }, error => {
      cache.delete(key);
      throw error;
    });
    cache.set(key, { pending });
    return pending;
  }

  async function filters() {
    const [countryRecords, languageRecords] = await Promise.all([request('countries'), request('languages')]);
    const countries = [...new Set(countryRecords.filter(item => item.stationcount > 0)
      .map(item => item.iso_3166_1).filter(code => typeof code === 'string' && radioCountryCode.test(code)))];
    const languages = languageRecords.filter(item => item.stationcount > 0 && typeof item.name === 'string' && radioLanguage.test(item.name))
      .map(({ name, iso_639 }) => ({ name, code: typeof iso_639 === 'string' && /^[a-z]{2,3}$/.test(iso_639) ? iso_639 : '' }));
    return { countries, languages };
  }

  async function stations(country, language) {
    const records = await request('stations/search', {
      hidebroken: 'true', order: 'clickcount', reverse: 'true', limit: '100',
      ...(country && { countrycode: country }),
      ...(language && { language, languageExact: 'true' }),
    });
    const results = new Map();
    const seenStreams = new Set();
    for (const entry of records) {
      if (entry.hls !== 0 || entry.lastcheckok !== 1 || !/^(MP3|AAC\+?)$/i.test(entry.codec)) continue;
      const station = radioStation({
        uuid: entry.stationuuid, name: entry.name, src: entry.url_resolved,
        country: entry.countrycode, languages: typeof entry.language === 'string' ? entry.language.split(',') : [],
      });
      if (!station || results.has(station.uuid) || seenStreams.has(station.src)) continue;
      seenStreams.add(station.src);
      results.set(station.uuid, { uuid: station.uuid, name: station.title, src: station.src,
        country: station.country, languages: station.languages });
      if (results.size === 16) break;
    }
    return [...results.values()];
  }

  return async (req, res, url) => {
    const endpoint = url.pathname;
    if (!['/api/radio/filters', '/api/radio/stations', '/api/radio/listen'].includes(endpoint)) return false;
    const send = (status, body) => res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    }).end(JSON.stringify(body));
    const listen = endpoint.endsWith('/listen');
    const method = listen ? 'POST' : 'GET';
    if (req.method !== method) res.writeHead(405, { Allow: method }).end();
    else if (!enabled) send(200, { enabled: false });
    else {
      try {
        if (listen) {
          const uuid = url.searchParams.get('id') ?? '';
          if (!radioStationId.test(uuid)) send(400, { error: 'Invalid station.' });
          else {
            await request('url/' + uuid);
            res.writeHead(204).end();
          }
        } else if (endpoint.endsWith('/filters')) {
          send(200, await cached('filters', filters));
        } else {
          const country = url.searchParams.get('country') ?? '';
          const language = url.searchParams.get('language') ?? '';
          if ((country && !radioCountryCode.test(country)) || (language && !radioLanguage.test(language))) {
            send(400, { error: 'Invalid radio filters.' });
          } else {
            const key = JSON.stringify([country, language]);
            send(200, { stations: await cached(key, () => stations(country, language)) });
          }
        }
      } catch { send(502, { error: 'Radio Browser is unavailable.' }); }
    }
    return true;
  };
}
