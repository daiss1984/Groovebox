const encoder = new TextEncoder();
const maxFilenameBytes = 240;
const maxEntries = 0xffff;
const maxArchiveBytes = 0xfffffffe;
const endRecordSize = 22;
const utf8 = 0x0800;
const dosDate = 0x0021; // 1980-01-01, the first valid DOS date.
const maxPlaylistEntries = 10_000;
const maxPlaylistBytes = 1024 * 1024;

const playlistText = value => (typeof value === 'string' ? value : '').normalize('NFC')
  .replace(/[\x00-\x1f\x7f-\x9f]/g, '').trim();
const manifestError = (Type, code, message) => Object.assign(new Type(message), { code });

function archivePlaylist(options, files) {
  const lines = ['#EXTM3U\n', '#GROOVEBOX-PLAYLIST:1\n', '#PLAYLIST:' + playlistText(options.name || 'playlist') + '\n'];
  let size = lines.reduce((bytes, line) => bytes + encoder.encode(line).byteLength, 0);
  if (size > maxPlaylistBytes) throw manifestError(RangeError, 'playlist-manifest-size-limit', 'M3U8 歌单超过 1 MiB 大小上限。');
  for (const id of options.order) {
    const file = files.get(id);
    if (!file) throw manifestError(RangeError, 'playlist-manifest-missing-audio', 'M3U8 歌单引用了不存在的音频。');
    const duration = Number.isFinite(file.duration) && file.duration >= 0 ? file.duration : -1;
    const title = playlistText(file.title) || file.name;
    const artist = playlistText(file.artist);
    const line = '#EXTINF:' + duration + ',' + (artist ? artist + ' - ' : '') + title + '\n./' + encodeURIComponent(file.name) + '\n';
    size += encoder.encode(line).byteLength;
    if (size > maxPlaylistBytes) throw manifestError(RangeError, 'playlist-manifest-size-limit', 'M3U8 歌单超过 1 MiB 大小上限。');
    lines.push(line);
  }
  return new Blob(lines, { type: 'audio/x-mpegurl;charset=utf-8' });
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  return crc;
});

export function safeDownloadName(value) {
  const name = (typeof value === 'string' ? value : '').normalize('NFC')
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/gu, '_')
    .trim().replace(/^[. ]+|[. ]+$/g, '');
  if (!name) return 'audio';
  return /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]) *(?:\.|$)/i.test(name) ? '_' + name : name;
}

function truncateUtf8(text, limit) {
  if (encoder.encode(text).length <= limit) return text;
  let size = 0;
  let end = 0;
  for (const character of text) {
    size += encoder.encode(character).length;
    if (size > limit) break;
    end += character.length;
  }
  return text.slice(0, end).trimEnd();
}

function uniqueName(value, used, nextNumbers) {
  const filename = safeDownloadName(value);
  const extension = /\.[A-Za-z0-9]{1,12}$/.exec(filename)?.[0] || '';
  const stem = extension ? filename.slice(0, -extension.length) : filename;
  const key = filename.toLowerCase();
  let number = nextNumbers.get(key) || 1;
  for (;;) {
    const suffix = (number === 1 ? '' : ' (' + number + ')') + extension;
    const name = truncateUtf8(stem, maxFilenameBytes - suffix.length) + suffix;
    number++;
    const normalized = name.toLowerCase();
    if (used.has(normalized)) continue;
    used.add(normalized);
    nextNumbers.set(key, number);
    return name;
  }
}

async function crc32(blob, signal, onRead) {
  const reader = blob.stream().getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  let crc = 0xffffffff;
  let readBytes = 0;
  let nextYield = 8 * 1024 * 1024;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) return (crc ^ 0xffffffff) >>> 0;
      // A stream chunk itself can contain the entire Blob in some runtimes.
      for (let offset = 0; offset < value.byteLength; offset += 8 * 1024 * 1024) {
        const part = value.subarray(offset, offset + 8 * 1024 * 1024);
        for (const byte of part) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
        readBytes += part.byteLength;
        onRead?.(readBytes);
        if (readBytes >= nextYield) {
          // Blob streams can resolve every read in microtasks. Give paint and input
          // a task turn so a large checksum cannot starve the Cancel button.
          await new Promise(resolve => setTimeout(resolve, 0));
          signal?.throwIfAborted();
          nextYield = readBytes + 8 * 1024 * 1024;
        }
      }
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

function localRecord(filename, size, crc) {
  const data = new Uint8Array(30 + filename.length);
  const header = new DataView(data.buffer);
  header.setUint32(0, 0x04034b50, true);
  header.setUint16(4, 20, true);
  header.setUint16(6, utf8, true);
  header.setUint16(12, dosDate, true);
  header.setUint32(14, crc, true);
  header.setUint32(18, size, true);
  header.setUint32(22, size, true);
  header.setUint16(26, filename.length, true);
  data.set(filename, 30);
  return data;
}

