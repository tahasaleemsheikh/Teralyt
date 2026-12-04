/**
 * data.js: map data for the React pages.
 *
 * Loads the small files written by tools/make_index.py: data/plots_index.json (every plot, without
 * its outline), data/outlines/<block>.json and landmarks.geojson, and searches them (plot numbers in
 * any spelling, blocks, facilities, coordinates). The 3D map reads the full GeoJSON itself
 * (src/map/society3d.js). There is no database yet: these files are served with the site.
 */
export const BASE = import.meta.env.BASE_URL;
export const DATA_URL = BASE + 'data/';
export const BLOCKS = ['A', 'B', 'C', 'D', 'E', 'F', 'X'];
export const SIZES = ['5 Marla', '10 Marla', '20 Marla', 'Commercial'];
export const STATUSES = ['Available', 'Reserved', 'Sold', 'Unknown'];

const cache = {};

/** Download a JSON file from data/ once; later calls share the same promise (a failed load is retried). */
function getJSON(name) {
  if (!cache[name]) {
    cache[name] = fetch(DATA_URL + name, { cache: 'no-cache' })
      .then(r => {
        if (!r.ok) throw new Error(name + ': HTTP ' + r.status);
        return r.json();
      })
      .catch(e => {
        delete cache[name];
        throw e;
      });
  }
  return cache[name];
}

/** Normalise a plot number for comparison: upper case, no spaces or underscores ("b 12" -> "B12"). */
export const norm = s =>
  String(s == null ? '' : s)
    .toUpperCase()
    .replace(/[\s_]+/g, '');

let plotsP = null;
/**
 * Load every plot once. Returns { list, byId, byNo }; each plot is
 * { id, no, num, sub, blk, size, type, status, dev, built, storeys, height, marla, area, lat, lon, bshare, src, conf, layout, numsrc }.
 */
export function loadPlots() {
  if (!plotsP) {
    plotsP = getJSON('plots_index.json')
      .then(idx => {
        const F = idx.fields,
          D = idx.dict || {};
        const list = idx.rows.map(r => {
          const o = {};
          F.forEach((k, i) => {
            let v = r[i];
            if (D[k] && v != null) v = D[k][v];
            o[k] = v;
          });
          o.built = !!o.built;
          return o;
        });
        const byId = new Map(list.map(p => [p.id, p]));
        const byNo = new Map();
        for (const p of list) if (!byNo.has(norm(p.no))) byNo.set(norm(p.no), p);
        return { list, byId, byNo };
      })
      .catch(e => {
        plotsP = null;
        throw e;
      });
  }
  return plotsP;
}

/** Plot outlines of one block (for the drawn plot map). */
export const loadOutlines = blk => getJSON('outlines/' + blk + '.json');

let shapesP = null;
/** Outlines of every plot in the society, as a Map of plot id (text) -> [[lon, lat], ...]; for coordinate search. */
export function loadShapes() {
  if (!shapesP) {
    shapesP = Promise.all(BLOCKS.map(loadOutlines))
      .then(all => {
        const m = new Map();
        for (const o of all) for (const k in o) m.set(String(k), o[k]);
        return m;
      })
      .catch(e => {
        shapesP = null;
        throw e;
      });
  }
  return shapesP;
}
/** Street centre lines (for the drawn plot map). */
export const loadRoads = () => getJSON('roads.geojson');

const KIND_LABEL = {
  highschool: 'High school',
  postoffice: 'Post office, police and telephone exchange',
  community: 'Community centre',
  hotel: 'Hotel site',
  firestation: 'Fire brigade',
  office: 'Office',
  shops: 'Shops',
  dispensary: 'Dispensary',
  homes: 'FDA City Homes',
  metro: 'Metro store',
  sewerage: 'Sewerage works',
  nala: 'Storm drain (nalla)',
  mosque: 'Mosque',
  school: 'School',
  playground: 'Playground',
  commercial: 'Commercial',
  park: 'Park',
  hospital: 'Hospital',
  sports: 'Sports',
  civic: 'Public building',
  site: 'Reserved site',
  grid: 'Grid station',
  graveyard: 'Graveyard',
  cng: 'CNG station',
  shrine: 'Shrine',
  gate: 'Main gate',
  roundabout: 'Roundabout'
};
/** Readable name of a facility kind, e.g. "highschool" -> "High school". */
export const kindLabel = k => KIND_LABEL[k] || 'Facility';

