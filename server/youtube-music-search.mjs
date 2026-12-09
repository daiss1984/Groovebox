const cacheLifetime = 15 * 60_000;
const retryDelay = 60_000;
const videoId = /^[\w-]{11}$/;

export function createYouTubeMusicSearch({ fetchImpl, key, trustedChannels, excludeTitle }) {
  const cache = new Map();
  const pending = new Map();
  let retryAt = 0;

  async function request(resource, params) {
    const url = new URL('https://www.googleapis.com/youtube/v3/' + resource);
    url.search = new URLSearchParams(params);
    const response = await fetchImpl(url, {
      headers: { 'x-goog-api-key': key },
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) {
      if ([401, 403, 429].includes(response.status)) retryAt = Date.now() + retryDelay;
      throw new Error('YouTube catalog search is unavailable');
    }
    const { items } = await response.json();
    if (!Array.isArray(items)) throw new Error('Invalid YouTube response');
    return items;
  }

  async function queryVideos(query) {
    const hits = await request('search', {
      part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true', videoSyndicated: 'true',
      relevanceLanguage: 'zh', order: 'relevance', maxResults: '50', q: query, fields: 'items(id(videoId))',
    });
    const ids = [...new Set(hits.map(item => item?.id?.videoId)
      .filter(id => typeof id === 'string' && videoId.test(id)))].slice(0, 50);
    if (!ids.length) return [];
    const items = await request('videos', {
      part: 'snippet,contentDetails,status', id: ids.join(','),
      fields: 'items(id,snippet(title,channelId,channelTitle,categoryId,defaultAudioLanguage,liveBroadcastContent),contentDetails(licensedContent),status(embeddable,privacyStatus))',
    });
    const videos = new Map(items.filter(Boolean).map(video => [video.id, video]));
    return ids.flatMap(id => {
      const { snippet, status, contentDetails } = videos.get(id) ?? {};
      if (status?.embeddable !== true || status.privacyStatus !== 'public' ||
          snippet?.categoryId !== '10' || snippet.liveBroadcastContent !== 'none') return [];
      const { title, channelTitle, channelId, defaultAudioLanguage } = snippet;
      if (typeof title !== 'string' || !title.trim() || excludeTitle.test(title) ||
          typeof channelTitle !== 'string' || !channelTitle.trim()) return [];
      const chineseAudio = /^(?:zh|cmn|yue)(?:-|$)/i.test(defaultAudioLanguage ?? '');
      const chineseTitle = /\p{Script=Han}/u.test(title) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(title);
      const taggedOtherLanguage = defaultAudioLanguage && defaultAudioLanguage !== 'und';
      if (!chineseAudio && (taggedOtherLanguage || !chineseTitle)) return [];
      if (!trustedChannels.has(channelId) && contentDetails?.licensedContent !== true) return [];
      return [{ id, title: title.trim().slice(0, 240), artist: '', channel: channelTitle.trim().slice(0, 120) }];
    });
  }

  return async query => {
    const cached = cache.get(query);
    if (cached?.expires > Date.now()) return cached.songs;
    if (pending.has(query)) return pending.get(query);
    if (Date.now() < retryAt || pending.size >= 4) throw new Error('YouTube catalog search is temporarily unavailable');
    const lookup = queryVideos(query).then(songs => {
      cache.delete(query);
      cache.set(query, { songs, expires: Date.now() + cacheLifetime });
      if (cache.size > 128) cache.delete(cache.keys().next().value);
      return songs;
    }).finally(() => { pending.delete(query); });
    pending.set(query, lookup);
    return lookup;
  };
}
