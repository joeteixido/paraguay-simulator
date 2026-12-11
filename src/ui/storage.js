// localStorage wrapper: storage errors (private mode, quota, disabled) must never crash the game.
const PREFIX = 'pps.';

export function load(key, fallback = null) {
  try {
    const v = window.localStorage.getItem(PREFIX + key);
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