/** Rough centre [lon, lat] of a GeoJSON geometry (average of its outer ring). */
function centre(g) {
  if (!g) return null;
  if (g.type === 'Point') return g.coordinates;
  const ring =
    g.type === 'Polygon'
      ? g.coordinates[0]
      : g.type === 'MultiPolygon'
        ? g.coordinates[0][0]
        : g.type === 'LineString'
          ? g.coordinates
          : null;
  if (!ring || !ring.length) return null;
  let x = 0,
    y = 0;
  for (const c of ring) {
    x += c[0];
    y += c[1];
  }
  return [x / ring.length, y / ring.length];
}
/** Outer rings of a Polygon or MultiPolygon (empty for other geometries). */
function outerRings(g) {
  if (!g) return [];
  if (g.type === 'Polygon') return [g.coordinates[0]];
  if (g.type === 'MultiPolygon') return g.coordinates.map(p => p[0]);
  return [];
}
let lmP = null;
/** Load the facilities on the official map once: { id, name, kind, label, block, kanal, proposed, lon, lat } (ones outside the society are dropped). */
export function loadLandmarks() {
  if (!lmP) {
    lmP = getJSON('landmarks.geojson')
      .then(d =>
        d.features
          .filter(f => !f.properties.outside)
          .map(f => {
            const p = f.properties,
              c = centre(f.geometry) || [0, 0];
            return {
              id: p.id,
              name: p.name,
              kind: p.kind,
              label: kindLabel(p.kind),
              block: p.block,
              kanal: p.area_kanal,
              proposed: !!p.proposed,
              lon: c[0],
              lat: c[1],
              rings: outerRings(f.geometry)
            };
          })
          .filter(l => l.lon)
      )
      .catch(e => {
        lmP = null;
        throw e;
      });
  }
  return lmP;
}

/** Metres between two lat/lon points (equirectangular, accurate enough within a society). */
export function distM(lat1, lon1, lat2, lon2) {
  const k = 111320,
    dx = (lon2 - lon1) * k * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180),
    dy = (lat2 - lat1) * k;
  return Math.hypot(dx, dy);
}

const COORD_HELP = 'Use latitude, longitude, for example 31.5150, 73.0720 or 31.5150 N, 73.0720 E.';

/**
 * Read coordinates typed into a search box. Accepts decimal degrees ("31.515, 73.072", "31.515 73.072"),
 * directions before or after the number in either order ("31.515 N, 73.072 E", "N 31.515 E 73.072",
 * "73.072 E 31.515 N", "31.515° North, 73.072° East") and degrees, minutes, seconds (31°30'54"N 73°4'19"E).
 * Returns null when the text is not coordinates (a plot number such as "E 12"), { error } when it looks like
 * coordinates but cannot be read, otherwise { lat, lon }.
 */
