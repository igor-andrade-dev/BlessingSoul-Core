const minute = 60000;
const day = 1440 * minute;
const brazilOffset = -180 * minute;
const epoch = Date.UTC(2026, 0, 4, 3);

export function radio(db) {
  let tracks = [];
  let slots = [];
  let anchor = epoch;

  function reload() {
    ({ rows: tracks } = db.query('SELECT * FROM tracks ORDER BY id'));
    ({ rows: slots } = db.query('SELECT * FROM programs ORDER BY day,start'));
    const row = db.query("SELECT value FROM preferences WHERE key='rotation_start'").rows[0];
    anchor = Number(row?.value ?? epoch);
  }
  reload();

  function slotWindow(now) {
    const midnight = Math.floor((now + brazilOffset) / day) * day - brazilOffset;
    const weekday = new Date(midnight + brazilOffset).getUTCDay();
    return { midnight, weekday };
  }

  function current(now = Date.now()) {
    if (!tracks.length) return null;
    const { midnight, weekday } = slotWindow(now);
    const today = slots.filter(slot => slot.day === weekday);
    const elapsed = (now - midnight) / minute;
    const slot = today.find(row => row.start <= elapsed && elapsed < row.end);
    const collection = slot ? tracks.filter(track => track.playlist === slot.playlist) : [];
    const scheduled = collection.length > 0;
    const chosen = scheduled ? collection : tracks;
    const span = chosen.reduce((sum, track) => sum + track.duration_ms, 0);
    const orderStart = scheduled ? midnight + slot.start * minute : anchor;
    const next = today.find(row => row.start > elapsed && tracks.some(track => track.playlist === row.playlist));
    const cut = scheduled ? midnight + slot.end * minute : next ? midnight + next.start * minute : midnight + day;
    const previous = today.findLast(row => row.end <= elapsed && tracks.some(track => track.playlist === row.playlist));
    const floor = scheduled ? orderStart : previous ? midnight + previous.end * minute : midnight;
    let offset = ((now - orderStart) % span + span) % span;
    for (const track of chosen) {
      if (offset < track.duration_ms) {
        return { track, offset, start: Math.max(floor, now - offset), end: Math.min(cut, now + track.duration_ms - offset) };
      }
      offset -= track.duration_ms;
    }
    return null;
  }

  function summary(track, start) {
    return { title: track.title, artist: track.artist, art: '', playedAt: new Date(start).toISOString() };
  }

  function status(now = Date.now()) {
    const active = current(now);
    const history = [];
    // The current schedule is authoritative after edits. Avoid projecting it before the last edit.
    for (let cursor = active?.start - 1; history.length < 8 && cursor >= anchor;) {
      const previous = current(cursor);
      if (!previous || previous.start >= cursor + 1) break;
      history.push(summary(previous.track, previous.start));
      cursor = previous.start - 1;
    }
    return {
      configured: tracks.length > 0, playable: Boolean(active), status: active ? 'live' : 'offline',
      presenter: false, listeners: null, song: active ? summary(active.track, active.start) : null, history,
      playback: active ? {
        key: `${active.track.id}:${active.start}`, source: active.track.source,
        url: active.track.source === 'file' ? `/api/media/${active.track.id}` : active.track.url,
        cors: active.track.source === 'file' || active.track.cors, offsetMs: active.offset,
        remainingMs: active.end - now,
      } : null,
    };
  }

  function schedule(now = Date.now()) {
    const { midnight, weekday } = slotWindow(now);
    const events = [];
    for (let offset = 0; offset < 8 && events.length < 8; offset++) {
      for (const slot of slots) {
        if (slot.day !== (weekday + offset) % 7 || !tracks.some(track => track.playlist === slot.playlist)) continue;
        const start = midnight + offset * day + slot.start * minute;
        const end = midnight + offset * day + slot.end * minute;
        if (end > now) events.push({
          name: slot.name, description: slot.playlist, start: new Date(start).toISOString(), end: new Date(end).toISOString(),
        });
      }
    }
    return { available: true, stale: false, events: events.slice(0, 8) };
  }

  return { current, status, schedule, reload };
}
