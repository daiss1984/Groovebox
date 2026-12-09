import { extname } from 'node:path';

const formats = new Map(Object.entries({
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.wmv': 'video/x-ms-wmv',
  '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg', '.3gp': 'video/3gpp', '.ogv': 'video/ogg',
}));
const types = new Set(formats.values());

export function isVideoType(type) {
  return types.has(type);
}

export function videoType(name, declared = '') {
  const type = String(declared ?? '').split(';', 1)[0].trim().toLowerCase();
  if (isVideoType(type)) return type;
  if (type.startsWith('audio/')) return;
  return typeof name === 'string' ? formats.get(extname(name).toLowerCase()) : undefined;
}

export function fileStreamLinks(type, url) {
  return isVideoType(type) ? { streamUrl: null, videoUrl: url } : { streamUrl: type ? url : null };
}