function centralRecord(filename, size, crc, offset) {
  const data = new Uint8Array(46 + filename.length);
  const header = new DataView(data.buffer);
  header.setUint32(0, 0x02014b50, true);
  header.setUint16(4, 20, true);
  header.setUint16(6, 20, true);
  header.setUint16(8, utf8, true);
  header.setUint16(14, dosDate, true);
  header.setUint32(16, crc, true);
  header.setUint32(20, size, true);
  header.setUint32(24, size, true);
  header.setUint16(28, filename.length, true);
  header.setUint32(42, offset, true);
  data.set(filename, 46);
  return data;
}

function endRecord(count, size, offset) {
  const data = new Uint8Array(endRecordSize);
  const header = new DataView(data.buffer);
  header.setUint32(0, 0x06054b50, true);
  header.setUint16(8, count, true);
  header.setUint16(10, count, true);
  header.setUint32(12, size, true);
  header.setUint32(16, offset, true);
  return data;
}

// Packs original bytes as stored entries. Keep each audio file as a Blob part so
// calculating its checksum never requires materializing a buffer for the archive.
export async function buildPlaylistArchive(entries, { signal, onProgress, onEntryProgress, playlist } = {}) {
  signal?.throwIfAborted();
  const includePlaylist = playlist !== undefined;
  if (includePlaylist && (!playlist || typeof playlist !== 'object' || Array.isArray(playlist) ||
      (playlist.name !== undefined && typeof playlist.name !== 'string') || !Array.isArray(playlist.order) ||
      playlist.order.some(id => typeof id !== 'string' || !id))) throw manifestError(TypeError, 'playlist-manifest-invalid-options', 'M3U8 歌单参数无效。');
  if (includePlaylist && playlist.order.length > maxPlaylistEntries) throw manifestError(RangeError, 'playlist-manifest-entry-limit', 'M3U8 歌单最多可包含 10,000 首歌曲。');
  if (includePlaylist) playlist = { name: playlist.name, order: playlist.order.slice() };
  const data = [];
  const central = [];
  const used = new Set();
  const nextNumbers = new Map();
  const files = new Map();
  const audioLimit = maxEntries - Number(includePlaylist);
  const total = Array.isArray(entries) ? entries.length : null;
  let offset = 0;
  let centralSize = 0;
  let bytes = 0;
  if (total > audioLimit) throw new RangeError('ZIP 歌单最多可包含 65,535 个文件。');

  async function append(name, blob, onRead) {
    signal?.throwIfAborted();
    const filename = encoder.encode(name);
    const nextOffset = offset + 30 + filename.length + blob.size;
    const nextCentralSize = centralSize + 46 + filename.length;
    if (nextOffset + nextCentralSize + endRecordSize > maxArchiveBytes) throw new RangeError('歌单超过 4 GB 的 ZIP 大小上限。');
    const crc = await crc32(blob, signal, onRead);
    data.push(localRecord(filename, blob.size, crc), blob);
    central.push(centralRecord(filename, blob.size, crc, offset));
    offset = nextOffset;
    centralSize = nextCentralSize;
  }

  for await (const entry of entries) {
    signal?.throwIfAborted();
    if (central.length >= audioLimit) throw new RangeError('ZIP 歌单最多可包含 65,535 个文件。');
    if (!(entry?.blob instanceof Blob)) throw new TypeError('歌单中的音频必须是 Blob。');
    const { blob, id, title, artist, duration } = entry;
    if (includePlaylist && (typeof id !== 'string' || !id || files.has(id))) {
      throw manifestError(TypeError, 'playlist-manifest-audio-id', 'M3U8 音频标识必须是唯一的非空字符串。');
    }
    const name = uniqueName(entry.name, used, nextNumbers);
    const entryProgress = readBytes => onEntryProgress?.({
      processed: central.length, total, bytes, name, readBytes, totalBytes: blob.size,
    });
    entryProgress(0);
    await append(name, blob, entryProgress);
    if (includePlaylist) files.set(id, { name, title, artist, duration });
    bytes += blob.size;
    onProgress?.({ processed: central.length, total, bytes, name });
  }
  signal?.throwIfAborted();
  if (includePlaylist) {
    const manifest = archivePlaylist(playlist, files);
    const manifestName = uniqueName((playlist.name || 'playlist') + '.m3u8', used, nextNumbers);
    await append(manifestName, manifest);
  }
  signal?.throwIfAborted();
  return new Blob([...data, ...central, endRecord(central.length, centralSize, offset)], { type: 'application/zip' });
}
