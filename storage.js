const PREFIX = 'runwise:v2:';
export function getStored(key, fallback = null) { try { const v = localStorage.getItem(PREFIX + key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } }
export function setStored(key, value) { try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* private mode/full storage */ } }
export function getCache(location) {
  const cached = getStored('weather-cache-v4');
  if (!Number.isFinite(cached?.savedAt) || !cached.payload?.weather) return null;
  for (const key of ['latitude', 'longitude']) {
    const saved = Number(cached[key]), selected = Number(location[key]);
    if (!Number.isFinite(saved) || !Number.isFinite(selected) || saved.toFixed(6) !== selected.toFixed(6)) return null;
  }
  if (cached.region1 && location.region1 && cached.region1 !== location.region1) return null;
  return cached;
}
export function setCache(location, payload) {
  // An air or alert refresh does not change when the weather was received.
  const savedAt = Number.isFinite(payload.savedAt) ? payload.savedAt : Date.now();
  setStored('weather-cache-v4', { ...location, savedAt, payload });
}
