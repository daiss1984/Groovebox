export const radioStationId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const radioCountryCode = /^[A-Z]{2}$/;
export const radioLanguage = /^[\p{L}\p{M}\p{N} .()'’/-]{1,64}$/u;

export function radioAudio(source) {
  if (typeof source !== 'string' || source.length > 2048) return '';
  try {
    const url = new URL(source);
    if (url.protocol !== 'https:' || url.username || url.password ||
        !/\.[a-z][a-z0-9-]*$/i.test(url.hostname) ||
        /\.(localhost|local|internal|lan|home\.arpa)$/i.test(url.hostname)) return '';
    return url.href;
  } catch { return ''; }
}

export function radioStation(record) {
  const src = radioAudio(record?.src);
  if (typeof record?.uuid !== 'string' || !radioStationId.test(record.uuid) || !src ||
      typeof record.name !== 'string' || !record.name.trim()) return;
  return {
    uuid: record.uuid, id: 'radio:' + record.uuid, provider: 'radio', live: true,
    title: record.name.trim().slice(0, 200), artist: 'Radio Browser', src,
    country: typeof record.country === 'string' && radioCountryCode.test(record.country) ? record.country : '',
    languages: Array.isArray(record.languages) ? record.languages.filter(name =>
      typeof name === 'string' && radioLanguage.test(name)).slice(0, 8) : [],
  };
}
