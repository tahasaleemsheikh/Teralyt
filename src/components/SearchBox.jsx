/**
 * SearchBox.jsx: the search field with live suggestions.
 *
 * As the user types it shows matching plots, facilities, blocks and nearest plots to coordinates
 * (search() in lib/data.js); an empty box shows recent searches. Arrow keys move, Enter opens.
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { loadPlots, loadLandmarks, loadShapes, parseCoords, search } from '../lib/data.js';
import { addRecent, useRecent, statusOf } from '../lib/records.js';

/** where a search result leads */
export function resultLink(it) {
  if (it.type === 'plot') return '/plot/' + it.plot.id;
  if (it.type === 'landmark') return '/map?lm=' + it.lm.id;
  if (it.type === 'block') return '/search?blk=' + it.blk;
  return '/map';
}
/** Two lines of text for a search result: its name and a short description. */
export function resultText(it) {
  if (it.type === 'plot') {
    const p = it.plot;
    return [
      p.no,
      `Block ${p.blk} · ${p.size} · ${p.built ? 'built' : 'vacant'} · ${statusOf(p)}${it.inside ? ' · the point is on this plot' : it.dist != null ? ' · ' + Math.round(it.dist) + ' m away' : ''}`
    ];
  }
  if (it.type === 'landmark')
    return [
      it.lm.name,
      `${it.lm.label}${it.lm.block ? ' · ' + it.lm.block : ''}${it.lm.proposed ? ' · proposed' : ''}`
    ];
  if (it.type === 'block') return ['Block ' + it.blk, 'All plots in the block'];
  return ['FDA City', 'Housing society, Faisalabad · open the 3D map'];
}

/** search input with live suggestions (plots, facilities, blocks, coordinates) and recent searches */
export default function SearchBox({
  placeholder = 'Search plot (B-12), block, mosque, school or lat, lon…',
  initial = '',
  onSearch,
  big,
  id
}) {
  const nav = useNavigate(),
    wrap = useRef(null);
  const [q, setQ] = useState(initial),
    [open, setOpen] = useState(false),
    [hi, setHi] = useState(-1);
  const [db, setDb] = useState(null),
    [lms, setLms] = useState(null),
    [err, setErr] = useState(null);
  const recent = useRecent();
  const [shapes, setShapes] = useState(null);
  const isCoord = !!(parseCoords(q) && !parseCoords(q).error);
  useEffect(() => {
    // plot outlines are loaded only once coordinates are typed
    if (isCoord && !shapes) loadShapes().then(setShapes, () => {});
  }, [isCoord, shapes]);
  /** Load the plots and facilities the first time the box is used. */
  const load = () => {
    if (!db && !err)
      Promise.all([loadPlots(), loadLandmarks()]).then(([d, l]) => {
        setDb(d);
        setLms(l);
      }, setErr);
  };
  useEffect(() => {
    /** close the suggestions when the user clicks outside the box */
    const f = e => {
      if (wrap.current && !wrap.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', f);
    return () => document.removeEventListener('mousedown', f);
  }, []);
  useEffect(() => {
    setQ(initial);
  }, [initial]);

  let head = '',
    items = [];
  if (!q.trim()) {
    head = recent.length ? 'Recent searches' : 'Try';
    items = (
      recent.length ? recent : ['FDA City', 'A-14', 'Jamia Mosque', 'Block X', '31.5150, 73.0720']
    )
      .slice(0, 5)
      .map(t => ({ type: 'query', q: t }));
  } else if (db) {
    const r = search(db, lms, q, 8, shapes);
    head =
      r.kind === 'invalid' || r.kind === 'outside'
        ? r.error
        : r.kind === 'coords'
          ? r.exact
            ? 'Plot at these coordinates'
            : r.loading
              ? 'Loading plot outlines…'
              : r.lm
                ? 'In ' + r.lm.name + ', not on a plot'
                : 'No plot at this point (road or open land)'
          : r.items.length
            ? 'Results'
          : 'No result found. Check the spelling or try a nearby plot number.';
    items = r.items;
  } else head = err ? 'Search is not available (data did not load).' : 'Loading plots…';

  /** Open a result (or, for a suggested query, run that search). */
  const go = it => {
    setOpen(false);
    if (it.type === 'query') {
      setQ(it.q);
      setOpen(true);
      load();
      return;
    }
    addRecent(q.trim() || resultText(it)[0]);
    nav(resultLink(it));
  };
  /** Enter: open the highlighted result, or show the full results page. */
  const submit = () => {
    const t = q.trim();
    if (!t) return;
    if (hi >= 0 && items[hi]) return go(items[hi]);
    addRecent(t);
    setOpen(false);
    if (onSearch) onSearch(t);
    else nav('/search?q=' + encodeURIComponent(t));
  };
  /** Keyboard: arrows move through the suggestions, Enter opens, Escape closes. */
  const key = e => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setHi(h => Math.min(items.length - 1, h + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHi(h => Math.max(-1, h - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') setOpen(false);
  };
  return (
    <div className={'sw' + (big ? ' big' : '')} ref={wrap}>
      <input
        id={id}
        value={q}
        placeholder={placeholder}
        autoComplete="off"
        aria-label="Search"
        onFocus={() => {
          setOpen(true);
          load();
        }}
        onChange={e => {
          setQ(e.target.value);
          setHi(-1);
          setOpen(true);
          load();
        }}
        onKeyDown={key}
      />
      <div className={'dd' + (open ? ' on' : '')}>
        {head && <div className="h">{head}</div>}
        {items.map((it, i) => {
          const [t, s] =
            it.type === 'query' ? [it.q, recent.length ? 'Recent' : 'Example'] : resultText(it);
          return (
            <a
              key={i}
              href="#"
              className={i === hi ? 'hi' : ''}
              onMouseDown={e => {
                e.preventDefault();
                go(it);
              }}
            >
              <span>{t}</span>
              <small>{s}</small>
            </a>
          );
        })}
      </div>
    </div>
  );
}
