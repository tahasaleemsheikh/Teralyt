/**
 * Trends.jsx: historical trends and the 5-year forecast.
 *
 * Population, price per marla and development class for the whole society, a block, or one plot
 * and the plots within 150 m. Sample values until the prediction model is trained; below them,
 * the real share of plots built today per block.
 */
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AppShell from '../components/AppShell.jsx';
import TrendChart, {
  INDICATORS,
  sampleSeries,
  project,
  DEV_MEDIUM,
  DEV_HIGH
} from '../components/TrendChart.jsx';
import { Spinner, ErrorBox, useAsync, useTitle, fmtNum } from '../components/ui.jsx';
import { loadPlots, BLOCKS } from '../lib/data.js';

/** The trends and forecast page. */
export default function Trends() {
  useTitle('Trends & forecast');
  const [q, setQ] = useSearchParams();
  const [db, err] = useAsync(loadPlots);
  const ind = Math.max(
      0,
      INDICATORS.findIndex(x => x.key === (q.get('ind') || 'pop'))
    ),
    I = INDICATORS[ind];
  const id = +(q.get('id') || 0),
    blk = q.get('blk') || '';
  const plot = db && id ? db.byId.get(id) : null;
  const scope = plot
    ? `Plot ${plot.no} and the plots within 150 m`
    : blk
      ? `Block ${blk}`
      : 'FDA City (whole society)';
  /** Change the indicator or area in the address. */
  const set = (k, v) => {
    const n = new URLSearchParams(q);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k === 'blk') n.delete('id');
    setQ(n, { replace: true });
  };
  // real today: share of plots with a house (building footprints, 2023), per block and for the society
  const real = useMemo(() => {
    if (!db) return null;
    const by = {};
    for (const b of BLOCKS) by[b] = { n: 0, built: 0 };
    for (const p of db.list) {
      by[p.blk].n++;
      if (p.built) by[p.blk].built++;
    }
    const tot = db.list.length,
      built = db.list.filter(p => p.built).length;
    return { by, tot, built };
  }, [db]);
  // the area the sample series are scaled to: plots and houses standing today (real counts)
  const area = useMemo(() => {
    if (!db) return undefined;
    let ps = db.list;
    if (plot) {
      const kx = 111320 * Math.cos((plot.lat * Math.PI) / 180);
      ps = ps.filter(p => Math.hypot((p.lon - plot.lon) * kx, (p.lat - plot.lat) * 110540) <= 150);
    } else if (blk) ps = ps.filter(p => p.blk === blk);
    return {
      plots: ps.length,
      houses: ps.filter(p => p.built).length,
      key: plot ? plot.blk : blk || 'society',
      commercial: plot && plot.size === 'Commercial'
    };
  }, [db, plot, blk]);
  const h = sampleSeries(I.key, area),
    pr = project(h);
  return (
    <AppShell>
      <h1>Historical trends &amp; 5-year forecast</h1>
      <p className="mut">
        Population, price per marla and development class for the whole society, a block or one
        plot, and where they may be in 2030.
      </p>
      <div className="card">
        <div className="filters">
          <div>
            <label htmlFor="t-ind">Indicator</label>
            <select id="t-ind" value={I.key} onChange={e => set('ind', e.target.value)}>
              {INDICATORS.map(x => (
                <option key={x.key} value={x.key}>
                  {x.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="t-blk">Area</label>
            <select
              id="t-blk"
              value={plot ? 'plot' : blk}
              onChange={e => set('blk', e.target.value === 'plot' ? '' : e.target.value)}
            >
              <option value="">Whole society</option>
              {BLOCKS.map(b => (
                <option key={b} value={b}>
                  Block {b}
                </option>
              ))}
              {plot && <option value="plot">Plot {plot.no}</option>}
            </select>
          </div>
        </div>
        <h3 style={{ marginTop: 6 }}>
          {I.label} · {scope}
        </h3>
        <div className="samplebar">
          <b>Sample values.</b> The prediction model (population, price and development class, with
          the 5-year forecast) is not trained yet; this chart shows how its results will appear. The
          values are scaled to the houses standing in this area today but are not real figures.
        </div>
        <TrendChart key={I.key + blk + id} series={h} fmt={I.fmt} bands={I.bands} range={I.range} />
        <div className="fst">
          <div>
            <b>{I.fmt(h[6])}</b>
            <span>Observed 2025</span>
          </div>
          <div>
            <b>{I.fmt(pr.f[4])}</b>
            <span>Estimate 2030</span>
          </div>
          <div>
            <b>± {I.delta(pr.sp * 5)}</b>
            <span>Uncertainty by 2030</span>
          </div>
          {I.key === 'price' && plot && plot.marla ? (
            <div>
              <b>{I.fmt(pr.f[4] * plot.marla)}</b>
              <span>Whole plot ({plot.marla} marla) in 2030, estimate</span>
            </div>
          ) : null}
        </div>
        {I.key === 'dev' && (
          <p className="mut small">
            Class from the share of plots with a house standing on them: Low under {DEV_MEDIUM}%,
            Medium {DEV_MEDIUM} to {DEV_HIGH}%, High {DEV_HIGH}% and over (the same rule as the
            map).
          </p>
        )}
        {I.key === 'pop' && <p className="mut small">Residents assumed at about 6.4 per house.</p>}
        <span className="b High">Observed 2019–2025</span>{' '}
        <span className="b Medium">Forecast 2026–2030 (model estimate)</span>
      </div>
      <div className="note">
        <b>Model estimate, not a guarantee.</b> The shaded band shows the uncertainty range and
        widens further into the future.
      </div>
      {err && <ErrorBox error={err} />}
      {!db && !err && <Spinner />}
      {real && (
        <div className="card">
          <h3>Built today (real data)</h3>
          <p className="mut" style={{ marginTop: 0 }}>
            Share of plots with a house standing on them, from building footprints detected on
            satellite imagery (2023). Society: <b>{fmtNum(real.built)}</b> of {fmtNum(real.tot)}{' '}
            plots ({((real.built / real.tot) * 100).toFixed(1)}%).
          </p>
          <div className="bars2">
            {BLOCKS.map(b => {
              const x = real.by[b],
                v = x.n ? x.built / x.n : 0;
              return (
                <a
                  key={b}
                  href={'#/trends?blk=' + b}
                  className={blk === b ? 'on' : ''}
                  onClick={e => {
                    e.preventDefault();
                    set('blk', b);
                  }}
                >
                  <span>Block {b}</span>
                  <i style={{ width: Math.max(3, v * 100 * 6) + 'px' }} />
                  <b>{(v * 100).toFixed(1)}%</b>
                  <small className="mut">
                    {fmtNum(x.built)} of {fmtNum(x.n)}
                  </small>
                </a>
              );
            })}
          </div>
          {plot && (
            <p className="mut">
              Around plot {plot.no}: {Math.round((plot.bshare || 0) * 100)}% of the plots within 150
              m are built. <Link to={'/plot/' + plot.id}>Plot details</Link>
            </p>
          )}
        </div>
      )}
    </AppShell>
  );
}
