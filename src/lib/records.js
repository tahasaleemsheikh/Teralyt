/**
 * records.js: what users change about plots and datasets.
 *
 * Plot status updates and plot records (Society Head), saved, viewed and searched plots (End User),
 * and dataset reviews (System Administrator). Kept in the browser (store.js) until the backend
 * exists; every change goes to the audit trail with who and when.
 */
import { get, set, update, useStored, now, audit } from './store.js';

// ---- plot status (Society Head) ----
/** React hook: every plot status a Society Head has recorded, by plot id. */
export const useStatusOverrides = () => useStored('status', {});
/**
 * The status to show for a plot: the Society Head's update if there is one, else the value in the
 * data.
 */
export function statusOf(p, ov = get('status', {})) {
  return (ov[p.id] && ov[p.id].status) || p.status;
}
/**
 * Where the shown status comes from (a Society Head record, or the sample value) and its
 * confidence.
 */
export function statusSource(p, ov = get('status', {})) {
  const o = ov[p.id];
  if (o)
    return {
      source: `Society Head record (${o.by}, ${new Date(o.at).toLocaleDateString()})`,
      confidence: 'High',
      updated: true,
      note: o.note
    };
  return {
    source: p.src || 'Sample value (no society record yet)',
    confidence: p.conf || 'Low',
    updated: false
  };
}
/**
 * Society Head: record a new status for a plot. A sold plot cannot go back to Available. Returns {
 * ok, msg }.
 */
export function changeStatus(user, p, to, note) {
  const from = statusOf(p);
  if (!['Available', 'Reserved', 'Sold'].includes(to))
    return { ok: false, msg: 'Choose Available, Reserved or Sold.' };
  if (from === to) return { ok: false, msg: `Plot ${p.no} is already ${to}.` };
  if (from === 'Sold' && to === 'Available')
    return {
      ok: false,
      msg: "Rejected: a sold plot cannot be marked Available without an administrator's approval."
    };
  const at = now();
  update('status', {}, o => ({
    ...o,
    [p.id]: { status: to, by: user.name, at, note: note || '' }
  }));
  update('statusLog', [], l =>
    [{ id: p.id, no: p.no, from, to, by: user.name, at, note: note || '' }, ...l].slice(0, 300)
  );
  audit(
    user.name,
    'Changed plot status',
    `${p.no}: ${from} → ${to}${note ? ' (' + note + ')' : ''}`
  );
  return {
    ok: true,
    msg: `Saved. Plot ${p.no} is now ${to}. Logged ${new Date(at).toLocaleString()} by ${user.name}.`,
    from
  };
}
/** React hook: the log of status changes, newest first. */
export const useStatusLog = () => useStored('statusLog', []);

// ---- plot records (Society Head): added and removed records ----
/** React hook: plot records added and removed by the Society Head. */
export const useRecords = () => useStored('records', { added: [], removed: {} });
/** Society Head: add a new plot record. */
export function addRecord(user, rec) {
  update('records', { added: [], removed: {} }, r => ({
    ...r,
    added: [{ ...rec, by: user.name, at: now() }, ...r.added]
  }));
  audit(user.name, 'Added plot record', `${rec.no} (Block ${rec.blk}, ${rec.size})`);
}
/** Society Head: remove a plot record, with a reason. */
export function removeRecord(user, p, reason) {
  update('records', { added: [], removed: {} }, r => ({
    ...r,
    removed: { ...r.removed, [p.id]: { by: user.name, at: now(), reason } }
  }));
  audit(user.name, 'Removed plot record', `${p.no}${reason ? ' (' + reason + ')' : ''}`);
}
/** Society Head: undo the removal of a plot record. */
export function restoreRecord(user, p) {
  update('records', { added: [], removed: {} }, r => {
    const rm = { ...r.removed };
    delete rm[p.id];
    return { ...r, removed: rm };
  });
  audit(user.name, 'Restored plot record', p.no);
}

