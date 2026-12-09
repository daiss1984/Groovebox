import { XMLParser } from 'fast-xml-parser';
import { Converter } from 'opencc-js';
import { createYouTubeMusicSearch } from './youtube-music-search.mjs';

const channels = [
  'UC8CU5nVhCQIdAGrFFp4loOQ', // Jay Chou
  'UC7ovu6a8ydIbDy0fAKmoZ9A', // B'in Music
  'UCPcF3KTqhD67ADkukx_OeDg', // Rock Records
  'UCd91HSXKhsIv8PIjNrDByHQ', // JJ Lin
  'UCjPObMetZlwkfZZfqyHATjw', // HIM Music
  'UCFtUq0ml-coWmD70Pt_urRA', // Sony Music Taiwan
  'UCsLWG2t7n9LFsvH0wR2rtpw', // G.E.M.
  'UCv2h1mpvggNbgugAs6rog6A', // Warner Music Taiwan
  'UCJCg4enuciH7IlFIBaJ_NEQ', // Timeless Music
  'UCEsinqZjZ11w0T9ZvyKIr6A', // Linfair Records
  'UCnafe6M9Itwt08RFI51L6mw', // Eason Chan
  'UCq4OYN0rGrBK-cJSR-6Vorw', // Jacky Cheung
  'UCu2FqeCJmyxVEHS2PfZz8sw', // Wang Leehom
  'UCZxdOVXIBEnJUQkhZgeOTTg', // Jolin Tsai
  'UCZtX_KMZ4RQ6lQ_e52zOyZA', // Stefanie Sun
  'UCiv7jcOvvOrpChrrElT-9tw', // Cyndi Wang
  'UC1X1gHR75ZttQgCC2XgvFxw', // Fish Leong
  'UC5Lksw1oqe_AdKcO9MELoJA', // Angela Zhang
  'UCWASjJ7q476ZgxT9oWBSclg', // Hebe Tien
  'UCrLF3ndpdxlHgtrjoDkK6lw', // Joker Xue
  'UCj0Dl_XdIoAKzyfbPEu9WMw', // Accusefive
  'UCHocIer4qdnCmgvHlNrpqFA', // Wu Bai & China Blue
  'UCCTYHJZvsRCLvm5Afi9XJXA', // Wu Bai on Rock Records
  'UC09rCtuyhWEQKCgF0xgJbSw', // David Tao
  'UCoU8VpwlEOgiZUADwfoQlaA', // Michael Wong
  'UCOjM6-FMGS1Lrw5HgB1XKfg', // René Liu on Rock Records
  'UC17NP4p3gmVSF7I5fEZKSUg', // Yoga Lin
  'UClfkY36kJbU1JoMbdKDVl6w', // A-Mei
];

