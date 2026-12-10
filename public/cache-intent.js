const legacyScope = 'groovebox.state.v1';
const restoreScope = /^groovebox\.state\.restore\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const prefix = 'groovebox.cache-intent.v1:';

export class CacheIntentError extends Error {
  constructor(code, cause) {
    super(code, cause === undefined ? undefined : { cause });
    this.name = 'CacheIntentError';
    this.code = code;
  }
}

export function cacheIntentKey(scope) {
  if (scope !== legacyScope && (typeof scope !== 'string' || !restoreScope.test(scope))) {
    throw new CacheIntentError('cache-intent-scope');
  }
  return prefix + scope;
}

const ids = value => [...new Set(Array.isArray(value) ? value.filter(id => typeof id === 'string' && id.length > 0) : [])];
export function normalizeCacheIntent(value) {
  return { cachedPlaylistIds: ids(value?.cachedPlaylistIds), cacheExclusions: ids(value?.cacheExclusions) };
}

export function readCacheIntent(scope, storage) {
  const key = cacheIntentKey(scope);
  let raw;
  try {
    storage ??= globalThis.localStorage;
    raw = storage.getItem(key);
  } catch (cause) { throw new CacheIntentError('cache-intent-storage', cause); }
  if (raw === null) return undefined;
  try {
    if (typeof raw !== 'string') throw new Error('Cache intent is not text');
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !['cachedPlaylistIds', 'cacheExclusions'].every(field => Array.isArray(value[field]) &&
        value[field].every(id => typeof id === 'string' && id.length > 0))) throw new Error('Invalid cache intent');
    return normalizeCacheIntent(value);
  } catch (cause) { throw new CacheIntentError('cache-intent-invalid', cause); }
}

export function writeCacheIntent(scope, intent, storage) {
  const key = cacheIntentKey(scope);
  const value = normalizeCacheIntent(intent);
  // A single setItem atomically publishes both fields. Ordinary playback state
  // writes use a different key and cannot restore stale automatic-cache intent.
  try {
    storage ??= globalThis.localStorage;
    storage.setItem(key, JSON.stringify(value));
  } catch (cause) { throw new CacheIntentError('cache-intent-storage', cause); }
  return value;
}