// ---- saved, viewed, searched (End User) ----
/** Key for the current user's own lists (their email, or guest). */
const who = s => (s && s.email) || 'guest';
/** React hook: the plots this user has saved. */
export const useSaved = session => useStored('saved:' + who(session), []);
/** Save or unsave a plot; returns true when it is now saved. */
export function toggleSaved(session, id) {
  const k = 'saved:' + who(session),
    l = get(k, []);
  set(k, l.includes(id) ? l.filter(x => x !== id) : [id, ...l].slice(0, 100));
  return !l.includes(id);
}
/** React hook: plots viewed recently (newest first). */
export const useViewed = () => useStored('viewed', []);
/** Remember that a plot was viewed (the last 12 are kept). */
export function markViewed(id) {
  update('viewed', [], l => [id, ...l.filter(x => x !== id)].slice(0, 12));
}
/** React hook: recent searches. */
export const useRecent = () => useStored('recent', []);
/** Remember a search (the last 8 are kept). */
export function addRecent(q) {
  q = String(q || '').trim();
  if (q) update('recent', [], l => [q, ...l.filter(x => x !== q)].slice(0, 8));
}

// ---- datasets the platform uses, with their review state (System Administrator) ----
/** Every dataset the platform uses, with its source, date, confidence and default review state. */
export const DATASETS = [
  {
    id: 'plan',
    name: 'Plot outlines and numbers',
    source:
      'FDA City plan as published on emap.pk (a third-party redraw), registered to the real streets (0.65 m median error)',
    date: '2026-11',
    confidence: 'Medium',
    state: 'Pending',
    note: 'Ask the FDA for the original plan (CAD or PDF) to verify.'
  },
  {
    id: 'blockmaps',
    name: 'Parks, mosques, schools and other sites',
    source: 'Official FDA City block maps (fdacity.pk), georeferenced at the roundabouts',
    date: '2026-11',
    confidence: 'Medium',
    state: 'Verified'
  },
  {
    id: 'osm',
    name: 'Street centre lines',
    source: 'OpenStreetMap contributors (ODbL)',
    date: '2026-11',
    confidence: 'High',
    state: 'Verified'
  },
  {
    id: 'service',
    name: 'Service roads and road widths',
    source:
      'Google Maps road map (which roads exist) and Google satellite imagery (position, width), zoom 19',
    date: '2026-11',
    confidence: 'High',
    state: 'Verified'
  },
  {
    id: 'buildings',
    name: 'Houses standing today (built / vacant)',
    source: 'Google Open Buildings 2023 and Microsoft ML Buildings, via Overture Maps',
    date: '2023',
    confidence: 'Medium',
    state: 'Verified',
    note: 'Houses built after 2023 are missing.'
  },
  {
    id: 'nala',
    name: 'Barani Nala (storm drain)',
    source: 'Traced on Esri World Imagery (2020)',
    date: '2026-11',
    confidence: 'Medium',
    state: 'Verified'
  },
  {
    id: 'status',
    name: 'Plot status (Available, Reserved, Sold)',
    source: '',
    date: '',
    confidence: 'Low',
    state: 'Flagged',
    note: "Sample values until the society's records arrive; Society Head updates are kept separately."
  },
  {
    id: 'heights',
    name: 'Storeys and building heights',
    source: 'Assumed (3.5 m per storey)',
    date: '',
    confidence: 'Low',
    state: 'Flagged',
    note: 'Label as assumed until measured.'
  },
  {
    id: 'sentinel',
    name: 'Satellite history for the development model',
    source: 'Sentinel-2 (Copernicus) yearly composites 2016 to 2025',
    date: '',
    confidence: 'High',
    state: 'Pending',
    note: 'Part of the AI model work (not loaded yet).'
  },
  {
    id: 'textures',
    name: '3D map textures',
    source: 'ambientCG and Poly Haven photographs (CC0)',
    date: '2026-11',
    confidence: 'High',
    state: 'Verified'
  }
];
/** React hook: the administrator's review of each dataset. */
export const useDatasetStates = () => useStored('datasets', {});
/** Administrator: mark a dataset Verified, Flagged or Pending, with a note. */
export function reviewDataset(user, ds, state, note) {
  update('datasets', {}, d => ({
    ...d,
    [ds.id]: { state, by: user.name, at: now(), note: note || '' }
  }));
  audit(
    user.name,
    state === 'Verified'
      ? 'Verified dataset'
      : state === 'Flagged'
        ? 'Flagged dataset'
        : 'Set dataset to pending',
    ds.name + (note ? ' (' + note + ')' : '')
  );
}