// Official artist and label uploads. Public video IDs are kept here so older hits
// stay searchable after they leave a channel's recent uploads feed.
const featured = [
  ['DYptgVvkVLQ', '晴天', '周杰倫 Jay Chou', '周杰倫 Jay Chou'],
  ['6D79CYTxvOM', '愛人錯過', '告五人 Accusefive', '告五人 Accusefive'],
  ['_sQSXwdtxlY', '小幸運', '田馥甄 Hebe Tien', '玉春雷娛樂文創'],
  ['GtDRcXtDg-4', '突然好想你', '五月天 Mayday', '相信音樂 BinMusic'],
  ['T4SimnaiktU', '光年之外', '鄧紫棋 G.E.M.', 'GEMblog'],
  ['V4GUy2EHMMs', '海闊天空', 'Beyond', 'Timeless Music Hong Kong'],
  ['Bbp9ZaJD_eA', '七里香', '周杰倫 Jay Chou', '周杰倫 Jay Chou'],
  ['Z8Mqw0b9ADs', '青花瓷', '周杰倫 Jay Chou', '周杰倫 Jay Chou'],
  ['sHD_z90ZKV0', '稻香', '周杰倫 Jay Chou', '周杰倫 Jay Chou'],
  ['bu7nU9Mhpyo', '告白氣球', '周杰倫 Jay Chou', '周杰倫 Jay Chou'],
  ['UBySINroNkw', '明明就', '周杰倫 Jay Chou', '周杰倫 Jay Chou'],
  ['R2s-H_crYkc', '倔強', '五月天 Mayday', '滾石唱片 ROCK RECORDS'],
  ['JhcnK1gl9zI', '後來的我們', '五月天 Mayday', '相信音樂 BinMusic'],
  ['LWV-f6dMN3Q', '修煉愛情', '林俊傑 JJ Lin', 'JJ Lin林俊傑'],
  ['PrGsAMbgUh4', '光輝歲月', 'Beyond', 'BeyondVEVO'],
  ['nDchQNPuA0k', '勇氣', '梁靜茹 Fish Leong', '滾石唱片 ROCK RECORDS'],
  ['UZrjIF3pfg0', '朋友', '周華健 Wakin Chau', 'Wakin Chau – Topic'],
  ['zPeMFCDPgKE', '愛我別走', '張震嶽 A-Yue', '滾石唱片 ROCK RECORDS'],
  ['JM9rx_hN1Ko', '十年', '陳奕迅 Eason Chan', '英皇娛樂 eeg music'],
  ['A2LnleYEN8k', '好久不見', '陳奕迅 Eason Chan', 'Eason Chan – Topic'],
  ['m4nu_F_9dWU', '遇見', '孫燕姿 Stefanie Sun', 'Timeless Music'],
  ['cB7DIIG0ykk', '倒帶', '蔡依林 Jolin Tsai', 'jolintsaiVEVO'],
  ['gPpZJlE0Ca8', '挪威的森林', '伍佰 Wu Bai & China Blue', '滾石唱片 ROCK RECORDS'],
  ['t0igPuDjYUE', '後來', '劉若英 René Liu', '滾石唱片 ROCK RECORDS'],
  ['hON5YYmp5fI', '月亮代表我的心', '鄧麗君 Teresa Teng', 'Teresa Teng – Topic'],
  ['bBcp_ljCBGU', '童話', '光良 Michael Wong', '滾石唱片 ROCK RECORDS'],
  ['5wmfXve11rM', '紅豆', '王菲 Faye Wong', 'Faye Wong Official Channel 王菲 官方頻道'],
  ['6Q0Pd53mojY', '夜曲', '周杰倫 Jay Chou', '周杰倫 Jay Chou'],
  ['Y4xCVlyCvX4', '簡單愛', '周杰倫 Jay Chou', '周杰倫 Jay Chou'],
  ['rVEMTxg_LrU', '山丘', '李宗盛 Jonathan Lee', '相信音樂 BinMusic'],
  ['XaN3kUz4KSw', '演員', '薛之謙 Joker Xue', '薛之謙 JokerXue'],
  ['54AN2Ikljfo', '消愁', '毛不易 Mao Buyi', 'Mao Buyi – Topic'],
  ['aFh7c0nFFIg', '吻別', '張學友 Jacky Cheung', 'Jacky Cheung – Topic'],
  ['s1nlIafxVYQ', '愛，很簡單', '陶喆 David Tao', 'Timeless Music'],
  ['fZF4P7EHoJY', '唯一', '王力宏 Leehom Wang', '台灣索尼音樂 Sony Music Taiwan'],
  ['N2d9vPacdmw', '盛夏的果實', '莫文蔚 Karen Mok', '滾石唱片 ROCK RECORDS'],
  ['jkyHxX-Oaws', '隱形的翅膀', '張韶涵 Angela Chang', '張韶涵 – Topic'],
  ['KV17QLB2BJs', '不想長大', 'S.H.E', '華研國際'],
  ['2bMln9D2mxM', '聽海', '張惠妹 A-Mei', 'aMEI – Topic'],
  ['qf09H2xFq2s', '連名帶姓', '張惠妹 A-Mei', 'aMEI張惠妹_阿密特'],
  ['NAODcPQcy9U', '愛你', '王心凌 Cyndi Wang', '愛貝克思 avex taiwan'],
  ['QsOpA8SRrGA', '睫毛彎彎', '王心凌 Cyndi Wang', '王心凌影音頻道'],
  ['kNZ5P0AAlmg', '退後', '周杰倫 Jay Chou', 'Jay Chou – Topic'],
  ['3Xj6QoLmoF0', '我懷念的', '孫燕姿 Stefanie Sun', 'Timeless Music'],
  ['B4aoB99mDeU', '普通朋友', '陶喆 David Tao', 'David Tao – Topic'],
  ['VpwAq7hiij0', '披星戴月的想你', '告五人 Accusefive', '告五人 Accusefive'],
  ['IgvK6sqGFtI', '一路上有你', '張學友 Jacky Cheung', 'JackyCheungVEVO'],
  ['Sm_DVsixxsk', 'K歌之王', '陳奕迅 Eason Chan', '英皇娛樂 eeg music'],
].map(([id, title, artist, channel]) => ({ id, title, artist, channel }));

