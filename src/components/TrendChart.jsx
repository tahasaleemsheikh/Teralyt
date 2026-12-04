/**
 * TrendChart.jsx: the trends chart and its sample series.
 *
 * Draws observed values (2019 to 2025) and a 5-year projection with a widening uncertainty band.
 * Indicators: population, price per marla and development class (Low / Medium / High bands).
 * Until the prediction model is trained the series are SAMPLE values, scaled to the chosen area
 * (society, block, or the plots round one plot) from the real count of houses standing today
 * (building footprints, 2023); the pages say so next to the chart. The model's output will
 * replace sampleSeries().
 */

// development class: same rule as tools/make_data.py (share of plots with a house standing on them)
export const DEV_MEDIUM = 8,
  DEV_HIGH = 30;
/** Development class of a built share in %: Low under 8, Medium 8 to 30, High 30 and over. */
export const devClass = v => (v >= DEV_HIGH ? 'High' : v >= DEV_MEDIUM ? 'Medium' : 'Low');
/** Format rupees in lakh, e.g. PKR 10.9 lakh. */
const lakh = v => 'PKR ' + (v / 1e5).toFixed(1) + ' lakh';
/** Format a count with thousands separators. */
const num = v => Math.round(v).toLocaleString('en-US');

/**
 * Each indicator: key, label, unit, fmt (how a value is shown), delta (how the uncertainty is
 * shown), and for the development class its scale range and Low / Medium / High bands.
 */
export const INDICATORS = [
  {
    key: 'pop',
    label: 'Population',
    unit: 'residents',
    fmt: v => num(v),
    delta: v => num(v) + ' residents'
  },
  { key: 'price', label: 'Price per marla', unit: 'PKR per marla', fmt: lakh, delta: lakh },
  {
    key: 'dev',
    label: 'Development class',
    unit: '% of plots built',
    fmt: v => devClass(v) + ' · ' + v.toFixed(1) + '% built',
    delta: v => v.toFixed(1) + ' pts',
    range: [0, 40],
    bands: [
      [0, DEV_MEDIUM, 'Low', '#c9573f'],
      [DEV_MEDIUM, DEV_HIGH, 'Medium', '#e0a93a'],
      [DEV_HIGH, 100, 'High', '#3fae5f']
    ]
  }
];

const PEOPLE_PER_HOUSE = 6.4; // assumed household size (sample until census-based data is used)
const GROW = [0.55, 0.62, 0.69, 0.77, 0.84, 0.92, 1]; // share of the 2025 value in 2019 ... 2025 (sample curve)
/** A fixed number between 0 and 1 for an area name, so each block gets its own sample price. */
const hash = s => {
  let h = 7;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 9973;
  return h / 9973;
};

/**
 * Sample values 2019 to 2025 for one indicator, scaled to an area { plots, houses, key, commercial
 * }.
 */
export function sampleSeries(ind, scope = {}) {
  const plots = scope.plots || 13000,
    houses = scope.houses != null ? scope.houses : 470;
  if (ind === 'pop') {
    const now = houses * 1.08 * PEOPLE_PER_HOUSE;
    return GROW.map(g => now * g);
  }
  if (ind === 'price') {
    const now = 11e5 * (0.85 + 0.35 * hash(scope.key || 'society')) * (scope.commercial ? 2.4 : 1);
    return GROW.map((g, i) => now * (0.45 + 0.55 * g) * (1 + 0.01 * Math.sin(i * 1.7)));
  }
  const now = Math.min(100, (houses / Math.max(1, plots)) * 100 * 1.08);
  return GROW.map(g => now * g);
}

/**
 * Straight-line projection of the next 5 years, the chart's value range, and the uncertainty step
 * per year.
 */
export function project(h) {
  const sl = (h[h.length - 1] - h[0]) / (h.length - 1),
    last = h[h.length - 1];
  const f = [1, 2, 3, 4, 5].map(i => last + sl * i * 0.8);
  const mn = Math.min(...h, ...f) * 0.8,
    mx = Math.max(...h, ...f) * 1.15,
    sp = Math.abs(mx - mn) * 0.03;
  return { f, mn, mx, sp };
}