export function parseCoords(q) {
  // a pasted Google Maps link: the pin (!3d lat !4d lon), else ?q= / ?query= / ?ll=, else the view centre (@lat,lon)
  const url = String(q || '');
  if (/^\s*https?:\/\/|maps\.app\.goo\.gl|google\.[a-z.]+\/maps/i.test(url)) {
    const m =
      url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) ||
      url.match(/[?&](?:q|query|ll|destination)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i) ||
      url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (m) return { lat: +m[1], lon: +m[2] };
    return {
      error:
        'This link has no coordinates in it (short maps.app.goo.gl links do not). In Google Maps, right-click the place and click the coordinates to copy them.'
    };
  }
  let s = String(q || '')
    .toUpperCase()
    .replace(/[′’‘`´]/g, "'")
    .replace(/[″“”]|''/g, '"')
    .replace(/[º˚]/g, '°')
    .replace(/\bDEG(REES?)?\b/g, '°')
    .replace(/\bNORTH\b/g, 'N')
    .replace(/\bSOUTH\b/g, 'S')
    .replace(/\bEAST\b/g, 'E')
    .replace(/\bWEST\b/g, 'W')
    .replace(/\b(LATITUDE|LONGITUDE|LAT|LONG|LON|LNG)\b\s*[:=]?/g, ' ')
    .trim();
  if (!s || /[^\d\s.,;°'"+\-NSEW]/.test(s)) return null;
  const nums = s.match(/\d+(?:\.\d+)?/g) || [];
  if (nums.length < 2) {
    // one decimal number or a degree sign: the start of coordinates; anything else (E 12) is a plot number
    return /^[+-]?\d+\.\d*$|°/.test(s) ? { error: COORD_HELP } : null;
  }
  const toks = s.match(/[NSEW]|[+-]?\d+(?:\.\d+)?|[°'"]|[,;]/g) || [];
  if (toks.join('') !== s.replace(/\s+/g, '')) return { error: COORD_HELP };

  // group the tokens into two values: [direction] [sign] degrees [° minutes ' [seconds "]] [direction]
  const comps = [];
  let c = null;
  const done = () => {
    if (c && c.vals.length) comps.push(c);
    c = null;
  };
  const fresh = () => (c = c || { dir: '', sign: 1, vals: [], units: [] });
  for (const t of toks) {
    if (t === ',' || t === ';') done();
    else if (/^[NSEW]$/.test(t)) {
      if (c && c.vals.length) {
        if (c.dir) {
          // "N 31.5 E 73.0": the value already has its direction, so this one leads the next value
          done();
          fresh().dir = t;
        } else {
          c.dir = t;
          done();
        }
      } else {
        if (c && c.dir) return { error: COORD_HELP };
        fresh().dir = t;
      }
    } else if (/^[°'"]$/.test(t)) {
      const want = ['°', "'", '"'][c ? c.vals.length - 1 : -1];
      if (!c || !c.vals.length || c.units.length !== c.vals.length - 1 || t !== want)
        return { error: 'Write degrees, minutes and seconds like 31°30\'54"N 73°4\'19"E.' };
      c.units.push(t);
    } else {
      // a number continues the current value only after a ° or ' mark (31°30'54"); otherwise it starts the next one
      const cont = c && c.vals.length && c.units.length === c.vals.length && c.vals.length < 3;
      if (c && c.vals.length && !cont) done();
      fresh();
      let v = t;
      if (v[0] === '-' || v[0] === '+') {
        if (c.vals.length) return { error: COORD_HELP };
        if (v[0] === '-') c.sign = -1;
        v = v.slice(1);
      }
      c.vals.push(+v);
      c.raw = (c.raw || []).concat(v);
    }
  }
  done();
  if (comps.length !== 2)
    return { error: 'Give two values, latitude and longitude. ' + COORD_HELP };

  const vals = comps.map(k => {
    const [d, m = 0, sec = 0] = k.vals;
    if (k.vals.length > 1 && /\./.test(k.raw[0]))
      return { error: 'Degrees with a decimal point cannot also have minutes.' };
    if (m >= 60 || sec >= 60) return { error: 'Minutes and seconds must be below 60.' };
    if (k.sign < 0 && /[SW]/.test(k.dir))
      return { error: 'Use either a minus sign or S / W, not both.' };
    const sign = k.sign * (/[SW]/.test(k.dir) ? -1 : 1);
    return { v: sign * (d + m / 60 + sec / 3600), axis: k.dir ? (/[NS]/.test(k.dir) ? 'lat' : 'lon') : '' };
  });
  const bad = vals.find(v => v.error);
  if (bad) return bad;
  let [a, b] = vals;
  if (a.axis && a.axis === b.axis)
    return {
      error:
        a.axis === 'lat'
          ? 'Both values are marked N / S. Mark the latitude N and the longitude E.'
          : 'Both values are marked E / W. Mark the latitude N and the longitude E.'
    };
  if (a.axis === 'lon' || b.axis === 'lat') [a, b] = [b, a];
  const lat = a.v,
    lon = b.v;
  if (Math.abs(lat) > 90) return { error: 'Latitude must be between -90 and 90. ' + COORD_HELP };
  if (Math.abs(lon) > 180) return { error: 'Longitude must be between -180 and 180. ' + COORD_HELP };
  return { lat, lon };
}

/** Whether the point (lon, lat) lies inside a ring of [lon, lat] points (ray casting). */
function inRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i],
      [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Bounding box of every plot (cached on the plot list). */
function extent(db) {
  if (!db.ext) {
    const e = { s: 90, n: -90, w: 180, e: -180 };
    for (const p of db.list) {
      if (p.lat == null) continue;
      e.s = Math.min(e.s, p.lat);
      e.n = Math.max(e.n, p.lat);
      e.w = Math.min(e.w, p.lon);
      e.e = Math.max(e.e, p.lon);
    }
    db.ext = e;
  }
  return db.ext;
}

/**
 * Find what lies at a point: only the plot whose outline contains it, otherwise the facility it is in, otherwise
 * nothing (a road or open land). Nearby plots are not listed. Without outlines (shapes not loaded yet) it returns
 * loading: true and no result.
 */
function searchPoint(db, lms, shapes, lat, lon, limit) {
  const base = { kind: 'coords', lat, lon, items: [] };
  if (lat < 0 || lon < 0)
    return {
      ...base,
      kind: 'outside',
      error:
        'FDA City is north of the equator and east of Greenwich: its coordinates are N and E (about 31.525 N, 73.088 E). ' +
        (lat < 0 ? 'This latitude is south (S).' : 'This longitude is west (W).')
    };
  const x = extent(db),
    pad = 0.003; // about 300 m
  if (lat < x.s - pad || lat > x.n + pad || lon < x.w - pad || lon > x.e + pad)
    return {
      ...base,
      kind: 'outside',
      error: `${lat.toFixed(5)} N, ${lon.toFixed(5)} E is outside FDA City, which lies between ${x.s.toFixed(3)} and ${x.n.toFixed(3)} N, ${x.w.toFixed(3)} and ${x.e.toFixed(3)} E.`
    };
  // only the plot whose outline contains the point; nearby plots are never listed
  if (!shapes) return { ...base, exact: false, loading: true };
  for (const p of db.list) {
    if (distM(lat, lon, p.lat, p.lon) > 250) continue; // centre too far for the plot to contain the point
    const ring = shapes.get(String(p.id));
    if (ring && inRing(lon, lat, ring))
      return { ...base, exact: true, items: [{ type: 'plot', plot: p, dist: 0, inside: true }] };
  }
  const lm = (lms || []).find(l => l.rings && l.rings.some(r => inRing(lon, lat, r)));
  return { ...base, exact: false, lm: lm || null, items: lm ? [{ type: 'landmark', lm }] : [] };
}

/**
 * Search plots, facilities and blocks. Plot numbers match in any spelling (B-12, b12, B 12); a bare number matches the
 * number printed on the plan in every block; coordinates (see parseCoords) find only the plot that contains the point
 * (or the facility it is in). Pass shapes (loadShapes()); without them a coordinate search returns loading: true.
 * Returns { kind: 'coords'|'outside'|'text'|'invalid'|'empty', items: [{ type: 'plot'|'landmark'|'block'|'society', ... }] };
 * 'coords' also has exact (the point is inside items[0]), lm (facility at the point) and loading (no outlines yet);
 * 'invalid' and 'outside' have an error message.
 */
export function search(db, lms, q, limit = 60, shapes = null) {
  q = String(q || '').trim();
  if (!q) return { kind: 'empty', items: [] };
  const pc = parseCoords(q);
  if (pc && pc.error) return { kind: 'invalid', error: pc.error, items: [] };
  if (pc) return searchPoint(db, lms, shapes, pc.lat, pc.lon, limit);
  const Q = norm(q),
    lower = q.toLowerCase(),
    items = [];
  if ('FDACITY'.startsWith(Q) || Q.startsWith('FDA') || lower.includes('society'))
    items.push({ type: 'society' });
  const bm = Q.match(/^(?:BLOCK)?([A-FX])$/);
  if (bm) items.push({ type: 'block', blk: bm[1] });
  const exact = db.byNo.get(Q);
  const seen = new Set();
  // add a plot to the results once, up to the limit
  const addPlot = p => {
    if (!seen.has(p.id) && items.length < limit) {
      seen.add(p.id);
      items.push({ type: 'plot', plot: p });
    }
  };
  if (exact) addPlot(exact);
  const pm = Q.match(/^(?:BLOCK)?([A-FX])-?(\d+)(.*)$/);
  if (pm) {
    const key = pm[1] + '-' + pm[2],
      rest = pm[3];
    for (const p of db.list) {
      if (p.blk !== pm[1]) continue;
      const n = norm(p.no); // A-14 must not match A-140
      if (
        n.startsWith(key) &&
        !/\d/.test(n[key.length] || '') &&
        n.slice(key.length).startsWith(rest)
      )
        addPlot(p);
    }
    if (items.length < 3)
      for (const p of db.list) if (p.blk === pm[1] && String(p.num) === pm[2]) addPlot(p);
  } else if (/^\d+$/.test(Q)) {
    for (const p of db.list) if (String(p.num) === Q) addPlot(p);
  }
  for (const l of lms || [])
    if (
      items.length < limit &&
      (l.name.toLowerCase().includes(lower) || l.label.toLowerCase().includes(lower))
    )
      items.push({ type: 'landmark', lm: l });
  if (!bm && !pm && !/^\d+$/.test(Q) && items.length < limit) {
    for (const p of db.list) {
      if (items.length >= limit) break;
      if (norm(p.no).includes(Q)) addPlot(p);
    }
  }
  return { kind: 'text', items };
}