const simplify = Converter({ from: 't', to: 'cn' });
const parser = new XMLParser({ parseTagValue: false, isArray: name => name === 'entry' });
const punctuation = /[^\p{L}\p{N}]+/gu;
const musicTitle = /official\s*(?:music\s*video|mv|audio|lyric|video)|官方(?:完整版)?\s*(?:mv|音源|音樂錄影帶|歌詞版)|\b(?:mv|lyric video)\b/i;
const extraVideo = /\b(?:teaser|making of|trailer|shorts?)\b|[預预]告|花絮|短版|片段|首播聊天室/i;

function searchText(value) {
  return simplify(value.normalize('NFKC')).toLowerCase().replace(punctuation, '');
}

function matchSongs(songs, query) {
  const words = query.split(/\s+/).map(searchText).filter(Boolean);
  if (!words.length) return [];
  const exact = words.join('');
  return songs.flatMap(song => {
    const title = searchText(song.title);
    const artist = searchText(song.artist);
    const text = title + artist + searchText(song.channel);
    if (!words.every(word => text.includes(word))) return [];
    const score = title === exact ? 3 : title.includes(exact) ? 2 : artist.includes(exact) ? 1 : 0;
    return [{ song, score }];
  }).sort((a, b) => b.score - a.score).slice(0, 24).map(result => result.song);
}

export function createChineseMusicHandler({
  fetchImpl = fetch,
  loadFeeds = process.env.YOUTUBE_FEEDS_DISABLED !== '1',
  apiKey = process.env.YOUTUBE_DATA_API_KEY,
} = {}) {
  const recent = new Map();
  const searchYouTube = apiKey?.trim() ? createYouTubeMusicSearch({
    fetchImpl, key: apiKey.trim(), trustedChannels: new Set(channels), excludeTitle: extraVideo,
  }) : undefined;
  let refreshAt = 0;
  let pending;

  async function readChannel(id) {
    const url = new URL('https://www.youtube.com/feeds/videos.xml');
    url.searchParams.set('channel_id', id);
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(4000), redirect: 'error' });
    if (!response.ok) throw new Error('YouTube feed is unavailable');
    const xml = await response.text();
    if (xml.length > 512_000 || xml.includes('<!DOCTYPE')) throw new Error('Invalid YouTube feed');
    const { feed } = parser.parse(xml);
    if (!feed) throw new Error('Missing YouTube feed');
    return (feed.entry ?? []).flatMap(entry => {
      const id = entry['yt:videoId'];
      const title = entry.title;
      const channel = entry.author?.name;
      const description = entry['media:group']?.['media:description'];
      const officialAudio = typeof description === 'string' && /^Provided to YouTube by /i.test(description);
      if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id) || typeof title !== 'string' ||
          !/\p{Script=Han}/u.test(title) || (!musicTitle.test(title) && !officialAudio) || extraVideo.test(title) ||
          typeof channel !== 'string' || !channel.trim()) return [];
      return [{ id, title: title.trim().slice(0, 240), artist: '', channel: channel.trim().slice(0, 120) }];
    });
  }

  function freshCatalog() {
    if (!loadFeeds || Date.now() < refreshAt) return Promise.resolve(recent);
    if (pending) return pending;
    pending = Promise.allSettled(channels.map(readChannel)).then(results => {
      let refreshed = 0;
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          recent.set(channels[index], result.value);
          refreshed++;
        }
      });
      refreshAt = Date.now() + (refreshed ? 15 * 60_000 : 60_000);
      return recent;
    }).finally(() => { pending = undefined; });
    return pending;
  }

  return async (req, res, url) => {
    if (url.pathname !== '/api/discover/chinese-music') return false;
    const send = (status, body) => res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    }).end(JSON.stringify(body));
    const query = (url.searchParams.get('q') ?? '').trim();
    if (req.method !== 'GET') res.writeHead(405, { Allow: 'GET' }).end();
    else if (query.length > 80) send(400, { error: 'Search query is too long.' });
    else if (!query) send(200, { songs: featured.slice(0, 6) });
    else {
      const [catalog, online] = await Promise.all([
        freshCatalog(),
        searchYouTube?.(simplify(query.normalize('NFKC')).replace(/\s+/g, ' ')).catch(() => null),
      ]);
      const songs = new Map(featured.map(song => [song.id, song]));
      for (const song of [...catalog.values()].flat()) {
        if (!songs.has(song.id)) songs.set(song.id, song);
      }
      const matches = new Map(matchSongs([...songs.values()], query).map(song => [song.id, song]));
      for (const song of online ?? []) {
        if (!matches.has(song.id)) matches.set(song.id, songs.get(song.id) ?? song);
      }
      send(200, { songs: [...matches.values()].slice(0, 24), catalogSize: songs.size,
        ...(searchYouTube && { youtubeSearch: online ? 'active' : 'unavailable' }) });
    }
    return true;
  };
}
