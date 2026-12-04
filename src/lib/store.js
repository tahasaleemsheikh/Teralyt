/**
 * store.js: small persistent store in the browser.
 *
 * Keeps values in localStorage under keys starting with "terralyt:", shares them with every page,
 * and keeps open tabs in step. Until the backend exists, everything a user changes (status updates,
 * records, saved plots, accounts, data reviews) is kept here, and the pages say so.
 * Also holds small time helpers and the audit trail.
 */
import { useSyncExternalStore } from 'react';

const PREFIX = 'terralyt:';
const mem = new Map();
const subs = new Set();
/** Tell every subscribed page that a stored value changed. */
const emit = () => subs.forEach(f => f());

/** Read one value from localStorage; fallback when it is missing or cannot be parsed. */
function read(key, fallback) {
  try {
    const v = localStorage.getItem(PREFIX + key);
    return v == null ? fallback : JSON.parse(v);
  } catch (e) {
    return fallback;
  }
}
/** Get a stored value (cached in memory after the first read). */
export function get(key, fallback = null) {
  if (!mem.has(key)) mem.set(key, read(key, fallback));
  const v = mem.get(key);
  return v == null ? fallback : v;
}
/** Save a value in memory and localStorage, then notify the pages. */
export function set(key, value) {
  mem.set(key, value);
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch (e) {
    /* storage full or blocked: keep in memory */
  }
  emit();
}
/** Replace a stored value with fn(old value). */
export function update(key, fallback, fn) {
  set(key, fn(get(key, fallback)));
}
/** Delete a stored value and notify the pages. */
export function remove(key) {
  mem.delete(key);
  try {
    localStorage.removeItem(PREFIX + key);
  } catch (e) {
    /* ignore */
  }
  emit();
}

/** Register a listener for changes; returns the function that removes it. */
function subscribe(f) {
  subs.add(f);
  return () => subs.delete(f);
}
// another tab changed a value: forget the cached copy and notify this tab's pages
if (typeof window !== 'undefined') {
  window.addEventListener('storage', e => {
    if (e.key && e.key.startsWith(PREFIX)) {
      mem.delete(e.key.slice(PREFIX.length));
      emit();
    }
  });
}
/** React hook: the stored value; the component re-renders when it changes (in this tab or another). */
export function useStored(key, fallback = null) {
  const v = useSyncExternalStore(subscribe, () => get(key, null));
  return v == null ? fallback : v;
}

/** The current time as an ISO string. */
export const now = () => new Date().toISOString();
/** Format an ISO time for display, e.g. "5 Dec 2026, 10:30". */
export const fmtTime = iso => {
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  } catch (e) {
    return iso;
  }
};
/** How long ago an ISO time was, e.g. "5 min ago". */
export function ago(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' days ago';
}

// ---- audit trail: every change anyone makes ----

/** Add one entry (who, what, details) to the audit trail; the newest 500 are kept. */
export function audit(by, action, detail) {
  update('audit', [], l => [{ at: now(), by, action, detail }, ...l].slice(0, 500));
}