/**
 * SVG chart: observed line, dashed forecast with its uncertainty band, and optional class bands.
 */
export default function TrendChart({ series, fmt, bands = [], range, height = 310, start = 2019 }) {
  const h = series,
    { f, sp } = project(h),
    n = h.length;
  let { mn, mx } = project(h);
  if (range) {
    mn = Math.min(range[0], mn);
    mx = Math.max(range[1], mx);
  }
  /** Year index and value to chart x / y. */
  const X = i => 50 + i * (600 / (n + 4)),
    Y = v => 260 - ((v - mn) / (mx - mn || 1)) * 220;
  const hp = h.map((v, i) => X(i) + ',' + Y(v)).join(' ');
  let up = '',
    lo = '';
  f.forEach((v, i) => {
    up += X(n + i) + ',' + Y(v + sp * (i + 1)) + ' ';
    lo = X(n + i) + ',' + Y(v - sp * (i + 1)) + ' ' + lo;
  });
  return (
    <svg
      viewBox={`0 0 700 ${height}`}
      className="tchart"
      role="img"
      aria-label="Observed values and 5-year estimate"
    >
      <defs>
        <linearGradient id="ga" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6cc27f" stopOpacity=".35" />
          <stop offset="1" stopColor="#6cc27f" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 1, 2, 3].map(i => (
        <line
          key={i}
          x1="50"
          x2="650"
          y1={40 + i * 73}
          y2={40 + i * 73}
          stroke="rgba(227,207,165,.1)"
        />
      ))}
      {bands
        .filter(([a, b]) => b > mn && a < mx)
        .map(([a, b, t, c]) => {
          const y0 = Y(Math.min(b, mx)),
            y1 = Y(Math.max(a, mn));
          return (
            <g key={t}>
              <rect x="50" y={y0} width="600" height={y1 - y0} fill={c} opacity=".1" />
              <line
                x1="50"
                x2="650"
                y1={y1}
                y2={y1}
                stroke={c}
                strokeOpacity=".5"
                strokeDasharray="2 5"
              />
              <text
                x="646"
                y={(y0 + y1) / 2 + 4}
                textAnchor="end"
                fontSize="12"
                fontWeight="700"
                fill={c}
              >
                {t}
              </text>
            </g>
          );
        })}
      <polygon className="fa" points={`${hp} ${X(n - 1)},260 ${X(0)},260`} fill="url(#ga)" />
      <polygon className="fb2" points={up + lo} fill="#e0a93a" />
      <polyline
        className="ln"
        pathLength="1"
        fill="none"
        stroke="#7bd08b"
        strokeWidth="4"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={hp}
      />
      <polyline
        className="fd"
        fill="none"
        stroke="#e0a93a"
        strokeWidth="4"
        strokeDasharray="7 7"
        points={`${X(n - 1)},${Y(h[n - 1])} ${f.map((v, i) => X(n + i) + ',' + Y(v)).join(' ')}`}
      />
      {h.map((v, i) => (
        <circle
          key={i}
          className="dt"
          style={{ animationDelay: i * 0.22 + 's' }}
          cx={X(i)}
          cy={Y(v)}
          r="5"
          fill="#14240f"
          stroke="#7bd08b"
          strokeWidth="2.5"
        >
          <title>
            {start + i}: {fmt(v)}
          </title>
        </circle>
      ))}
      {f.map((v, i) => (
        <circle key={'f' + i} cx={X(n + i)} cy={Y(v)} r="9" fill="transparent">
          <title>
            {start + n + i}: {fmt(v)} (estimate)
          </title>
        </circle>
      ))}
      {[...h, ...f].map((v, i) => (
        <text key={i} x={X(i)} y="290" fontSize="12" textAnchor="middle" fill="#b3a283">
          {start + i}
        </text>
      ))}
      <line
        x1={X(n - 0.5)}
        x2={X(n - 0.5)}
        y1="26"
        y2="260"
        stroke="rgba(227,207,165,.3)"
        strokeDasharray="3 6"
      />
      <text x={X(n - 0.3)} y="40" fontSize="12" fill="#e0a93a">
        Forecast (estimate)
      </text>
    </svg>
  );
}
