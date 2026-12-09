export const audiusGenres = ['Electronic', 'Hip-Hop/Rap', 'Pop', 'Rock', 'Jazz', 'Classical', 'Ambient'];
export const mandopopChart = 'mandopop';
const audiusTrackId = /^audius:([a-z0-9]{1,32})$/i;

export function audiusAudio(track) {
  const id = track?.provider === 'audius' && audiusTrackId.exec(track.id)?.[1];
  return id ? 'https://api.audius.co/v1/tracks/' + id + '/stream?app_name=Groovebox' : '';
}

export function audiusTrackPage(track) {
  const permalink = track?.permalink;
  if (typeof permalink !== 'string' || permalink.length > 500) return '';
  try {
    const path = decodeURIComponent(permalink);
    if (!/^\/[\w-]+\/[\p{L}\p{M}\p{N}_.-]+$/u.test(path) || /\/\.{1,2}$/.test(path)) return '';
    return 'https://audius.co' + path;
  } catch { return ''; }
}

export function audiusTrackRecord(track) {
  if (!audiusAudio(track) || !audiusTrackPage(track) ||
      typeof track.title !== 'string' || typeof track.artist !== 'string' || !track.title.trim() || !track.artist.trim()) return;
  return {
    id: track.id, provider: 'audius', directOnly: true,
    title: track.title.trim().slice(0, 240), artist: track.artist.trim().slice(0, 160), permalink: track.permalink,
    duration: Number.isFinite(track.duration) && track.duration > 0 ? track.duration : undefined,
  };
}
