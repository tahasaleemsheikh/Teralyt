/**
 * society3d.js: the detailed 3D model of FDA City (three.js).
 *
 * Builds the whole society from the files in data/: ground, roads with lane markings, kerbs and
 * medians, the nalla with bridges, plots, the houses standing today, every facility with its own
 * model, trees, street lights, moving cars, people, fountains, labels, a sky with day / evening /
 * night light, and a mini-map with a compass. Handles picking (click a plot, house or facility),
 * layers and filters, search, the camera (fly to, tour, turn and tilt) and level of detail.
 * Society3D(element, options) returns the api object the map page uses (see the end of the
 * function). Coordinates: local metres round the society centre (x = east, z = -north, y = up).
 */
import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  createMaterials,
  makeKit,
  buildLandmark,
  buildGate,
  buildHouse,
  rng,
  metreUV
} from './models3d.js';

const PI = Math.PI;
const LAT_REF = 31.525,
  KX = 111320 * Math.cos((LAT_REF * PI) / 180),
  KY = 111320;
const Y = {
  road: 0.04,
  verge: 0.07,
  mark: 0.075,
  curb: 0.18,
  lawn: 0.185,
  land: 0.19,
  plotBase: 0.19,
  plotTop: 0.3,
  median: 0.32
};
const COLORS = {
  real: {},
  cls: { High: '#3fae5f', Medium: '#e0a93a', Low: '#c9573f' },
  stat: { Available: '#34c38f', Reserved: '#e0a93a', Sold: '#c9573f', Unknown: '#9aa5a0' },
  sat: { built: '#9c8a72', vacant: '#ddd2b2' },
  size: {
    '5 Marla': '#8fd16a',
    '10 Marla': '#ee8fb8',
    '20 Marla': '#7fa6e6',
    Commercial: '#f0a040'
  }
};
const KIND_LABEL = {
  highschool: 'High school',
  postoffice: 'Post office, police station, telephone exchange',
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
  cng: 'CNG',
  shrine: 'Shrine',
  gate: 'Main gate',
  roundabout: 'Roundabout'
};
const KIND_ICON = {
  mosque: '🕌',
  shrine: '🕌',
  school: '🏫',
  highschool: '🏫',
  park: '🌳',
  playground: '⚽',
  sports: '🏟',
  hospital: '🏥',
  dispensary: '🏥',
  commercial: '🛍',
  shops: '🛍',
  metro: '🛒',
  gate: '🚧',
  graveyard: '🪦',
  grid: '⚡',
  cng: '⛽',
  firestation: '🚒',
  postoffice: '📮',
  community: '🏛',
  civic: '🏛',
  hotel: '🏨',
  office: '🏢',
  sewerage: '💧',
  nala: '🌊',
  homes: '🏘',
  site: '📍',
  roundabout: '⭕'
};
const KIND_COLOR = {
  highschool: '#a5533a',
  postoffice: '#8a3b3b',
  community: '#8a6d3b',
  hotel: '#2e6fb6',
  firestation: '#c3392b',
  office: '#4a5a8a',
  shops: '#2e6fb6',
  dispensary: '#c3392b',
  homes: '#b5651d',
  metro: '#0b3a7a',
  sewerage: '#4a6a7a',
  nala: '#2b7fc4',
  mosque: '#2e8a57',
  school: '#a5533a',
  playground: '#5aa647',
  commercial: '#2e6fb6',
  park: '#3f8f3f',
  hospital: '#c3392b',
  sports: '#0e6e8a',
  civic: '#8a6d3b',
  site: '#b5651d',
  grid: '#b08a1a',
  graveyard: '#55624a',
  cng: '#1d6b3c',
  shrine: '#2e8a57',
  gate: '#8a6d3b',
  roundabout: '#3f8f3f'
};

/**
 * Create the 3D society model inside element. options: { onPick, onHover, onBlock, onStatus, layer,
 * quality, audit, dataUrl }.
 */
export function Society3D(el, opts = {}) {
  opts = Object.assign(
    { dataUrl: 'data/', layer: 'cls', onPick: null, onHover: null, onStatus: null, audit: false },
    opts
  );
  const cleanups = []; // run by api.dispose() when the page with the map is left
  let disposed = false;
  const api = {
    plots: [],
    landmarks: [],
    layer: opts.layer || 'real',
    time: 'day',
    labels: true,
    selected: null
  };
  /** Report loading progress or an error to the page. */
  const status = (s, m) => {
    if (opts.onStatus) opts.onStatus(s, m);
  };
  /** Wait one frame, so the page can show progress during a long build. */
  const tick = () => new Promise(r => requestAnimationFrame(() => r()));

  // ---- renderer, scene, camera ------------------------------------------------
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      logarithmicDepthBuffer: true,
      powerPreference: 'high-performance'
    });
    if (!renderer.getContext()) throw new Error('no WebGL context');
  } catch (e) {
    status(
      'error',
      'This browser could not start WebGL, which the 3D model needs. ' +
        (e && e.message ? e.message : '')
    );
    api.ready = Promise.reject(e);
    return api;
  }
  const lowEnd =
    /Mobi|Android/i.test(navigator.userAgent) || (navigator.hardwareConcurrency || 8) <= 4;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowEnd ? 1.25 : 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // 17-tap filter whose width is set by sun.shadow.radius (soft edges)
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.domElement.className = 's3d-canvas';
  el.classList.add('s3d');
  el.appendChild(renderer.domElement);
  injectCss();
  const labelR = new CSS2DRenderer();
  labelR.domElement.className = 's3d-labels';
  el.appendChild(labelR.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 1, 40000);
  const controls = new MapControls(camera, renderer.domElement);
  Object.assign(controls, {
    enableDamping: true,
    dampingFactor: 0.085,
    screenSpacePanning: false,
    maxPolarAngle: 1.43,
    minDistance: 18,
    maxDistance: 9000,
    zoomToCursor: true,
    zoomSpeed: 1.2
  });
  api.viewer = { renderer, scene, camera, controls };

  const M = createMaterials({ lite: lowEnd }); // weak devices: no shader that hides texture repeats
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environmentIntensity = 0.55; // the environment map is rendered from the sky (setSkyLight, below)

  // lights
  const hemi = new THREE.HemisphereLight('#fff3e0', '#6b5b3b', 0.62); // warm fill; the rest of the ambient light comes from the sky map
  const sun = new THREE.DirectionalLight('#fff0d4', 2.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(lowEnd ? 2048 : 4096, lowEnd ? 2048 : 4096);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.5;
  sun.shadow.radius = lowEnd ? 1.6 : 2.4; // soft shadow edges
  sun.shadow.intensity = 0.86; // sky light still reaches the shaded ground
  const SUN_DAY = new THREE.Vector3(-0.5, 0.74, 0.45).normalize(),
    SUN_EVE = new THREE.Vector3(-0.86, 0.2, 0.28).normalize();
  const SUN_DIR = SUN_DAY.clone();
  scene.add(hemi, sun, sun.target);

  // sky dome + stars
  const skyU = {
    top: { value: new THREE.Color('#5d93d6') },
    hor: { value: new THREE.Color('#dbe8f2') },
    bot: { value: new THREE.Color('#c9c3b1') }
  };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(18000, 32, 16),
    new THREE.ShaderMaterial({
      uniforms: skyU,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      vertexShader:
        'varying vec3 vD; void main(){ vec4 w = modelMatrix * vec4(position,1.); vD = w.xyz - cameraPosition; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader:
        'uniform vec3 top; uniform vec3 hor; uniform vec3 bot; varying vec3 vD; void main(){ float h = normalize(vD).y; vec3 c = h > 0. ? mix(hor, top, pow(clamp(h,0.,1.), .5)) : mix(hor, bot, pow(clamp(-h,0.,1.), .35)); gl_FragColor = vec4(c, 1.); }'
    })
  );
  sky.renderOrder = -1000;
  sky.frustumCulled = false;
  scene.add(sky);
  const physSky = new Sky();
  physSky.scale.setScalar(15000);
  physSky.frustumCulled = false;
  physSky.renderOrder = -1001;
  Object.assign(physSky.material, { depthWrite: false });
  const su = physSky.material.uniforms;
  su.turbidity.value = 5.5;
  su.rayleigh.value = 1.25;
  su.mieCoefficient.value = 0.004;
  su.mieDirectionalG.value = 0.82;
  scene.add(physSky);
  sky.visible = false;
  /** Night sky: 1,600 stars on a large sphere round the camera. */
  const stars = (() => {
    const r = rng(99),
      n = 1600,
      p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const u = r() * 2 * PI,
        v = Math.acos(1 - r() * 0.95);
      p.set(
        [Math.sin(v) * Math.cos(u) * 17000, Math.cos(v) * 17000, Math.sin(v) * Math.sin(u) * 17000],
        i * 3
      );
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const s = new THREE.Points(
      g,
      new THREE.PointsMaterial({
        color: '#ffffff',
        size: 1.6,
        sizeAttenuation: false,
        depthTest: false,
        depthWrite: false,
        fog: false,
        transparent: true,
        opacity: 0.9
      })
    );
    s.renderOrder = -999;
    s.frustumCulled = false;
    s.visible = false;
    return s;
  })();
  scene.add(stars);
  // distance haze (aerial perspective): exponential fog in the colour of the horizon, density by time of day
  scene.fog = new THREE.FogExp2('#dbe8f2', 1e-4);
  su.sunPosition.value.copy(SUN_DIR);
  // light from the sky: the environment map (ambient light and reflections) is rendered from the sky itself: the
  // physical sky without its sun disc by day and in the evening (the sun is the directional light), the night gradient
  // at night, and the ground below the horizon. Rendered again whenever the time of day changes.
  const envScene = new THREE.Scene(),
    envSky = new Sky();
  envSky.scale.setScalar(40);
  envSky.renderOrder = -2;
  envSky.material.fragmentShader = envSky.material.fragmentShader.replace(
    'L0 += ( vSunE * 19000.0 * Fex ) * sundisk;',
    ''
  );
  envSky.material.depthWrite = false;
  const envNight = new THREE.Mesh(new THREE.SphereGeometry(45, 24, 12), sky.material);
  envNight.renderOrder = -2;
  const envGround = new THREE.Mesh(
    new THREE.CircleGeometry(90, 32).rotateX(-PI / 2),
    new THREE.MeshBasicMaterial({ color: '#6a604a' })
  );
  envGround.position.y = -1.5;
  envScene.add(envSky, envNight, envGround);
  let envTarget = null;
  /**
   * Render the sky (without its sun disc) into the environment map that lights and reflects on
   * everything; again at each time of day.
   */
  function setSkyLight(night, eve) {
    const eu = envSky.material.uniforms;
    for (const n of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG'])
      eu[n].value = su[n].value;
    eu.sunPosition.value.copy(su.sunPosition.value);
    envSky.visible = !night;
    envNight.visible = night;
    envGround.material.color.set(night ? '#06070a' : eve ? '#4d3d2c' : '#6a604a');
    const rt = pmrem.fromScene(envScene, 0, 0.1, 300);
    if (envTarget) envTarget.dispose();
    envTarget = rt;
    scene.environment = rt.texture;
  }
  setSkyLight(false, false);

  // post-processing: bloom at night (glowing lights) and ambient occlusion on capable devices
  let composer = null,
    bloom = null,
    renderPass = null,
    aoPass = null,
    smaaPass = null,
    aoOn = false,
    aoLoading = null,
    aoFailed = false;
  /**
   * Create the post-processing chain (render pass, SMAA edge smoothing, bloom at night) on first
   * use.
   */
  function ensureComposer() {
    if (composer) return;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    composer = new EffectComposer(
      renderer,
      new THREE.WebGLRenderTarget(size.x, size.y, { samples: 4, type: THREE.HalfFloatType })
    );
    renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);
    bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.9, 0.5, 0.82);
    bloom.enabled = api.time === 'night';
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    resize();
  }
  // ambient occlusion: the soft shade in corners, under eaves and where walls meet the ground, computed from the depth
  // of each rendered frame (N8AO, which handles the logarithmic depth buffer). Half resolution; SMAA smooths the edges
  // (multisampling does not survive the AO pass). Loaded only when switched on.
  function setAO(on) {
    if (!on) {
      aoOn = false;
      if (aoPass) {
        aoPass.enabled = false;
        renderPass.enabled = true;
        smaaPass.enabled = false;
      }
      return Promise.resolve(false);
    }
    if (aoPass) {
      aoOn = true;
      aoPass.enabled = true;
      renderPass.enabled = false;
      smaaPass.enabled = true;
      return Promise.resolve(true);
    }
    if (aoLoading) return aoLoading;
    ensureComposer();
    aoLoading = Promise.all([import('n8ao'), import('three/addons/postprocessing/SMAAPass.js')])
      .then(([{ N8AOPass }, { SMAAPass }]) => {
        const size = renderer.getDrawingBufferSize(new THREE.Vector2());
        aoPass = new N8AOPass(scene, camera, size.x, size.y);
        Object.assign(aoPass.configuration, {
          aoRadius: 3.2,
          distanceFalloff: 1.0,
          intensity: 2.4,
          halfRes: true,
          gammaCorrection: false,
          transparencyAware: false
        });
        aoPass.setQualityMode(lowEnd ? 'Performance' : 'Medium');
        composer.insertPass(aoPass, 1);
        smaaPass = new SMAAPass(size.x, size.y);
        composer.insertPass(smaaPass, composer.passes.length - 1);
        renderPass.enabled = false;
        aoOn = api.quality !== 'fast';
        aoPass.enabled = aoOn;
        renderPass.enabled = !aoOn;
        smaaPass.enabled = aoOn;
        resize();
        return aoOn;
      })
      .catch(e => {
        console.warn('Ambient occlusion is not available:', e && e.message ? e.message : e);
        aoFailed = true;
        aoLoading = null;
        return false;
      });
    return aoLoading;
  }

  // ---- projection ---------------------------------------------------------------
  let LON0 = 73.0875,
    LAT0 = 31.5255;
  /** lon/lat to plan metres [east, north] round the society centre. */
  const P = (lon, lat) => [(lon - LON0) * KX, (lat - LAT0) * KY]; // plan metres: east, north
  /** Plan metres (east, north) and height to a three.js point (z = -north). */
  const W3 = (e, n, y = 0) => new THREE.Vector3(e, y, -n);
  /** A GeoJSON ring to plan metres, without the repeated closing point. */
  const ringPlan = r => {
    const out = r.map(c => P(c[0], c[1]));
    const a = out[0],
      b = out[out.length - 1];
    if (a[0] === b[0] && a[1] === b[1]) out.pop();
    return out;
  };
  /** Signed area of a ring (positive when counter-clockwise). */
  const area2 = r => {
    let s = 0;
    for (let i = 0; i < r.length; i++) {
      const a = r[i],
        b = r[(i + 1) % r.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return s / 2;
  };
  /** Centre (average of the corners) of a ring. */
  const cen2 = r => {
    let x = 0,
      y = 0;
    for (const p of r) {
      x += p[0];
      y += p[1];
    }
    return [x / r.length, y / r.length];
  };

  /** A three.js Shape (outer ring and holes) from rings in plan metres. */
  function shapeFrom(rings) {
    const s = new THREE.Shape(ringPlan(rings[0]).map(p => new THREE.Vector2(p[0], p[1])));
    for (const h of rings.slice(1))
      s.holes.push(new THREE.Path(ringPlan(h).map(p => new THREE.Vector2(p[0], p[1]))));
    return s;
  }
  /** Polygons of a Polygon or MultiPolygon geometry. */
  const polysOf = g =>
    g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  /** One flat merged mesh at height y from the polygon features that pass filter. */
  function flatGeom(features, y, filter) {
    const gs = [];
    for (const f of features) {
      if (filter && !filter(f)) continue;
      for (const rings of polysOf(f.geometry)) {
        const g = new THREE.ShapeGeometry(shapeFrom(rings));
        g.rotateX(-PI / 2);
        g.translate(0, y, 0);
        gs.push(g.toNonIndexed());
      }
    }
    return gs.length ? mergeGeometries(gs) : null;
  }
  /** One merged raised mesh (kerbed strips, medians) from the polygon features that pass filter. */
  function extrudeGeom(features, y, depth, filter) {
    const gs = [];
    for (const f of features) {
      if (filter && !filter(f)) continue;
      for (const rings of polysOf(f.geometry)) {
        const g = new THREE.ExtrudeGeometry(shapeFrom(rings), {
          depth,
          bevelEnabled: false,
          curveSegments: 1
        });
        g.rotateX(-PI / 2);
        g.translate(0, y, 0);
        gs.push(g);
      }
    }
    return gs.length ? mergeGeometries(gs) : null;
  }
  /** Add a mesh to the scene with its shadow settings. */
  function addMesh(geom, mat, { cast = false, receive = true, name } = {}) {
    if (!geom) return null;
    const m = new THREE.Mesh(geom, mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    if (name) m.name = name;
    scene.add(m);
    return m;
  }

  // ---- state -------------------------------------------------------------------
  const byId = new Map(),
    byNo = new Map(),
    lmById = new Map();
  const pickables = [];
  const trees = { round: [], cone: [], palm: [] },
    lamps = { street: [], park: [] },
    staticCars = [];
  const flags = [],
    nightSigns = [];
  let plotMesh = null,
    plotGeom = null,
    plotLines = null,
    carSystem = null,
    frames = 0,
    built = false;
  let homeTarget = new THREE.Vector3(),
    homeDist = 2600,
    axisRad = 0,
    boundaryPlan = null,
    blockCentres = null;
  // point-on-asphalt test (carriageways, roundabout rings, roads outside the society): trees, lamps and other
  // street furniture must never stand on a road
  let onAsphalt = () => false;
  /**
   * Grid index of the carriageway polygons, so trees and lamps can be kept off the asphalt (sets
   * onAsphalt).
   */
  function asphaltIndex(features) {
    const C = 25,
      cells = new Map(),
      items = [];
    for (const f of features)
      for (const rings of polysOf(f.geometry)) {
        const rs = rings.map(ringPlan);
        if (!rs[0] || rs[0].length < 3) continue;
        let x0 = Infinity,
          y0 = Infinity,
          x1 = -Infinity,
          y1 = -Infinity;
        for (const [x, y] of rs[0]) {
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x);
          y1 = Math.max(y1, y);
        }
        const it = { rs, b: [x0, y0, x1, y1] },
          k = items.push(it) - 1;
        for (let i = Math.floor(x0 / C); i <= Math.floor(x1 / C); i++)
          for (let j = Math.floor(y0 / C); j <= Math.floor(y1 / C); j++) {
            const key = i + ',' + j;
            let l = cells.get(key);
            if (!l) cells.set(key, (l = []));
            l.push(k);
          }
      }
    return (x, y, margin = 0) => {
      const near = cells.get(Math.floor(x / C) + ',' + Math.floor(y / C));
      if (!near) return false;
      for (const k of near) {
        const { rs, b } = items[k];
        if (x < b[0] - margin || x > b[2] + margin || y < b[1] - margin || y > b[3] + margin)
          continue;
        if (pipPlan(x, y, rs[0]) && !rs.slice(1).some(h => pipPlan(x, y, h))) return true;
        if (margin > 0) for (const r of rs) if (edgeDistPlan(x, y, r) < margin) return true;
      }
      return false;
    };
  }
  api.filter = { sizes: null, statuses: null, block: null };

  // ---- model audit (?audit=1): does any part of a model lie outside its site polygon? ----
  api.modelAudit = [];
  const MIN_SITE = {
    mosque: [30, 22],
    school: [42, 30],
    highschool: [42, 30],
    commercial: [30, 18],
    shops: [30, 18],
    dispensary: [18, 14],
    shrine: [16, 14],
    park: [16, 12],
    playground: [44, 32],
    cng: [26, 18],
    hospital: [70, 50],
    sports: [60, 40],
    civic: [50, 34],
    community: [50, 34],
    firestation: [34, 26],
    office: [50, 34],
    postoffice: [70, 34],
    graveyard: [16, 12],
    grid: [30, 20],
    sewerage: [30, 24]
  };
  const GREEN_SITES = new Set([
    'park',
    'playground',
    'sports',
    'hospital',
    'hotel',
    'office',
    'community'
  ]);
  /** Audit mode: remember a point a model uses, to test later that it lies in its site. */
  const notePoint = (group, x, z) => {
    if (opts.audit) (group.userData.pts || (group.userData.pts = [])).push([x, z]);
  };
  /**
   * Audit mode (?audit=1): count the parts of a model more than 1.5 m outside its site or on a plot
   * inside it.
   */
  function auditModel(group, poly, p, holes = []) {
    let n = 0,
      out = 0,
      maxd = 0,
      inHole = 0;
    const v = new THREE.Vector3();
    /** Test one point: outside the site (more than 1.5 m), or on a plot inside it. */
    const test = (x, z) => {
      n++;
      if (!pipPlan(x, z, poly)) {
        const d = edgeDistPlan(x, z, poly);
        if (d > 1.5) {
          out++;
          maxd = Math.max(maxd, d);
        }
      } else
        for (const h of holes)
          if (pipPlan(x, z, h) && edgeDistPlan(x, z, h) > 1.0) {
            out++;
            inHole++;
            maxd = Math.max(maxd, edgeDistPlan(x, z, h));
            break;
          }
    };
    group.traverse(o => {
      if (!o.isMesh || o.material === M.ao) return;
      o.updateMatrix();
      const pa = o.geometry.attributes.position,
        step = Math.max(1, Math.floor(pa.count / 300));
      for (let i = 0; i < pa.count; i += step) {
        v.fromBufferAttribute(pa, i).applyMatrix4(o.matrix);
        test(v.x, v.z);
      }
    });
    for (const [x, z] of group.userData.pts || []) test(x, z);
    api.modelAudit.push({
      id: p.id,
      name: p.name,
      kind: p.kind,
      checked: n,
      outside: out,
      on_plots_inside: inHole,
      max_m: Math.round(maxd * 10) / 10
    });
  }

  /**
   * Callbacks the model kit uses for parts that society3d.js draws itself, instanced or animated.
   */
  const hooks = {
    /** Plant a tree (instanced later with all others). */
    tree(group, x, z, type, s) {
      notePoint(group, x, z);
      s *= group.scale.x;
      const v = group.localToWorld(new THREE.Vector3(x, 0, z));
      trees[type in trees ? type : 'round'].push([v.x, v.y, v.z, s]);
    },
    /** Place a street or park light (instanced later). */
    lamp(group, x, z, ry, type) {
      notePoint(group, x, z);
      const v = group.localToWorld(new THREE.Vector3(x, 0, z));
      lamps[type in lamps ? type : 'park'].push([v.x, v.y, v.z, ry + group.rotation.y]);
    },
    /** Place a parked car (instanced later). */
    car(group, x, z, ry, color) {
      notePoint(group, x, z);
      const v = group.localToWorld(new THREE.Vector3(x, 0, z));
      staticCars.push([v.x, v.y, v.z, ry + group.rotation.y, color]);
    },
    /** Register a material whose windows or lamps light up at night. */
    nightMat(m) {
      nightSigns.push(m);
    },
    /** Add a running fountain jet. */
    fountain(group, x, y, z, r, h) {
      const v = group.localToWorld(new THREE.Vector3(x, y, z));
      fountains.push([v.x, v.y, v.z, r * group.scale.x, h * group.scale.y]);
    },
    /** Add a path that people walk along. */
    walk(group, x0, z0, x1, z1, y) {
      const a = group.localToWorld(new THREE.Vector3(x0, y, z0)),
        b = group.localToWorld(new THREE.Vector3(x1, y, z1));
      if (a.distanceTo(b) > 3) walkways.push([a, b]);
    }
  };
  const fountains = [],
    walkways = [];

  // ---- build ---------------------------------------------------------------------
  /** Load every data file and build the whole scene, reporting progress; resolves api.ready. */
  async function build() {
    status('loading', 'Loading map data…');
    const photosReady = Promise.race([M.ready, new Promise(r => setTimeout(r, 6000))]);
    /** Download one GeoJSON file from data/. */
    const get = n =>
      fetch(opts.dataUrl + n + '.geojson', { cache: 'no-cache' }).then(r => {
        if (!r.ok) throw new Error(n + '.geojson: HTTP ' + r.status);
        return r.json();
      });
    const optional = ['water', 'context', 'buildings'];
    const [boundary, roads, surface, outer, land, landmarks, plots, water, context, buildings] =
      await Promise.all(
        [
          'boundary',
          'roads',
          'road_surface',
          'outer_roads',
          'blocks',
          'landmarks',
          'plots',
          'water',
          'context',
          'buildings'
        ].map(n =>
          get(n).catch(e => {
            if (optional.includes(n)) return { features: [] };
            throw e;
          })
        )
      );
    api._context = context.features;
    const bp = boundary.features[0].properties;
    LON0 = bp.centre_lon;
    LAT0 = bp.centre_lat;
    axisRad = ((bp.axis_deg || 0) * PI) / 180;
    api.society = { name: bp.name, area_km2: bp.area_km2, source: bp.source };
    boundaryPlan = ringPlan(boundary.features[0].geometry.coordinates[0]);
    if (bp.blocks) {
      blockCentres = {};
      for (const b in bp.blocks) blockCentres[b] = P(...bp.blocks[b]);
    }

    await photosReady;
    status('loading', 'Building ground, roads and parcels…');
    await tick();
    /** A street block on society land. */
    const isLandF = f => f.properties.layer === 'land';
    // countryside
    const farm = new THREE.Mesh(
      new THREE.PlaneGeometry(24000, 24000),
      new THREE.MeshStandardMaterial({ map: farmTexture(axisRad), roughness: 1 })
    );
    farm.rotation.x = -PI / 2;
    farm.position.y = -0.25;
    farm.receiveShadow = true;
    scene.add(farm);
    // society ground, road surfaces and parcels
    addMesh(flatGeom(boundary.features, 0.0), M.grass);
    addMesh(flatGeom(outer.features, Y.road - 0.01), M.asphalt);
    addMesh(
      flatGeom(surface.features, Y.road, f => f.properties.kind !== 'verge'),
      M.asphalt
    );
    addMesh(
      flatGeom(surface.features, Y.verge, f => f.properties.kind === 'verge'),
      M.verge
    );
    onAsphalt = asphaltIndex([
      ...outer.features,
      ...surface.features.filter(f => f.properties.kind !== 'verge')
    ]);
    // society land that the official block maps leave blank: bare ground with dry scrub, as on site
    addMesh(
      flatGeom(land.features, Y.lawn + 0.003, f => f.properties.layer === 'open'),
      M.scrub
    );
    // green open space: every piece of land that is not road, plot or facility
    addMesh(
      flatGeom(land.features, Y.lawn + 0.006, f => f.properties.layer === 'green'),
      M.lawn
    );
    {
      const r = rng(404);
      for (const f of land.features)
        if (f.properties.layer === 'green' && f.properties.area_m2 > 60)
          for (const rings of polysOf(f.geometry)) {
            const ring = ringPlan(rings[0]);
            let minx = Infinity,
              maxx = -Infinity,
              miny = Infinity,
              maxy = -Infinity;
            for (const [x, y] of ring) {
              minx = Math.min(minx, x);
              maxx = Math.max(maxx, x);
              miny = Math.min(miny, y);
              maxy = Math.max(maxy, y);
            }
            for (let x = minx + 3; x < maxx; x += 8)
              for (let y = miny + 3; y < maxy; y += 8) {
                const px = x + (r() - 0.5) * 5,
                  py = y + (r() - 0.5) * 5;
                if (r() < 0.55 && pipPlan(px, py, ring) && edgeDistPlan(px, py, ring) > 2)
                  trees[r() < 0.7 ? 'round' : r() < 0.6 ? 'cone' : 'palm'].push([
                    px,
                    Y.lawn,
                    -py,
                    0.7 + r() * 0.5
                  ]);
              }
          }
    }
    // painted kerbs around medians, roundabout islands and boulevard strips
    {
      const rings = [];
      for (const f of land.features)
        if (isLandF(f) && ['median', 'island', 'strip'].includes(f.properties.kind))
          for (const pr of polysOf(f.geometry)) for (const rg of pr) rings.push(ringPlan(rg));
      addMesh(kerbGeometry(rings, Y.road, 0.3, 0.32), M.kerb, { cast: false });
      for (const f of land.features) {
        const pr = f.properties;
        if (pr.use !== 'centre median' || !pr.axis) continue;
        const wide = (pr.width_m || 1.6) >= 3;
        for (const ax of pr.axis) {
          const pts = ax.map(c => P(c[0], c[1]));
          let acc = 0;
          for (let i = 0; i < pts.length - 1; i++) {
            const a = pts[i],
              b = pts[i + 1],
              L = Math.hypot(b[0] - a[0], b[1] - a[1]);
            for (let s = (wide ? 11 : 13) - acc; s < L; s += wide ? 22 : 26) {
              const x = a[0] + ((b[0] - a[0]) * s) / L,
                y = a[1] + ((b[1] - a[1]) * s) / L;
              if (wide) trees.palm.push([x, Y.median, -y, 0.95]);
              else trees.round.push([x, Y.median, -y, 0.55]);
            }
            acc = (acc + L) % (wide ? 22 : 26);
          }
        }
      }
    }
    const isLand = isLandF,
      isInner = f => f.properties.layer === 'inner';
    /** A street block that holds plots or a green belt. */
    const parcelLike = f => f.properties.kind === 'parcel' || f.properties.kind === 'greenbelt';
    addMesh(
      extrudeGeom(land.features, Y.road, Y.curb - Y.road, f => isLand(f) && parcelLike(f)),
      M.sidewalk
    );
    addMesh(
      flatGeom(land.features, Y.lawn, f => isInner(f) && f.properties.kind === 'parcel'),
      M.plotground
    );
    addMesh(
      extrudeGeom(
        land.features,
        Y.road,
        Y.curb - Y.road,
        f => isLand(f) && f.properties.kind === 'strip'
      ),
      M.paving
    );
    addMesh(
      flatGeom(land.features, Y.lawn + 0.004, f => isInner(f) && f.properties.kind === 'greenbelt'),
      M.lawn
    );
    for (const f of land.features)
      if (isInner(f) && f.properties.kind === 'greenbelt')
        for (const rings of polysOf(f.geometry)) {
          const r = ringPlan(rings[0]);
          let minx = Infinity,
            maxx = -Infinity,
            miny = Infinity,
            maxy = -Infinity;
          for (const [x, y] of r) {
            minx = Math.min(minx, x);
            maxx = Math.max(maxx, x);
            miny = Math.min(miny, y);
            maxy = Math.max(maxy, y);
          }
          for (let x = minx + 4; x < maxx; x += 9)
            for (let y = miny + 4; y < maxy; y += 9)
              if (pipPlan(x, y, r))
                trees[Math.round(x + y) % 3 ? 'round' : 'cone'].push([x, Y.lawn, -y, 0.9]);
        }
    buildNala(water.features);
    addMesh(
      extrudeGeom(
        land.features,
        Y.road,
        Y.median - Y.road,
        f => isLand(f) && f.properties.kind === 'median'
      ),
      M.concrete,
      { cast: true }
    );
    addMesh(
      flatGeom(land.features, Y.median + 0.005, f => isLand(f) && f.properties.kind === 'median'),
      M.lawn
    );
    addMesh(flatGeom(boundary.features, -0.12), M.dirt);
    // lane markings, street lights, street trees
    buildStreetscape(roads.features);

    status('loading', 'Building landmarks…');
    await tick();
    for (const f of landmarks.features) buildOne(f);
    bakeLandmarks();

    status('loading', 'Placing ' + plots.features.length.toLocaleString() + ' plots…');
    await tick();
    buildPlots(plots.features);
    buildHouses(buildings.features);
    buildInstances();
    buildCars(roads.features);
    buildLabels();
    buildMinimap();

    // home view
    homeTarget.set(0, 0, 0);
    homeDist = Math.max(1500, Math.sqrt(Math.abs(area2(boundaryPlan))) * 1.3);
    reset(0);
    built = true;
    status('ready', api.plots.length + ' plots');
    if (opts.selectId != null) select(opts.selectId);
    return api;
  }

  // ---- nalla (storm drain) ---------------------------------------------------------------
  /**
   * The Barani Nala: channel bed, murky water, walls, banks, bank trees and the bridges where roads
   * cross it.
   */
  function buildNala(features) {
    if (!features.length) return;
    /** Water features of one kind. */
    const of = k => features.filter(f => f.properties.kind === k);
    const bank = addMesh(flatGeom(of('nala_bank'), Y.lawn - 0.02), M.lawn);
    const wall = addMesh(extrudeGeom(of('nala_wall'), 0, 0.62), M.concrete, { cast: true });
    const bed = null;
    const wat = addMesh(flatGeom(of('nala_water'), 0.1), M.nalaWater);
    for (const f of of('nala_tree')) {
      const [e, n] = P(...f.geometry.coordinates);
      trees[Math.round(e * 3 + n) % 4 ? 'round' : 'palm'].push([e, Y.lawn, -n, 0.95]);
    }
    // bridge railings where roads cross the channel
    const parts = [];
    let railCut = 0;
    const nl = (of('nala_line')[0] || { geometry: { coordinates: [] } }).geometry.coordinates.map(
      c => P(c[0], c[1])
    );
    /** Whether a point lies over the channel (no railing post there). */
    const overChannel = (x, y) => {
      for (let i = 0; i < nl.length - 1; i++)
        if (segDist(x, y, nl[i], nl[i + 1]) <= 3.25 + 2) return true;
      return false;
    };
    for (const f of of('bridge')) {
      const [e, n] = P(...f.geometry.coordinates),
        h = (f.properties.heading * PI) / 180,
        off = f.properties.road_width / 2 + 0.35,
        span = f.properties.span + 3;
      for (const s of [-1, 1]) {
        // a railing stands only where the road passes over the channel (within 2 m of the channel's walls) and never on
        // a road: where a side street meets the road right at the channel, it stops at that street's edge
        const at = t => [
          e + Math.cos(h) * t - Math.sin(h) * off * s,
          n + Math.sin(h) * t + Math.cos(h) * off * s
        ];
        const runs = [];
        let r0 = null;
        for (let t = -span / 2; t <= span / 2 + 1e-6; t += 0.5) {
          const [x, y] = at(t),
            ok = !onAsphalt(x, y, 0) && overChannel(x, y); // over the channel and its walls, not on a road or verge
          if (ok && r0 == null) r0 = t;
          if ((!ok || t + 0.5 > span / 2 + 1e-6) && r0 != null) {
            const t1 = ok ? t : t - 0.5;
            if (t1 - r0 >= 2) runs.push([r0, t1]);
            r0 = null;
          }
        }
        if (runs.length !== 1 || runs[0][1] - runs[0][0] < span - 0.6) railCut++;
        for (const [t0, t1] of runs) {
          const len = t1 - t0,
            [cx, cy] = at((t0 + t1) / 2);
          const g = new THREE.BoxGeometry(len, 1.0, 0.35).translate(0, Y.road + 0.5, 0);
          g.rotateY(h);
          g.translate(cx, 0, -cy);
          parts.push(g.toNonIndexed());
          for (const t of [t0, t1]) {
            const [px, py] = at(t),
              pgeo = new THREE.BoxGeometry(0.6, 1.3, 0.6).translate(px, Y.road + 0.65, -py);
            parts.push(pgeo.toNonIndexed());
          }
        }
      }
    }
    api.railingsShortened = railCut; // railings stopped at a side street's edge (checked in tests)
    const rails = parts.length ? addMesh(mergeGeometries(parts), M.cream, { cast: true }) : null;
    const line = of('nala_line')[0];
    const id = 9001,
      mid = line
        ? line.geometry.coordinates[Math.floor(line.geometry.coordinates.length * 0.45)]
        : null;
    const info = {
      id,
      kind: 'nala',
      name: 'Barani Nala (storm drain)',
      block: null,
      area_kanal: null,
      proposed: false,
      accuracy: 'approximate',
      source: 'Traced from Esri World Imagery',
      length_m: line ? line.properties.length_m : null,
      _group: { rotation: { y: 0 } },
      _top: 2,
      _L: 160,
      _W: 30,
      _center: mid ? W3(...P(...mid), 0) : new THREE.Vector3()
    };
    lmById.set(id, info);
    api.landmarks.push(info);
    for (const m of [wall, wat, bed, rails])
      if (m) {
        m.userData.lm = id;
        pickables.push(m);
      }
    api.nala = line ? line.geometry.coordinates.map(c => P(c[0], c[1])) : null;
  }

  // ---- streetscape -----------------------------------------------------------------
  // Signed offsets (+ = left of the line's direction) of the inner and outer edge of one carriageway of a dual road.
  // Traffic keeps left, so the centre median lies on the right; median_in is the distance from the line to its edge.
  function carriageEdges(p) {
    const w = p.width_m || 10;
    return p.median_in ? [-Math.min(p.median_in, w / 2 + 1.5), w / 2] : [-w / 2, w / 2];
  }
  /**
   * Road markings (lane, edge and centre lines), kerbs, street lights along the roads and trees
   * on the medians.
   */
  function buildStreetscape(features) {
    const quads = [];
    const lines = [];
    for (const f of features) {
      const p = f.properties,
        pts = f.geometry.coordinates.map(c => P(c[0], c[1]));
      lines.push({ p, pts });
    }
    const mains = lines.filter(l => l.p.class === 'main');
    // Junctions: a lane or edge line stops where it would run across another road's carriageway (a road crossing at
    // an angle; parallel lines such as the other carriageway or the service road beside it do not count).
    const JC = 40,
      jgrid = new Map(),
      jkey = (i, j) => i + ',' + j;
    lines.forEach((l, li) => {
      l.idx = li;
      if (l.p.class === 'highway') return;
      const hw = (l.p.width_m || 5) / 2;
      for (let i = 0; i < l.pts.length - 1; i++) {
        const a = l.pts[i],
          b = l.pts[i + 1],
          r = hw + 1;
        for (
          let gx = Math.floor((Math.min(a[0], b[0]) - r) / JC);
          gx <= Math.floor((Math.max(a[0], b[0]) + r) / JC);
          gx++
        )
          for (
            let gy = Math.floor((Math.min(a[1], b[1]) - r) / JC);
            gy <= Math.floor((Math.max(a[1], b[1]) + r) / JC);
            gy++
          ) {
            const k = jkey(gx, gy);
            let c = jgrid.get(k);
            if (!c) jgrid.set(k, (c = []));
            c.push({ li, a, b, hw });
          }
      }
    });
    let curLine = -1,
      junctionCut = 0;
    /** Whether a point of a line lies inside a junction with another road (no paint there). */
    const inJunction = (x, y, ux, uy) => {
      const c = jgrid.get(jkey(Math.floor(x / JC), Math.floor(y / JC)));
      if (!c) return false;
      for (const sg of c) {
        if (sg.li === curLine) continue;
        const dx = sg.b[0] - sg.a[0],
          dy = sg.b[1] - sg.a[1],
          L = Math.hypot(dx, dy) || 1;
        if (Math.abs((dx * ux + dy * uy) / L) > 0.85) continue;
        if (segDist(x, y, sg.a, sg.b) < sg.hw + 0.3) return true;
      }
      return false;
    };
    /** Paint a line (dashed when gap > 0) offset sideways from a road's centre line. */
    const stripe = (pts, off, dash, gap, w) => {
      let carry = 0,
        on = true;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i],
          b = pts[i + 1],
          dx = b[0] - a[0],
          dy = b[1] - a[1],
          L = Math.hypot(dx, dy);
        if (L < 0.01) continue;
        const ux = dx / L,
          uy = dy / L,
          nx = -uy,
          ny = ux;
        let s = 0;
        while (s < L) {
          const left = (on ? dash : gap) - carry,
            e = Math.min(L, s + left);
          if (on && e - s > 0.05) {
            const o = [a[0] + nx * off, a[1] + ny * off],
              m = (s + e) / 2;
            if (inJunction(o[0] + ux * m, o[1] + uy * m, ux, uy)) junctionCut++;
            else
              quads.push([
                o[0] + ux * s,
                o[1] + uy * s,
                o[0] + ux * e,
                o[1] + uy * e,
                (nx * w) / 2,
                (ny * w) / 2
              ]);
          }
          carry += e - s;
          s = e;
          if (carry >= (on ? dash : gap) - 1e-6) {
            carry = 0;
            on = gap === 0 ? true : !on;
          }
        }
      }
    };
    /** Inside the society boundary. */
    const inB = (x, y) => pipPlan(x, y, boundaryPlan);
    /** Call fn at every step metres along a line, with the position and direction there. */
    const along = (pts, step, start, fn) => {
      let acc = -start;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i],
          b = pts[i + 1],
          dx = b[0] - a[0],
          dy = b[1] - a[1],
          L = Math.hypot(dx, dy);
        if (L < 0.01) continue;
        const ux = dx / L,
          uy = dy / L;
        let s = (step - acc) % step;
        if (s < 0) s += step;
        for (; s <= L; s += step) {
          const total = acc + s;
          const nearEnd = (i === 0 && s < 14) || (i === pts.length - 2 && L - s < 14);
          if (!nearEnd) fn(a[0] + ux * s, a[1] + uy * s, ux, uy, total);
        }
        acc = (acc + L) % step;
      }
    };
    /** Distance from a point to the nearest other main carriageway. */
    const otherMainDist = (l, x, y) => {
      let d = Infinity;
      for (const m of mains)
        if (m !== l)
          for (let i = 0; i < m.pts.length - 1; i++)
            d = Math.min(d, segDist(x, y, m.pts[i], m.pts[i + 1]));
      return d;
    };
    const svcs = lines.filter(l => l.p.class === 'service');
    /** Whether a point lies on a service road. */
    const onService = (x, y) => {
      for (const s of svcs) {
        const hw = (s.p.width_m || 7.5) / 2 + 0.6;
        for (let i = 0; i < s.pts.length - 1; i++)
          if (segDist(x, y, s.pts[i], s.pts[i + 1]) < hw) return true;
      }
      return false;
    };
    for (const l of lines) {
      curLine = l.idx;
      const w = l.p.width_m || 12,
        cls = l.p.class;
      if (cls === 'service') {
        // one-way, two lanes: dashed lane line and solid edge lines, like the main carriageway beside it
        stripe(l.pts, 0, 3, 6, 0.13);
        stripe(l.pts, w / 2 - 0.35, 1, 0, 0.16);
        stripe(l.pts, -(w / 2 - 0.35), 1, 0, 0.16);
      } else if (cls === 'road110' || cls === 'divider_half') {
        // one carriageway of a dual road; the centre median lies on its right (traffic keeps left), median_in metres away
        const [inner, outer] = carriageEdges(l.p),
          c = (inner + outer) / 2;
        stripe(l.pts, c, 3, 6, 0.13);
        stripe(l.pts, outer - 0.35, 1, 0, 0.16);
        stripe(l.pts, inner + 0.35, 1, 0, 0.16);
        along(l.pts, 38, 9, (x, y, ux, uy) => {
          const off = w / 2 + 1.2,
            px = x - uy * off,
            py = y + ux * off;
          if (inB(px, py)) lamps.street.push([px, Y.verge, -py, Math.atan2(-ux, uy) + PI]);
        });
        along(l.pts, 19, 4, (x, y, ux, uy, t) => {
          const off = w / 2 + 2.6,
            px = x - uy * off,
            py = y + ux * off;
          if (inB(px, py) && Math.round(t / 19) % 2) trees.round.push([px, Y.verge, -py, 0.85]);
        });
      } else if (cls === 'road85') {
        stripe(l.pts, 0, 3, 5, 0.13);
        stripe(l.pts, w / 2 - 0.35, 1, 0, 0.16);
        stripe(l.pts, -(w / 2 - 0.35), 1, 0, 0.16);
        along(l.pts, 38, 9, (x, y, ux, uy, t) => {
          const s = Math.round(t / 38) % 2 ? 1 : -1,
            off = s * (w / 2 + 1.2),
            px = x - uy * off,
            py = y + ux * off;
          if (inB(px, py))
            lamps.street.push([px, Y.verge, -py, Math.atan2(-(s * ux), s * uy) + PI]);
        });
        along(l.pts, 18, 0, (x, y, ux, uy, t) => {
          for (const s of [1, -1]) {
            const off = s * (w / 2 + 3.5),
              px = x - uy * off,
              py = y + ux * off;
            if (inB(px, py) && Math.round(t / 18) % 2) trees.round.push([px, Y.verge, -py, 0.85]);
          }
        });
      } else if (cls === 'divider') {
        // 85 ft road mapped as one line: a kerbed centre median on the line, two lanes each way
        const mi = l.p.median_in || 0,
          lane = (mi + w / 2) / 2;
        stripe(l.pts, mi + 0.3, 1, 0, 0.14);
        stripe(l.pts, -(mi + 0.3), 1, 0, 0.14); // inner edge lines beside the median
        stripe(l.pts, lane, 3, 6, 0.14);
        stripe(l.pts, -lane, 3, 6, 0.14); // lane lines
        stripe(l.pts, w / 2 - 0.4, 1, 0, 0.18);
        stripe(l.pts, -(w / 2 - 0.4), 1, 0, 0.18);
        along(l.pts, 36, 8, (x, y, ux, uy) => {
          for (const s of [1, -1]) {
            const off = s * (w / 2 + 1.4),
              px = x - uy * off,
              py = y + ux * off;
            if (inB(px, py))
              lamps.street.push([px, Y.verge, -py, Math.atan2(-(s * ux), s * uy) + PI]);
          }
        });
        along(l.pts, 18, 0, (x, y, ux, uy, t) => {
          for (const s of [1, -1]) {
            const off = s * (w / 2 + 2.8),
              px = x - uy * off,
              py = y + ux * off;
            if (inB(px, py) && Math.round(t / 18) % 3) trees.round.push([px, Y.verge, -py, 0.85]);
          }
        });
      } else if (cls === 'main') {
        // each carriageway of the boulevard and the main entrance road (about 11 m) carries two lanes, divided by a
        // dashed white line (seen on Google satellite imagery, e.g. at the footbridge by the gate); solid edge lines
        stripe(l.pts, 0, 3, 6, 0.16);
        stripe(l.pts, w / 2 - 0.45, 1, 0, 0.2);
        stripe(l.pts, -(w / 2 - 0.45), 1, 0, 0.2);
        along(l.pts, 34, 6, (x, y, ux, uy) => {
          for (const s of [1, -1]) {
            const off = s * (w / 2 + 1.3),
              px = x - uy * off,
              py = y + ux * off;
            const median = otherMainDist(l, px, py) < w / 2 + 9; // (the entrance road has lamps outside the boundary too)
            if (!median && onService(px, py)) continue; // no lamp standing on a service road (by the gate it runs right beside)
            lamps.street.push([px, Y.curb, -py, Math.atan2(-(s * ux), s * uy) + PI]);
            if (median) {
              const tx = x - uy * off + ux * 17,
                ty = y + ux * off + uy * 17;
              trees.palm.push([tx, Y.median, -ty, 1.05]);
            }
          }
        });
      } else if (cls === 'collector' || cls === 'arterial') {
        stripe(l.pts, 0, 3, 5, 0.12);
        const row = l.p.row_m || 18.3;
        along(l.pts, 40, 10, (x, y, ux, uy, t) => {
          const s = Math.round(t / 40) % 2 ? 1 : -1,
            off = s * (w / 2 + 1.2),
            px = x - uy * off,
            py = y + ux * off;
          if (inB(px, py))
            lamps.street.push([px, Y.verge, -py, Math.atan2(-(s * ux), s * uy) + PI]);
        });
        along(l.pts, 20, 0, (x, y, ux, uy, t) => {
          for (const s of [1, -1]) {
            const off = s * (row / 2 - 1.5),
              px = x - uy * off,
              py = y + ux * off;
            if (inB(px, py) && Math.round(t / 20) % 2)
              trees.round.push([px, Y.verge, -py, 0.75 + ((t * 7) % 10) / 30]);
          }
        });
      } else if (cls === 'residential') {
        along(l.pts, 46, 12, (x, y, ux, uy, t) => {
          const s = Math.round(t / 46) % 2 ? 1 : -1,
            off = s * (w / 2 + 0.8),
            px = x - uy * off,
            py = y + ux * off;
          if (inB(px, py))
            lamps.street.push([px, Y.verge, -py, Math.atan2(-(s * ux), s * uy) + PI]);
        });
      }
    }
    api.markingsCutAtJunctions = junctionCut; // marking pieces left out inside junctions (checked in tests)
    // stripes -> one mesh
    const pos = new Float32Array(quads.length * 18),
      nor = new Float32Array(quads.length * 18),
      uv = new Float32Array(quads.length * 12);
    quads.forEach((q, i) => {
      const [x0, y0, x1, y1, ox, oy] = q,
        y = Y.mark;
      const A = [x0 + ox, y, -(y0 + oy)],
        B = [x1 + ox, y, -(y1 + oy)],
        C = [x1 - ox, y, -(y1 - oy)],
        D = [x0 - ox, y, -(y0 - oy)];
      /** Add one triangle, turned to face upwards. */
      const tri = (a, b, c, k) => {
        const ux = b[0] - a[0],
          uz = b[2] - a[2],
          vx = c[0] - a[0],
          vz = c[2] - a[2];
        if (uz * vx - ux * vz < 0) {
          const t = b;
          b = c;
          c = t;
        }
        pos.set([...a, ...b, ...c], k);
      };
      tri(A, B, C, i * 18);
      tri(A, C, D, i * 18 + 9);
      for (let j = 0; j < 6; j++) nor.set([0, 1, 0], i * 18 + j * 3);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    addMesh(g, new THREE.MeshStandardMaterial({ color: '#ecebe4', roughness: 0.7 }));
  }

  // ---- landmarks ------------------------------------------------------------------
  const lmGroups = [];
  /**
   * Build the 3D model of one facility from its kind, fitted to its real site (and the main gate).
   */
  function buildOne(f) {
    const p = f.properties,
      kind = p.kind;
    const group = new THREE.Group();
    let L,
      W,
      local,
      sel = null,
      holes = [];
    if (f.geometry.type === 'Point') {
      const [e, n] = P(...f.geometry.coordinates);
      group.position.set(e, Y.road, -n);
      group.rotation.y = ((p.heading || 0) * PI) / 180;
      L = 10;
      W = p.span || 30;
      local = [
        [-5, -W / 2],
        [5, -W / 2],
        [5, W / 2],
        [-5, W / 2]
      ];
    } else {
      const o = p.obb,
        [cx, cn] = P(o.lon, o.lat),
        ca = Math.cos((o.angle * PI) / 180),
        sa = Math.sin((o.angle * PI) / 180);
      let a = (o.angle * PI) / 180,
        gx = cx,
        gn = cn;
      L = o.length;
      W = o.width;
      /** A site ring in the model's own frame (x along the long axis). */
      const toLoc = ring =>
        ringPlan(ring).map(([e, n]) => {
          const de = e - cx,
            dn = n - cn;
          return [de * ca + dn * sa, de * sa - dn * ca];
        });
      local = toLoc(f.geometry.coordinates[0]);
      holes = f.geometry.coordinates.slice(1).map(toLoc); // plots the plan puts inside the site
      sel = { c: new THREE.Vector3(cx, Y.land, -cn), rot: a, L, W };
      if (kind !== 'roundabout') {
        // Sites are rarely perfect rectangles (triangular parks, plots cut by a curved road). The model is
        // laid out in the largest rectangle that fits inside the real site, so nothing spills onto roads or
        // neighbouring plots; ground and boundary wall still follow the true outline.
        const r = inscribedRect(local, 60, 1.0, holes);
        if (r) {
          const rx = (r[0] + r[2]) / 2,
            rz = (r[1] + r[3]) / 2;
          let rl = r[2] - r[0],
            rw = r[3] - r[1];
          gx = cx + rx * ca + rz * sa;
          gn = cn + rx * sa - rz * ca;
          local = local.map(([x, z]) => [x - rx, z - rz]);
          holes = holes.map(h => h.map(([x, z]) => [x - rx, z - rz]));
          if (rw > rl) {
            a += PI / 2;
            local = local.map(([x, z]) => [-z, x]);
            holes = holes.map(h => h.map(([x, z]) => [-z, x]));
            [rl, rw] = [rw, rl];
          }
          L = rl;
          W = rw;
        }
        // a site smaller than the model's natural size gets the same model at reduced scale
        const mn = MIN_SITE[kind] || [18, 14],
          sc = Math.min(1, L / mn[0], W / mn[1]);
        if (sc < 1) {
          group.scale.setScalar(sc);
          L /= sc;
          W /= sc;
          local = local.map(([x, z]) => [x / sc, z / sc]);
          holes = holes.map(h => h.map(([x, z]) => [x / sc, z / sc]));
        }
      }
      group.position.set(gx, kind === 'roundabout' ? Y.road : Y.land, -gn);
      group.rotation.y = a;
    }
    scene.add(group);
    group.updateMatrixWorld(true);
    const k = makeKit(group, M, local, hooks, holes);
    group.userData.poly = local;
    group.userData.holes = holes;
    if (kind === 'gate') buildGate(k, W, p.asphalt);
    else buildLandmark(kind, k, L, W, p);
    if (sel && GREEN_SITES.has(kind))
      k.fillTrees([[-L / 2 - 1, -W / 2 - 1, L / 2 + 1, W / 2 + 1]], 9, p.id * 7 + 1); // plant what the rectangle leaves over
    if (opts.audit && sel && kind !== 'roundabout') auditModel(group, local, p, holes);
    const info = Object.assign({}, p, {
      _group: sel ? { rotation: { y: sel.rot } } : group,
      _top: Math.max(4, k.top * group.scale.y),
      _L: sel ? sel.L : L,
      _W: sel ? sel.W : W,
      _center: sel ? sel.c : group.position.clone()
    });
    lmById.set(p.id, info);
    api.landmarks.push(info);
    lmGroups.push(group);
    group.userData.lm = p.id;
  }
  /**
   * Merge all facility models by material into a few meshes (attribute lmid keeps them pickable).
   */
  function bakeLandmarks() {
    const buckets = new Map(),
      keep = [];
    for (const g of lmGroups) {
      g.updateMatrixWorld(true);
      const id = g.userData.lm;
      g.traverse(o => {
        if (!o.isMesh) return;
        if (o.userData.keep || Array.isArray(o.material)) {
          keep.push(o);
          o.userData.lm = id;
          return;
        }
        let geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
        geo.applyMatrix4(o.matrixWorld);
        for (const name of Object.keys(geo.attributes))
          if (
            !['position', 'normal', 'uv'].includes(name) &&
            !(name === 'color' && o.material === M.ao)
          )
            geo.deleteAttribute(name);
        if (!geo.attributes.uv)
          geo.setAttribute(
            'uv',
            new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2)
          );
        const ids = new Float32Array(geo.attributes.position.count).fill(id);
        geo.setAttribute('lmid', new THREE.BufferAttribute(ids, 1));
        const list = buckets.get(o.material) || [];
        list.push(geo);
        buckets.set(o.material, list);
      });
    }
    for (const o of keep) {
      scene.attach(o);
      pickables.push(o);
      if (o.userData.anim === 'flag')
        flags.push({ m: o, base: o.geometry.attributes.position.array.slice() });
    }
    for (const g of lmGroups) scene.remove(g);
    for (const [mat, list] of buckets) {
      const merged = mergeGeometries(list);
      const mesh = new THREE.Mesh(merged, mat);
      const shadowless = mat === M.water || mat === M.flowers || mat === M.ao;
      mesh.castShadow = !shadowless;
      mesh.receiveShadow = true;
      mesh.userData.landmarks = true;
      scene.add(mesh);
      if (mat !== M.ao) pickables.push(mesh);
    }
  }

  // ---- plots ---------------------------------------------------------------------
  /**
   * One mesh for all plots: a raised pad per plot with per-vertex colours and a pid attribute for
   * picking.
   */
  function padGeometry(items, y0, y1) {
    let tris = 0;
    for (const it of items) tris += it.tris.length + it.ring.length * 2;
    const pos = new Float32Array(tris * 9),
      nor = new Float32Array(tris * 9),
      col = new Float32Array(tris * 9),
      pid = new Float32Array(tris * 3),
      uvs = new Float32Array(tris * 6);
    let v = 0;
    /** Write one triangle (position, normal, plot id) into the arrays. */
    const put = (a, b, c, n, id) => {
      const ux = b[0] - a[0],
        uy = b[1] - a[1],
        uz = b[2] - a[2],
        vx = c[0] - a[0],
        vy = c[1] - a[1],
        vz = c[2] - a[2];
      const cx = uy * vz - uz * vy,
        cy = uz * vx - ux * vz,
        cz = ux * vy - uy * vx;
      if (cx * n[0] + cy * n[1] + cz * n[2] < 0) {
        const t = b;
        b = c;
        c = t;
      }
      for (const q of [a, b, c]) {
        pos.set(q, v * 3);
        nor.set(n, v * 3);
        uvs[v * 2] = q[0] / 7;
        uvs[v * 2 + 1] = q[2] / 7;
        pid[v] = id;
        v++;
      }
    };
    for (const it of items) {
      it._v0 = v;
      const r = it.ring,
        up = [0, 1, 0];
      for (const t of it.tris)
        put(
          [r[t[0]][0], y1, -r[t[0]][1]],
          [r[t[1]][0], y1, -r[t[1]][1]],
          [r[t[2]][0], y1, -r[t[2]][1]],
          up,
          it.idx
        );
      it._vTop = v - it._v0;
      for (let i = 0; i < r.length; i++) {
        const a = r[i],
          b = r[(i + 1) % r.length],
          dx = b[0] - a[0],
          dy = b[1] - a[1],
          L = Math.hypot(dx, dy) || 1;
        const n = [dy / L, 0, dx / L];
        const A0 = [a[0], y0, -a[1]],
          B0 = [b[0], y0, -b[1]],
          A1 = [a[0], y1, -a[1]],
          B1 = [b[0], y1, -b[1]];
        put(A0, B0, B1, n, it.idx);
        put(A0, B1, A1, n, it.idx);
      }
      it._vN = v - it._v0;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('pid', new THREE.BufferAttribute(pid, 1));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    return g;
  }
  /**
   * One plot ready for the plot mesh: its ring (shrunk a little), triangles, centre and properties.
   */
  function plotItem(f, idx, shrink = 0.3) {
    let ring = ringPlan(f.geometry.coordinates[0]);
    if (area2(ring) < 0) ring.reverse();
    const c = cen2(ring);
    ring = ring.map(([x, y]) => {
      const dx = x - c[0],
        dy = y - c[1],
        d = Math.hypot(dx, dy) || 1,
        s = Math.min(shrink, d * 0.1);
      return [x - (dx / d) * s, y - (dy / d) * s];
    });
    const tris = THREE.ShapeUtils.triangulateShape(
      ring.map(p => new THREE.Vector2(p[0], p[1])),
      []
    );
    return { ring, tris, idx, c };
  }
  const plotItems = [];
  /** Build the plot mesh, the plot outlines and the lookup tables from plots.geojson. */
  function buildPlots(features) {
    features.forEach((f, i) => {
      const p = f.properties,
        it = plotItem(f, i);
      p._i = i;
      p._c = it.c;
      p._ring = it.ring;
      plotItems.push(it);
      api.plots.push(p);
      byId.set(p.id, p);
      byNo.set(String(p.plot_no).toUpperCase().replace(/\s+/g, ''), p.id);
    });
    plotGeom = padGeometry(plotItems, Y.plotBase, Y.plotTop);
    plotMesh = new THREE.Mesh(plotGeom, M.plot);
    plotMesh.castShadow = true;
    plotMesh.receiveShadow = true;
    plotMesh.userData.plots = true;
    scene.add(plotMesh);
    pickables.push(plotMesh);
    recolor();
    // outlines
    let n = 0;
    for (const it of plotItems) n += it.ring.length;
    const lp = new Float32Array(n * 6);
    let k = 0;
    for (const it of plotItems)
      for (let i = 0; i < it.ring.length; i++) {
        const a = it.ring[i],
          b = it.ring[(i + 1) % it.ring.length];
        lp.set([a[0], Y.plotTop + 0.02, -a[1], b[0], Y.plotTop + 0.02, -b[1]], k);
        k += 6;
      }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(lp, 3));
    plotLines = new THREE.LineSegments(
      lg,
      new THREE.LineBasicMaterial({ color: '#3d3024', transparent: true, opacity: 0.45 })
    );
    scene.add(plotLines);
    buildCornerMarkers();
    // spatial index for labels and coordinate search
    for (const p of api.plots) {
      const key = gridKey(p._c[0], p._c[1]);
      (grid.get(key) || grid.set(key, []).get(key)).push(p);
    }
    // optional BVH for fast picking
    import('three-mesh-bvh')
      .then(m => {
        THREE.BufferGeometry.prototype.computeBoundsTree = m.computeBoundsTree;
        THREE.Mesh.prototype.raycast = m.acceleratedRaycast;
        plotGeom.computeBoundsTree();
        for (const o of pickables)
          if (o.geometry && o.geometry !== plotGeom && o.geometry.attributes.position.count > 3000)
            o.geometry.computeBoundsTree();
      })
      .catch(() => {});
  }
  const grid = new Map(),
    CELL = 60,
    gridKey = (x, y) => Math.floor(x / CELL) + ',' + Math.floor(y / CELL);
  const DIM = new THREE.Color('#8a8578');
  /** Whether a plot matches the current filter (sizes, statuses, block). */
  function passes(p) {
    const f = api.filter;
    if (f.sizes && !f.sizes.has(p.size)) return false;
    if (f.statuses && !f.statuses.has(p.status)) return false;
    if (f.block && !p.block.endsWith(' ' + f.block)) return false;
    return true;
  }
  const SOIL = ['#cdbb93', '#c9b78f', '#d1c098', '#c5b38b', '#cfbd95', '#c7b58d'].map(
    c => new THREE.Color(c)
  );
  /** Colour of a plot in a layer (real, cls, stat, sat, size); grey when filtered out. */
  function plotColor(p, layer) {
    if (!passes(p)) return DIM.clone();
    if (layer === 'real')
      return p.built
        ? new THREE.Color('#cfc8b9')
        : p.type === 'Commercial'
          ? new THREE.Color('#c9c2b4')
          : SOIL[(p.id * 7) % SOIL.length].clone();
    if (layer === 'size') return new THREE.Color(COLORS.size[p.size] || '#cccccc');
    if (layer === 'sat') return new THREE.Color(p.built ? COLORS.sat.built : COLORS.sat.vacant);
    const c = new THREE.Color(
      layer === 'stat'
        ? COLORS.stat[p.status] || COLORS.stat.Unknown
        : COLORS.cls[p.dev_class] || COLORS.cls.Low
    );
    return p.built ? c : c.lerp(new THREE.Color('#e9e1c8'), 0.38);
  }
  /** Recolour every plot after a layer, filter or status change. */
  function recolor() {
    const col = plotGeom.attributes.color.array;
    plotItems.forEach((it, i) => {
      const c = plotColor(api.plots[i], api.layer),
        s = c.clone().multiplyScalar(0.68);
      for (let v = 0; v < it._vN; v++) {
        const q = v < it._vTop ? c : s;
        col.set([q.r, q.g, q.b], (it._v0 + v) * 3);
      }
    });
    plotGeom.attributes.color.needsUpdate = true;
  }

  // ---- houses standing today ---------------------------------------------------------
  // Footprints detected on satellite imagery (buildings.geojson). Each becomes an illustrative house at its real
  // position; a built plot also gets its boundary wall and gate. Merged by material; picking returns the plot.
  function buildHouses(features) {
    api.buildings = features.length;
    if (!features.length) return;
    const groups = [];
    // the side of a house that faces its street: the nearest asphalt straight out of one of its four sides (16 m)
    const streetTurn = (cx, cn, a, L, W) => {
      const c = Math.cos(a),
        s = Math.sin(a);
      let best = null;
      for (const [de, dn, half, turn] of [
        [c, s, L / 2, 0],
        [-c, -s, L / 2, PI],
        [s, -c, W / 2, -PI / 2],
        [-s, c, W / 2, PI / 2]
      ])
        for (let d = half + 1; d <= half + 16; d += 1.5)
          if (onAsphalt(cx + de * d, cn + dn * d)) {
            if (!best || d - half < best[0]) best = [d - half, turn];
            break;
          }
      return best ? best[1] : null;
    };
    let facing = 0;
    for (const f of features) {
      const p = f.properties,
        o = p.obb,
        [cx, cn] = P(o.lon, o.lat);
      let a = (o.angle * PI) / 180,
        L = o.length,
        W = o.width;
      const turn = streetTurn(cx, cn, a, L, W); // turn the house so that its front (+X) faces the street
      if (turn !== null) {
        facing++;
        a += turn;
        if (Math.abs(turn) === PI / 2) [L, W] = [W, L];
      }
      const ca = Math.cos(a),
        sa = Math.sin(a);
      const g = new THREE.Group();
      g.position.set(cx, Y.plotTop, -cn);
      g.rotation.y = a;
      scene.add(g);
      g.updateMatrixWorld(true);
      const local = ringPlan(f.geometry.coordinates[0]).map(([e, n]) => {
        const de = e - cx,
          dn = n - cn;
        return [de * ca + dn * sa, de * sa - dn * ca];
      });
      buildHouse(makeKit(g, M, local, hooks), L, W, p);
      const plot = p.plot_id != null ? byId.get(p.plot_id) : null;
      g.userData.pi = plot ? plot._i : -1;
      groups.push(g);
    }
    api.housesFacingStreet = facing;
    // boundary walls of built plots, with the gate in the middle of the side that faces the street
    // (or of the shortest side when no street is found within 12 m)
    const wg = new THREE.Group();
    scene.add(wg);
    wg.userData.pi = -1;
    groups.push(wg);
    const wallParts = [],
      gateParts = [];
    /** The edge of a plot that faces its street (nearest street), as an index of the ring. */
    const streetEdge = r => {
      const ccw = area2(r) > 0;
      let bi = -1,
        bd = Infinity;
      for (let i = 0; i < r.length; i++) {
        const a = r[i],
          b = r[(i + 1) % r.length],
          dx = b[0] - a[0],
          dy = b[1] - a[1],
          l = Math.hypot(dx, dy);
        if (l < 6) continue;
        const nx = (ccw ? dy : -dy) / l,
          ny = (ccw ? -dx : dx) / l,
          mx = a[0] + dx / 2,
          my = a[1] + dy / 2;
        for (let d = 0.8; d <= 12; d += 1.2)
          if (onAsphalt(mx + nx * d, my + ny * d)) {
            if (d < bd) {
              bd = d;
              bi = i;
            }
            break;
          }
      }
      return bi;
    };
    for (const p of api.plots) {
      if (!p.built) continue;
      const r = p._ring,
        n = r.length;
      let gi = streetEdge(r),
        gl = Infinity;
      if (gi < 0)
        for (let i = 0; i < n; i++) {
          const a = r[i],
            b = r[(i + 1) % n],
            l = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (l > 5 && l < gl) {
            gl = l;
            gi = i;
          }
        }
      for (let i = 0; i < n; i++) {
        const a = r[i],
          b = r[(i + 1) % n],
          dx = b[0] - a[0],
          dy = b[1] - a[1],
          l = Math.hypot(dx, dy);
        if (l < 0.6) continue;
        const ry = Math.atan2(dy, dx),
          seg = (t0, t1, list, h, t) => {
            const g = metreUV(
              new THREE.BoxGeometry((t1 - t0) * l, h, t),
              (t1 - t0) * l,
              h,
              t
            ).translate(0, h / 2, 0);
            g.rotateY(ry);
            g.translate(a[0] + (dx * (t0 + t1)) / 2, Y.plotTop, -(a[1] + (dy * (t0 + t1)) / 2));
            const ids = new Float32Array(g.attributes.position.count).fill(p._i);
            g.setAttribute('pid', new THREE.BufferAttribute(ids, 1));
            list.push(g.toNonIndexed());
          };
        if (i === gi && l > 6) {
          const gw = 3.4 / l;
          seg(0, 0.5 - gw / 2, wallParts, 1.7, 0.22);
          seg(0.5 + gw / 2, 1, wallParts, 1.7, 0.22);
          seg(0.5 - gw / 2, 0.5 + gw / 2, gateParts, 1.9, 0.1);
        } else seg(0, 1, wallParts, 1.7, 0.22);
      }
    }
    // merged by material. Walls, roof and parapet of every house are always drawn; the small parts (porch, railing,
    // stair room, tanks, solar panels, sunshade slabs, front panel) are merged per 500 m patch and drawn only while
    // the camera is near that patch (lodItems)
    const buckets = new Map(),
      patches = new Map(),
      PATCH = 500;
    /** Add a geometry to the list for its material. */
    const push = (bk, mat, geo) => {
      const l = bk.get(mat) || [];
      l.push(geo);
      bk.set(mat, l);
    };
    for (const g of groups) {
      g.updateMatrixWorld(true);
      const key = Math.floor(g.position.x / PATCH) + ',' + Math.floor(g.position.z / PATCH);
      g.traverse(o => {
        if (!o.isMesh) return;
        const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
        geo.applyMatrix4(o.matrixWorld);
        const mat = Array.isArray(o.material) ? o.material[0] : o.material;
        for (const name of Object.keys(geo.attributes))
          if (!['position', 'normal', 'uv'].includes(name) && !(name === 'color' && mat === M.ao))
            geo.deleteAttribute(name);
        geo.setAttribute(
          'pid',
          new THREE.BufferAttribute(
            new Float32Array(geo.attributes.position.count).fill(g.userData.pi),
            1
          )
        );
        if (!o.userData.level) {
          push(buckets, mat, geo);
          return;
        }
        let pa = patches.get(key);
        if (!pa) patches.set(key, (pa = { x: 0, z: 0, n: 0, bk: new Map() }));
        pa.x += g.position.x;
        pa.z += g.position.z;
        pa.n++;
        push(pa.bk, mat, geo);
      });
      scene.remove(g);
    }
    for (const g of wallParts) push(buckets, M.plaster, g);
    for (const g of gateParts) push(buckets, M.gate, g);
    /** Merge a list of geometries into one pickable mesh. */
    const meshOf = (mat, list) => {
      const mesh = new THREE.Mesh(mergeGeometries(list), mat);
      mesh.castShadow = mat !== M.ao;
      mesh.receiveShadow = true;
      mesh.userData.plots = true;
      mesh.userData.houses = true;
      if (mat !== M.ao) pickables.push(mesh);
      return mesh;
    };
    for (const [mat, list] of buckets) scene.add(meshOf(mat, list));
    for (const pa of patches.values()) {
      const grp = new THREE.Group();
      for (const [mat, list] of pa.bk) grp.add(meshOf(mat, list));
      scene.add(grp);
      lodItems.push({
        c: new THREE.Vector3(pa.x / pa.n, Y.plotTop, pa.z / pa.n),
        near: [grp],
        far: [],
        d: 640,
        on: null
      });
    }
    api.housePatches = patches.size;
  }

  // ---- instanced trees, lamps, cars ------------------------------------------------
  /** Give every vertex of a geometry one colour (for merged, vertex-coloured meshes). */
  function colored(geom, hex) {
    const g = geom.index ? geom.toNonIndexed() : geom;
    const c = new THREE.Color(hex),
      n = g.attributes.position.count,
      a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
  }
  // crowns are smooth blobs shaded darker underneath; trunks are plain
  function shaded(geom, top, bottom, lump = 0.13) {
    let g = geom.clone();
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    g = mergeVertices(g, 1e-3);
    if (lump) {
      // irregular, leafy outline instead of a perfect ball
      g.computeBoundingSphere();
      const c = g.boundingSphere.center,
        pa = g.attributes.position,
        rr = rng(pa.count * 31 + 7);
      for (let i = 0; i < pa.count; i++) {
        const f = 1 + (rr() - 0.5) * lump;
        pa.setXYZ(
          i,
          c.x + (pa.getX(i) - c.x) * f,
          c.y + (pa.getY(i) - c.y) * f,
          c.z + (pa.getZ(i) - c.z) * f
        );
      }
    }
    g.computeVertexNormals();
    g = g.toNonIndexed();
    g.computeBoundingBox();
    const y0 = g.boundingBox.min.y,
      y1 = g.boundingBox.max.y,
      a = new THREE.Color(top),
      b = new THREE.Color(bottom),
      c = new THREE.Color();
    const p = g.attributes.position,
      col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const t = (p.getY(i) - y0) / (y1 - y0 || 1);
      c.copy(b).lerp(a, Math.pow(t, 0.8));
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.deleteAttribute('uv');
    return g;
  }
  /** A one-colour geometry without texture coordinates. */
  const plain = (geom, hex) => {
    const g = colored(geom, hex);
    g.deleteAttribute('uv');
    return g;
  };
  // ---- trees: leaf cards near the camera, simple crowns far away ---------------------------------------------
  // Near: crowns of crossed leaf cards textured with photographed leaves (M.foliage: compound leaves for round crowns
  // such as neem and sheesham, long single leaves for the columnar Ashoka, fronds for date palms), bark on trunk and
  // branches. Far: one low-poly crown per tree in the average leaf colour (M.treeFar). Both are instanced per 600 m
  // patch; each patch shows one or the other by its distance from the camera (lodItems, updateLod).
  const ATLAS = { compound: [0, 0.5], single: [0.5, 0.5], frond: [0, 0], bark: [0.5, 0] }; // atlas cells (u0, v0), .5 wide
  /** Short for new THREE.Vector3. */
  const V = (x, y, z) => new THREE.Vector3(x, y, z),
    UPV = V(0, 1, 0),
    ZV = V(0, 0, 1);
  /** Point a geometry's texture coordinates at one cell of the foliage atlas. */
  function cellUV(g, cell, u0 = 0, u1 = 1, v0 = 0, v1 = 1) {
    const [cu, cv] = ATLAS[cell],
      uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++)
      uv.setXY(
        i,
        cu + (u0 + uv.getX(i) * (u1 - u0)) * 0.499 + 0.0005,
        cv + (v0 + uv.getY(i) * (v1 - v0)) * 0.499 + 0.0005
      );
    return g;
  }
  /** Vertex colours from a function of the position (darker low and inner leaves). */
  const tint = (g, f) => {
    const pa = g.attributes.position,
      col = new Float32Array(pa.count * 3);
    for (let i = 0; i < pa.count; i++) col.set(f(pa.getX(i), pa.getY(i), pa.getZ(i)), i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  };
  /** A geometry without an index (so pieces can be merged). */
  const flat = g => (g.index ? g.toNonIndexed() : g);
  function limb(r0, r1, from, to, seg = 6) {
    // a trunk or branch between two points, bark-textured
    const d = to.clone().sub(from),
      h = d.length();
    const g = cellUV(
      new THREE.CylinderGeometry(r1, r0, h, seg, 1, true),
      'bark',
      0,
      1,
      0,
      Math.min(1, h / 3)
    );
    g.translate(0, h / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UPV, d.normalize()));
    g.translate(from.x, from.y, from.z);
    return tint(flat(g), () => [0.95, 0.95, 0.95]);
  }
  function crown(cell, n, c, rx, ry, size, seed) {
    // n leaf clumps (two crossed cards each) on an ellipsoid
    const r = rng(seed),
      parts = [];
    for (let i = 0; i < n; i++) {
      const k = (i + 0.5) / n,
        phi = Math.acos(1 - 2 * k),
        th = PI * (1 + Math.sqrt(5)) * i;
      const d = V(Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th));
      const rad = 0.42 + 0.58 * Math.sqrt(r()),
        pos = V(d.x * rx * rad, d.y * ry * rad, d.z * rx * rad).add(c),
        sz = size * (0.8 + r() * 0.45);
      const q1 = new THREE.Quaternion()
        .setFromUnitVectors(ZV, d)
        .premultiply(new THREE.Quaternion().setFromAxisAngle(d, r() * 2 * PI));
      for (const q of [
        q1,
        q1.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UPV, PI / 2))
      ]) {
        const g = cellUV(new THREE.PlaneGeometry(sz, sz), cell);
        g.applyQuaternion(q);
        g.translate(pos.x, pos.y, pos.z);
        parts.push(flat(g));
      }
    }
    const g = mergeGeometries(parts),
      pa = g.attributes.position,
      nr = g.attributes.normal,
      v = V(0, 0, 0);
    for (let i = 0; i < pa.count; i++) {
      // light falls on the crown as on a ball
      v.set((pa.getX(i) - c.x) / rx, (pa.getY(i) - c.y) / ry, (pa.getZ(i) - c.z) / rx).normalize();
      v.y += 0.25;
      v.normalize();
      nr.setXYZ(i, v.x, v.y, v.z);
    }
    // lower and inner leaves darker (they get less light)
    return tint(g, (x, y, z) => {
      const t = THREE.MathUtils.clamp(((y - c.y) / ry) * 0.5 + 0.5, 0, 1),
        o = Math.min(1, Math.hypot((x - c.x) / rx, (y - c.y) / ry, (z - c.z) / rx));
      const sh = 0.5 + 0.32 * t + 0.22 * o;
      return [sh, sh, sh];
    });
  }
  function frond(len, wid, az, lift, droop) {
    // one palm frond: a bent card from the crown outwards
    const g = cellUV(new THREE.PlaneGeometry(len, wid, 6, 1), 'frond');
    const pa = g.attributes.position,
      uv = g.attributes.uv;
    for (let i = 0; i < pa.count; i++) {
      const x = pa.getX(i) + len / 2,
        z = pa.getY(i); // x: 0 at the trunk .. len at the tip; the card lies flat
      pa.setXYZ(i, x * Math.cos(lift), Math.sin(lift) * x - droop * x * x, z);
      uv.setX(i, ATLAS.frond[0] + (1 - x / len) * 0.499 + 0.0005); // the frond's stem is at the right of its cell
    }
    g.computeVertexNormals();
    g.rotateY(az);
    const nr = g.attributes.normal;
    for (let i = 0; i < nr.count; i++)
      nr.setXYZ(i, nr.getX(i) * 0.4, Math.abs(nr.getY(i)) + 0.6, nr.getZ(i) * 0.4);
    const out = flat(g);
    return tint(out, (x, y) => {
      const sh = 0.62 + 0.38 * THREE.MathUtils.clamp((y + 1.2) / 2.6, 0, 1);
      return [sh, sh, sh];
    });
  }
  /** Near version of each tree kind: leaf cards on branches (the leaf photo texture). */
  const treeNear = {
    /** Round crown (neem, sheesham): trunk, branches and leaf clumps. */
    round: () => {
      const parts = [limb(0.27, 0.17, V(0, 0, 0), V(0, 3.4, 0), 7)];
      for (let i = 0; i < 4; i++) {
        const a = (i * PI) / 2 + 0.4;
        parts.push(limb(0.13, 0.06, V(0, 3.1, 0), V(Math.cos(a) * 1.6, 5.2, Math.sin(a) * 1.6), 5));
      }
      parts.push(crown('compound', 34, V(0, 5.0, 0), 2.7, 2.15, 2.6, 21));
      return mergeGeometries(parts);
    },
    /** Columnar crown (Ashoka): tall narrow cluster of long leaves. */
    cone: () =>
      mergeGeometries([
        limb(0.2, 0.1, V(0, 0, 0), V(0, 7.6, 0), 6),
        crown('single', 30, V(0, 4.9, 0), 1.2, 3.7, 1.9, 22)
      ]),
    /** Date palm: trunk and a crown of fronds. */
    palm: () => {
      const parts = [limb(0.29, 0.2, V(0, 0, 0), V(0, 7.7, 0), 8)];
      for (let i = 0; i < 18; i++) {
        const top = i < 7;
        parts.push(
          frond(
            4.0,
            2.1,
            i * 2.4 + (top ? 0.3 : 0),
            top ? 0.75 : 0.22,
            top ? 0.1 : 0.085
          ).translate(0, 7.55, 0)
        );
      }
      return mergeGeometries(parts);
    }
  };
  /** Far version of each tree kind: one low-poly crown, cheap to draw. */
  const treeFar = {
    /** Round crown. */
    round: () =>
      mergeGeometries([
        plain(new THREE.CylinderGeometry(0.15, 0.26, 3.4, 5).translate(0, 1.7, 0), '#5f4630'),
        shaded(
          new THREE.IcosahedronGeometry(1, 1).scale(2.75, 2.15, 2.75).translate(0, 5.0, 0),
          '#8aa152',
          '#3f5426'
        )
      ]),
    /** Columnar crown. */
    cone: () =>
      mergeGeometries([
        plain(new THREE.CylinderGeometry(0.1, 0.18, 1.6, 5).translate(0, 0.8, 0), '#5d4029'),
        shaded(
          new THREE.IcosahedronGeometry(1, 1).scale(1.25, 3.7, 1.25).translate(0, 4.9, 0),
          '#62802e',
          '#2c4018'
        )
      ]),
    /** Date palm. */
    palm: () =>
      mergeGeometries([
        plain(new THREE.CylinderGeometry(0.2, 0.28, 7.6, 5).translate(0, 3.8, 0), '#8a6b45'),
        shaded(
          new THREE.IcosahedronGeometry(1, 1).scale(3.0, 0.9, 3.0).translate(0, 7.3, 0),
          '#62853a',
          '#33501f'
        )
      ])
  };
  // ---- running fountains: water drops on arcs from each jet, moved on the GPU (no work per frame) ----
  const fountainTime = { value: 0 };
  /** Fountain jets in the parks and on roundabouts: water drops on arcs, moved on the GPU. */
  function buildFountains() {
    if (!fountains.length) return;
    const N = 180,
      pos = new Float32Array(fountains.length * N * 3),
      prm = new Float32Array(fountains.length * N * 4),
      r = rng(77);
    fountains.forEach(([x, y, z, rad, h], f) => {
      for (let i = 0; i < N; i++) {
        const k = f * N + i;
        pos.set([x, y, z], k * 3);
        prm.set([r() * 2 * PI, r(), rad * (0.75 + r() * 0.35), h * (0.8 + r() * 0.3)], k * 4);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aP', new THREE.BufferAttribute(prm, 4));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    const m = new THREE.PointsMaterial({
      color: '#e3f4ff',
      size: 0.2,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      alphaMap: M.blob.alphaMap
    });
    /** Shader patch: each drop moves along its arc on the GPU (no work per frame in JavaScript). */
    m.onBeforeCompile = sh => {
      sh.uniforms.uFT = fountainTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aP;\nuniform float uFT;')
        .replace(
          '#include <begin_vertex>',
          'float fs = fract( uFT / 1.7 + aP.y );\nvec3 transformed = position + vec3( cos( aP.x ) * aP.z * fs, aP.w * 4.0 * fs * ( 1.0 - fs ), sin( aP.x ) * aP.z * fs );'
        );
    };
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    scene.add(pts);
    api.fountains = fountains.length;
  }
  // ---- people walking along the park paths (instanced; shown when the camera is close) ----
  let walkers = null;
  /** People walking along the park paths (instanced). */
  function buildWalkers() {
    if (!walkways.length) return;
    const r = rng(31),
      list = [];
    for (const [a, b] of walkways) {
      const len = a.distanceTo(b),
        n = Math.min(3, Math.floor(len / 22 + r()));
      for (let i = 0; i < n; i++)
        list.push({ a, b, len, t: r(), dir: r() < 0.5 ? 1 : -1, v: 1.0 + r() * 0.5, ph: r() * 6 });
    }
    if (!list.length) return;
    const parts = [
      colored(new THREE.BoxGeometry(0.16, 0.8, 0.16).translate(-0.1, 0.4, 0), '#3b3530'),
      colored(new THREE.BoxGeometry(0.16, 0.8, 0.16).translate(0.1, 0.4, 0), '#3b3530'),
      colored(new THREE.CylinderGeometry(0.2, 0.26, 0.78, 8).translate(0, 1.18, 0), '#ffffff'),
      colored(new THREE.SphereGeometry(0.13, 10, 8).translate(0, 1.72, 0), '#c99a73')
    ].map(g => {
      g.deleteAttribute('uv');
      return g;
    });
    const im = new THREE.InstancedMesh(
      mergeGeometries(parts),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }),
      list.length
    );
    const CLOTHES = [
        '#f2efe6',
        '#6f8fb5',
        '#b9a27c',
        '#46505c',
        '#8a4b3c',
        '#e7d3b0',
        '#3d6b55',
        '#c45b7a',
        '#ffffff'
      ],
      c = new THREE.Color();
    list.forEach((w, i) => im.setColorAt(i, c.set(CLOTHES[(r() * CLOTHES.length) | 0])));
    im.castShadow = true;
    im.frustumCulled = false;
    scene.add(im);
    walkers = {
      im,
      list,
      m4: new THREE.Matrix4(),
      q: new THREE.Quaternion(),
      p: new THREE.Vector3(),
      s: new THREE.Vector3(1, 1, 1)
    };
    api.walkers = list.length;
  }
  /** Move the walkers along their paths by dt seconds. */
  function stepWalkers(dt) {
    if (!walkers) return;
    const near = camera.position.distanceTo(controls.target) < 700;
    walkers.im.visible = near;
    if (!near) return;
    const { im, list, m4, q, p, s } = walkers,
      now = performance.now() / 1000;
    list.forEach((w, i) => {
      w.t += (w.dir * w.v * dt) / w.len;
      if (w.t > 1) {
        w.t = 1;
        w.dir = -1;
      } else if (w.t < 0) {
        w.t = 0;
        w.dir = 1;
      }
      p.lerpVectors(w.a, w.b, w.t);
      p.y += Math.abs(Math.sin(now * 5.5 * w.v + w.ph)) * 0.04;
      const dx = (w.b.x - w.a.x) * w.dir,
        dz = (w.b.z - w.a.z) * w.dir;
      q.setFromAxisAngle(UPV, Math.atan2(dx, dz));
      im.setMatrixAt(i, m4.compose(p, q, s));
    });
    im.instanceMatrix.needsUpdate = true;
  }
  // level of detail: each item shows its `near` objects while the camera is within d metres of c, otherwise `far`
  const lodItems = [];
  /** How far detail is drawn: further on high quality, nearer on fast or weak devices. */
  const lodScale = () =>
    (api.quality === 'high' ? 1.4 : api.quality === 'fast' ? 0.55 : 1) * (lowEnd ? 0.6 : 1);
  /**
   * Switch each tree and house-detail patch between its near and far version by distance to the
   * camera.
   */
  function updateLod(force) {
    const cp = camera.position,
      k = lodScale();
    for (const it of lodItems) {
      const dd = cp.distanceTo(it.c),
        lim = it.d * k,
        near = it.on ? dd < lim * 1.08 : dd < lim;
      if (near === it.on && !force) continue;
      it.on = near;
      for (const o of it.near) o.visible = near;
      for (const o of it.far) o.visible = !near;
    }
  }
  /** Trees, street lights and parked cars as instanced meshes (one draw call per kind). */
  function buildInstances() {
    const r = rng(5),
      m4 = new THREE.Matrix4(),
      q = new THREE.Quaternion(),
      s = new THREE.Vector3(),
      p = new THREE.Vector3(),
      c = new THREE.Color();
    // nothing stands on a road: drop trees whose trunk and lamps whose pole fall on asphalt (median openings, junctions,
    // the narrow strips by the gate, bends where a carriageway line is a little off)
    let dropped = 0;
    for (const type of Object.keys(trees)) {
      const n0 = trees[type].length;
      trees[type] = trees[type].filter(t => !onAsphalt(t[0], -t[2], 0.4));
      dropped += n0 - trees[type].length;
    }
    for (const kind of Object.keys(lamps)) {
      const n0 = lamps[kind].length;
      lamps[kind] = lamps[kind].filter(l => !onAsphalt(l[0], -l[2], 0.25));
      dropped += n0 - lamps[kind].length;
    }
    api.furnitureOffRoad = dropped;
    // trees, instanced per 600 m patch, near and far versions (if the leaf texture did not load: far version only)
    const near = M.foliageOk
      ? { round: treeNear.round(), cone: treeNear.cone(), palm: treeNear.palm() }
      : null;
    const far = { round: treeFar.round(), cone: treeFar.cone(), palm: treeFar.palm() };
    const PATCH = 600,
      patches = new Map();
    for (const type of Object.keys(trees))
      for (const t of trees[type]) {
        const key = Math.floor(t[0] / PATCH) + ',' + Math.floor(t[2] / PATCH);
        let pa = patches.get(key);
        if (!pa) patches.set(key, (pa = { x: 0, y: 0, z: 0, n: 0, types: {} }));
        pa.x += t[0];
        pa.y += t[1];
        pa.z += t[2];
        pa.n++;
        (pa.types[type] || (pa.types[type] = [])).push(t);
      }
    for (const pa of patches.values()) {
      const item = {
        c: new THREE.Vector3(pa.x / pa.n, pa.y / pa.n, pa.z / pa.n),
        near: [],
        far: [],
        d: 720,
        on: null
      };
      for (const [type, list] of Object.entries(pa.types)) {
        const inst = list.map(t => {
          const sc = t[3] * (0.85 + r() * 0.3);
          q.setFromAxisAngle(UPV, r() * 2 * PI);
          return [
            m4.compose(p.set(t[0], t[1], t[2]), q, s.set(sc, sc * (0.9 + r() * 0.25), sc)).clone(),
            c.setHSL(0.24 + r() * 0.08, 0.22, 0.8 + r() * 0.18).clone()
          ];
        });
        for (const lvl of near ? ['near', 'far'] : ['far']) {
          const im = new THREE.InstancedMesh(
            lvl === 'near' ? near[type] : far[type],
            lvl === 'near' ? M.foliage : M.treeFar,
            list.length
          );
          inst.forEach(([m, col], i) => {
            im.setMatrixAt(i, m);
            im.setColorAt(i, col);
          });
          im.castShadow = true;
          im.receiveShadow = true;
          im.computeBoundingSphere();
          scene.add(im);
          item[lvl].push(im);
        }
      }
      if (near) lodItems.push(item);
    }
    api.treePatches = patches.size;
    buildFountains();
    buildWalkers();
    // a soft round shadow on the ground under every tree (the sun's shadow falls to one side; this grounds the trunk)
    const R = { round: 3.0, cone: 1.7, palm: 2.0 },
      under = [];
    for (const type of Object.keys(trees)) for (const t of trees[type]) under.push([t, R[type]]);
    if (under.length && !lowEnd) {
      const bg = new THREE.CircleGeometry(1, 18);
      bg.rotateX(-PI / 2);
      const bm = new THREE.InstancedMesh(bg, M.blob, under.length);
      under.forEach(([t, rad], i) =>
        bm.setMatrixAt(
          i,
          m4.compose(p.set(t[0], t[1] + 0.035, t[2]), q.identity(), s.setScalar(rad * t[3]))
        )
      );
      bm.renderOrder = 1;
      scene.add(bm);
    }
    // lamps
    const poleGeo = mergeGeometries([
      new THREE.CylinderGeometry(0.08, 0.14, 9, 6).translate(0, 4.5, 0),
      new THREE.BoxGeometry(2.2, 0.12, 0.12).translate(1.05, 8.9, 0)
    ]);
    const headGeo = new THREE.BoxGeometry(0.85, 0.2, 0.38).translate(2.05, 8.78, 0);
    const parkPole = new THREE.CylinderGeometry(0.06, 0.09, 3.8, 6).translate(0, 1.9, 0),
      parkHead = new THREE.SphereGeometry(0.28, 10, 8).translate(0, 4.0, 0);
    /** Instanced lamp posts and their lamp heads. */
    const mk = (list, gp, gh) => {
      if (!list.length) return;
      const a = new THREE.InstancedMesh(gp, M.darkSteel, list.length),
        b = new THREE.InstancedMesh(gh, M.lampOn, list.length);
      list.forEach((l, i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), l[3]);
        m4.compose(p.set(l[0], l[1], l[2]), q, s.set(1, 1, 1));
        a.setMatrixAt(i, m4);
        b.setMatrixAt(i, m4);
      });
      a.castShadow = true;
      scene.add(a, b);
    };
    mk(lamps.street, poleGeo, headGeo);
    mk(lamps.park, parkPole, parkHead);
    // parked cars
    if (staticCars.length) {
      const cm = new THREE.InstancedMesh(
        carGeometry(),
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.3 }),
        staticCars.length
      );
      staticCars.forEach((t, i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t[3]);
        cm.setMatrixAt(i, m4.compose(p.set(t[0], t[1] + 0.03, t[2]), q, s.set(1, 1, 1)));
        cm.setColorAt(i, c.set(t[4] || CAR_COLORS[(i * 7) % CAR_COLORS.length]));
      });
      cm.castShadow = true;
      scene.add(cm);
    }
  }
  const CAR_COLORS = [
    '#f2f2f2',
    '#c7c9cc',
    '#1e1e20',
    '#a3262a',
    '#2a4f8f',
    '#f2f2f2',
    '#6b6f75',
    '#d9c39a',
    '#ffffff'
  ];
  /** A small sedan (body from its side profile, glass, wheels, lamps) as one geometry. */
  function carGeometry() {
    /** Extrude a side profile across the car's width. */
    const side = (pts, depth, bevel) => {
      const sh = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
      const g = new THREE.ExtrudeGeometry(sh, {
        depth: depth - 2 * bevel,
        bevelEnabled: bevel > 0,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 1,
        curveSegments: 1
      });
      g.translate(0, 0, -(depth - 2 * bevel) / 2);
      g.deleteAttribute('uv');
      return g;
    };
    const body = side(
      [
        [-2.18, 0.3],
        [2.18, 0.3],
        [2.2, 0.62],
        [2.05, 0.8],
        [1.05, 0.9],
        [0.42, 1.36],
        [-0.95, 1.38],
        [-1.62, 0.94],
        [-2.15, 0.9],
        [-2.22, 0.6]
      ],
      1.72,
      0.08
    );
    const glass = side(
      [
        [1.06, 1.01],
        [0.49, 1.41],
        [-0.98, 1.43],
        [-1.6, 1.03]
      ],
      1.74,
      0
    ); // a little outside the body's bevel so the windscreens show
    const parts = [colored(body, '#ffffff'), colored(glass, '#1d252c')];
    parts.push(colored(new THREE.BoxGeometry(0.06, 0.12, 1.4).translate(2.24, 0.55, 0), '#e9e4d2')); // grille and lamps
    parts.push(colored(new THREE.BoxGeometry(0.06, 0.14, 1.5).translate(-2.25, 0.7, 0), '#7a1414'));
    for (const [x, z] of [
      [-1.36, 0.78],
      [1.32, 0.78],
      [-1.36, -0.78],
      [1.32, -0.78]
    ]) {
      parts.push(
        colored(
          new THREE.CylinderGeometry(0.33, 0.33, 0.24, 12).rotateX(PI / 2).translate(x, 0.33, z),
          '#141414'
        )
      );
      parts.push(
        colored(
          new THREE.CylinderGeometry(0.19, 0.19, 0.26, 8).rotateX(PI / 2).translate(x, 0.33, z),
          '#9ea3a8'
        )
      );
    }
    return mergeGeometries(
      parts.map(g => {
        const n = g.index ? g.toNonIndexed() : g;
        if (n.attributes.uv) n.deleteAttribute('uv');
        return n;
      })
    );
  }
  /** Moving cars: paths along the roads (keeping left, in lane, one-way roads respected). */
  function buildCars(features) {
    const paths = [];
    for (const f of features) {
      const pr = f.properties;
      if (
        !['main', 'divider', 'divider_half', 'road110', 'road85', 'service', 'collector'].includes(
          pr.class
        )
      )
        continue;
      const pts = f.geometry.coordinates.map(c => P(c[0], c[1]));
      let len = 0;
      const cum = [0];
      for (let i = 1; i < pts.length; i++) {
        len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        cum.push(len);
      }
      if (len > 120)
        paths.push({
          pts,
          cum,
          len,
          w: pr.width_m || 12,
          main: pr.class === 'main',
          oneway: !!pr.oneway,
          edges: pr.oneway ? carriageEdges(pr) : null
        });
    }
    const r = rng(11),
      cars = [];
    for (const pa of paths) {
      const n = Math.floor(pa.len / (pa.main ? 45 : 110));
      for (let i = 0; i < n; i++) {
        const dir = pa.main || pa.oneway ? 1 : r() < 0.5 ? 1 : -1;
        // two lanes each way on the main road; on two-way roads traffic keeps to the left, as in Pakistan
        // (one-way: the two lanes between the inner and outer edge of the carriageway; a dual road's 85 ft halves are
        // not centred on their line, the centre median takes a strip on the right)
        const lane = pa.edges
          ? (pa.edges[0] + pa.edges[1]) / 2 +
            ((r() < 0.5 ? -1 : 1) * (pa.edges[1] - pa.edges[0])) / 4
          : pa.main || pa.oneway
            ? ((r() < 0.5 ? -1 : 1) * pa.w) / 4
            : (dir * pa.w) / 4;
        cars.push({ pa, s: r() * pa.len, v: (pa.main ? 11 : 8) + r() * 5, dir, lane });
      }
    }
    if (!cars.length) return;
    const body = new THREE.InstancedMesh(
      carGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.35 }),
      cars.length
    );
    const lights = new THREE.InstancedMesh(
      mergeGeometries([
        new THREE.BoxGeometry(0.1, 0.18, 0.35).translate(2.16, 0.72, 0.6),
        new THREE.BoxGeometry(0.1, 0.18, 0.35).translate(2.16, 0.72, -0.6)
      ]),
      M.lampOn,
      cars.length
    );
    const c = new THREE.Color();
    cars.forEach((car, i) => body.setColorAt(i, c.set(CAR_COLORS[(i * 5) % CAR_COLORS.length])));
    body.castShadow = true;
    scene.add(body, lights);
    carSystem = { cars, body, lights };
    stepCars(0);
  }
  const _m = new THREE.Matrix4(),
    _q = new THREE.Quaternion(),
    _p = new THREE.Vector3(),
    _s = new THREE.Vector3(1, 1, 1),
    _up = new THREE.Vector3(0, 1, 0);
  // a point of a path at distance s along it (clamped to the path), and the path's unit direction there
  function pathAt(pa, s) {
    s = Math.max(0, Math.min(pa.len, s));
    let k = 1;
    while (k < pa.cum.length - 1 && pa.cum[k] < s) k++;
    const a = pa.pts[k - 1],
      b = pa.pts[k],
      seg = pa.cum[k] - pa.cum[k - 1] || 1,
      t = (s - pa.cum[k - 1]) / seg;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
  /** Move every car along its path by dt seconds and turn it smoothly. */
  function stepCars(dt) {
    if (!carSystem) return;
    const { cars, body, lights } = carSystem;
    cars.forEach((car, i) => {
      const pa = car.pa;
      car.s = (car.s + car.v * dt * car.dir + pa.len) % pa.len;
      // the heading is taken over 8 m of the road, so a car turns smoothly through a bend in the centre line instead
      // of snapping to each segment (which left it standing across the lanes at a junction)
      const c = pathAt(pa, car.s),
        f = pathAt(pa, car.s + 4),
        r = pathAt(pa, car.s - 4);
      let dx = f[0] - r[0],
        dy = f[1] - r[1];
      const L = Math.hypot(dx, dy) || 1;
      dx /= L;
      dy /= L;
      const x = c[0] - dy * car.lane,
        y = c[1] + dx * car.lane;
      _q.setFromAxisAngle(_up, Math.atan2(dy * car.dir, dx * car.dir));
      _m.compose(_p.set(x, Y.road, -y), _q, _s);
      body.setMatrixAt(i, _m);
      lights.setMatrixAt(i, _m);
    });
    body.instanceMatrix.needsUpdate = true;
    lights.instanceMatrix.needsUpdate = true;
  }

  // ---- labels --------------------------------------------------------------------
  const lmLabels = [],
    blockLabels = [],
    plotLabelPool = [];
  /** A floating HTML label (CSS2D) with a class and accent colour. */
  function label(text, cls, color) {
    const d = document.createElement('div');
    d.className = cls;
    d.textContent = text;
    if (color) d.style.setProperty('--k', color);
    return new CSS2DObject(d);
  }
  /** Floating labels for the facilities (with icons) and the blocks. */
  function buildLabels() {
    for (const lm of api.landmarks) {
      if (lm.kind === 'roundabout' && !lm.monument) continue;
      const o = label(lm.name, 's3d-lbl', KIND_COLOR[lm.kind]);
      if (KIND_ICON[lm.kind]) {
        const ic = document.createElement('span');
        ic.className = 's3d-ic';
        ic.textContent = KIND_ICON[lm.kind];
        o.element.prepend(ic);
      }
      o.position.copy(lm._center).setY(lm._top + 4);
      o.userData.lm = lm;
      scene.add(o);
      lmLabels.push(o);
      passToMap(o.element, () => selectLandmark(lm.id));
    }
    const sums = {};
    for (const p of api.plots) {
      const s = sums[p.block] || (sums[p.block] = [0, 0, 0]);
      s[0] += p._c[0];
      s[1] += p._c[1];
      s[2]++;
    }
    for (const b in sums) {
      const L = b.slice(-1),
        s = sums[b],
        c = blockCentres && blockCentres[L] ? blockCentres[L] : [s[0] / s[2], s[1] / s[2]];
      const o = label(b.toUpperCase(), 's3d-blk');
      o.position.set(c[0], 70, -c[1]);
      o.userData.block = L;
      scene.add(o);
      blockLabels.push(o);
      o.element.style.pointerEvents = 'auto';
      o.element.style.cursor = 'pointer';
      passToMap(o.element, () => {
        flyToBlock(L);
        if (opts.onBlock) opts.onBlock(blockStats(L));
      });
    }
    for (const f of api._context || []) {
      const [e, n] = P(...f.geometry.coordinates),
        o = label(f.properties.name, 's3d-ctx');
      o.position.set(e, 40, -n);
      scene.add(o);
      blockLabels.push(o);
    }
    for (let i = 0; i < 160; i++) {
      const o = label('', 's3d-pn');
      o.visible = false;
      scene.add(o);
      plotLabelPool.push(o);
    }
  }
  let lastPlotLabelUpdate = 0;

  // ---- plot corner markers: small concrete survey pillars (white, red top) at the corners of vacant plots, as set out
  // on site; built plots have their boundary wall instead. Instanced per 300 m patch, drawn only near the camera. ----
  function buildCornerMarkers() {
    const cell = 0.9,
      seen = new Map(),
      patches = new Map(),
      PATCH = 300;
    for (const p of api.plots) {
      if (p.built) continue;
      const r = p._ring,
        n = r.length;
      for (let i = 0; i < n; i++) {
        const a = r[(i + n - 1) % n],
          b = r[i],
          c = r[(i + 1) % n];
        const t = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]),
          turn = Math.abs(Math.atan2(Math.sin(t), Math.cos(t)));
        if (turn < 0.4) continue; // not a real corner (a bend in a curved edge)
        const key = Math.round(b[0] / cell) + ',' + Math.round(b[1] / cell);
        if (seen.has(key)) continue;
        seen.set(key, 1);
        const pk = Math.floor(b[0] / PATCH) + ',' + Math.floor(b[1] / PATCH);
        let pa = patches.get(pk);
        if (!pa) patches.set(pk, (pa = []));
        pa.push(b);
      }
    }
    const geo = mergeGeometries(
      [
        colored(new THREE.BoxGeometry(0.22, 0.42, 0.22).translate(0, 0.21, 0), '#e9e4d8'),
        colored(new THREE.BoxGeometry(0.23, 0.08, 0.23).translate(0, 0.46, 0), '#b8362a')
      ].map(g => {
        g.deleteAttribute('uv');
        return g;
      })
    );
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }),
      m4 = new THREE.Matrix4();
    for (const pts of patches.values()) {
      const im = new THREE.InstancedMesh(geo, mat, pts.length);
      let cx = 0,
        cz = 0;
      pts.forEach((q, i) => {
        im.setMatrixAt(i, m4.makeTranslation(q[0], Y.plotTop - 0.05, -q[1]));
        cx += q[0];
        cz -= q[1];
      });
      im.castShadow = true;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      im.visible = false;
      scene.add(im);
      lodItems.push({
        c: new THREE.Vector3(cx / pts.length, Y.plotTop, cz / pts.length),
        near: [im],
        far: [],
        d: 330,
        on: null
      });
    }
    api.cornerMarkers = seen.size;
  }

  // ---- plot numbers painted on the ground of vacant plots when the camera is close (floating tags stay for plots
  // with a house, whose number the house would hide). One mesh; the numbers are drawn into a texture atlas. ----
  const GN = { cols: 8, rows: 24, cw: 256, ch: 64 };
  const gnCanvas = document.createElement('canvas');
  gnCanvas.width = GN.cols * GN.cw;
  gnCanvas.height = GN.rows * GN.ch;
  const gnCtx = gnCanvas.getContext('2d');
  const gnTex = new THREE.CanvasTexture(gnCanvas);
  gnTex.colorSpace = THREE.SRGBColorSpace;
  gnTex.anisotropy = 8;
  const gnSlots = new Map(),
    gnUse = new Map(),
    gnFree = [...Array(GN.cols * GN.rows).keys()].reverse();
  const gnMesh = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({
      map: gnTex,
      transparent: true,
      depthWrite: false,
      toneMapped: false
    })
  );
  gnMesh.renderOrder = 2;
  gnMesh.frustumCulled = false;
  gnMesh.visible = false;
  scene.add(gnMesh);
  let gnKey = '';
  /** A free slot in the ground-number texture for a plot (reusing the oldest when full). */
  function gnSlot(p, now) {
    let sl = gnSlots.get(p.id);
    if (sl == null) {
      if (gnFree.length) sl = gnFree.pop();
      else {
        let old = null,
          t = Infinity;
        for (const [id, x] of gnSlots) {
          const u = gnUse.get(x) || 0;
          if (u < t) {
            t = u;
            old = id;
          }
        }
        sl = gnSlots.get(old);
        gnSlots.delete(old);
      }
      gnSlots.set(p.id, sl);
      const x = (sl % GN.cols) * GN.cw,
        y = Math.floor(sl / GN.cols) * GN.ch,
        text = String(p.plot_no).replace(/\s*\([^)]*\)/, '');
      gnCtx.clearRect(x, y, GN.cw, GN.ch);
      let size = 44;
      gnCtx.font = `800 ${size}px "Plus Jakarta Sans","Segoe UI",sans-serif`;
      while (gnCtx.measureText(text).width > GN.cw - 18 && size > 18) {
        size -= 2;
        gnCtx.font = `800 ${size}px "Plus Jakarta Sans","Segoe UI",sans-serif`;
      }
      gnCtx.textAlign = 'center';
      gnCtx.textBaseline = 'middle';
      gnCtx.lineJoin = 'round';
      gnCtx.lineWidth = 8;
      gnCtx.strokeStyle = 'rgba(52,38,22,.8)';
      gnCtx.strokeText(text, x + GN.cw / 2, y + GN.ch / 2 + 2);
      gnCtx.fillStyle = '#fff4dc';
      gnCtx.fillText(text, x + GN.cw / 2, y + GN.ch / 2 + 2);
      gnTex.needsUpdate = true;
    }
    gnUse.set(sl, now);
    return sl;
  }
  function updateGroundNumbers(list, now) {
    // numbers are turned to read the right way up from where the camera looks (in steps of 45 degrees)
    const fx = controls.target.x - camera.position.x,
      fy = -(controls.target.z - camera.position.z),
      fl = Math.hypot(fx, fy) || 1;
    const view = Math.round(Math.atan2(fy, fx) / (PI / 4));
    const key = view + ':' + list.map(p => p.id).join(',');
    if (key === gnKey) {
      gnMesh.visible = list.length > 0;
      return;
    }
    gnKey = key;
    const pos = [],
      uv = [],
      idx = [],
      y = Y.plotTop + 0.03;
    for (const p of list) {
      const sl = gnSlot(p, now),
        r = p._ring,
        [cx, cy] = p._c;
      let best = 0,
        ang = 0;
      for (let i = 0; i < r.length; i++) {
        const a = r[i],
          b = r[(i + 1) % r.length],
          l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l > best) {
          best = l;
          ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        }
      }
      let ux = Math.cos(ang),
        uy = Math.sin(ang),
        vx = -uy,
        vy = ux;
      if ((vx * fx) / fl + (vy * fy) / fl < 0) {
        ux = -ux;
        uy = -uy;
        vx = -vx;
        vy = -vy;
      } // text top away from the camera
      let u0 = Infinity,
        u1 = -Infinity,
        v0 = Infinity,
        v1 = -Infinity;
      for (const [x, z] of r) {
        const du = (x - cx) * ux + (z - cy) * uy,
          dv = (x - cx) * vx + (z - cy) * vy;
        u0 = Math.min(u0, du);
        u1 = Math.max(u1, du);
        v0 = Math.min(v0, dv);
        v1 = Math.max(v1, dv);
      }
      let w = Math.min((u1 - u0) * 0.8, 8.5),
        h = w / 4;
      if (h > (v1 - v0) * 0.55) {
        h = (v1 - v0) * 0.55;
        w = h * 4;
      }
      const col = sl % GN.cols,
        row = Math.floor(sl / GN.cols),
        U0 = col / GN.cols,
        U1 = (col + 1) / GN.cols,
        V1 = 1 - row / GN.rows,
        V0 = 1 - (row + 1) / GN.rows,
        k = pos.length / 3;
      for (const [su, sv, tu, tv] of [
        [-1, -1, U0, V0],
        [1, -1, U1, V0],
        [1, 1, U1, V1],
        [-1, 1, U0, V1]
      ]) {
        const x = cx + (ux * su * w) / 2 + (vx * sv * h) / 2,
          z = cy + (uy * su * w) / 2 + (vy * sv * h) / 2;
        pos.push(x, y, -z);
        uv.push(tu, tv);
      }
      idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    gnMesh.geometry.dispose();
    gnMesh.geometry = g;
    gnMesh.visible = list.length > 0;
  }
  /** Show the labels near the camera and hide the rest, and the plot numbers when close. */
  function updateLabels(now) {
    const dist = camera.position.distanceTo(controls.target);
    for (const o of blockLabels) o.visible = api.labels && dist > 650;
    for (const o of lmLabels) {
      const d = camera.position.distanceTo(o.position),
        lm = o.userData.lm;
      const major = ['hospital', 'gate', 'nala'].includes(lm.kind) || lm.monument === 'clocktower';
      const minor = lm.kind === 'park' || lm.kind === 'roundabout';
      o.visible =
        api.labels &&
        (major ? dist < 3200 && d < 3600 : dist < (minor ? 700 : 1250) && d < (minor ? 900 : 1500));
    }
    if (now - lastPlotLabelUpdate < 220) return;
    lastPlotLabelUpdate = now;
    let used = 0;
    if (api.labels && dist < 360) {
      const t = controls.target,
        R = Math.min(240, dist * 0.75),
        cx = t.x,
        cy = -t.z,
        near = [];
      for (let gx = Math.floor((cx - R) / CELL); gx <= Math.floor((cx + R) / CELL); gx++)
        for (let gy = Math.floor((cy - R) / CELL); gy <= Math.floor((cy + R) / CELL); gy++) {
          const list = grid.get(gx + ',' + gy);
          if (!list) continue;
          for (const p of list) {
            const d = Math.hypot(p._c[0] - cx, p._c[1] - cy);
            if (d < R) near.push([d, p]);
          }
        }
      near.sort((a, b) => a[0] - b[0]);
      const ground = [];
      for (const [, p] of near) {
        if (!p.built && ground.length < GN.cols * GN.rows)
          ground.push(p); // vacant: number painted on the ground
        else if (p.built && used < plotLabelPool.length) {
          const o = plotLabelPool[used++];
          o.element.textContent = p.plot_no;
          o.position.set(p._c[0], Y.plotTop + 0.4, -p._c[1]);
          o.visible = true;
        }
      }
      updateGroundNumbers(ground, now);
    } else if (gnMesh.visible) {
      gnMesh.visible = false;
      gnKey = '';
    }
    for (let i = used; i < plotLabelPool.length; i++) plotLabelPool[i].visible = false;
  }

  // ---- selection -------------------------------------------------------------------
  const selGroup = new THREE.Group();
  scene.add(selGroup);
  const beamMat = new THREE.MeshBasicMaterial({
    color: '#ffd84d',
    transparent: true,
    opacity: 0.28,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const hoverLine = new THREE.LineLoop(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: '#ffffff' })
  );
  hoverLine.visible = false;
  scene.add(hoverLine);
  /** Remove the selection outline and beam. */
  function clearSelGroup() {
    while (selGroup.children.length) {
      const o = selGroup.children.pop();
      if (o.geometry) o.geometry.dispose();
    }
  }
  /** A soft light beam marking the selected plot or facility. */
  function beam(x, z, y0, h) {
    const b = new THREE.Mesh(
      new THREE.CylinderGeometry(0.7, 0.7, h, 16, 1, true).translate(0, h / 2, 0),
      beamMat
    );
    b.position.set(x, y0, z);
    b.userData.beam = true;
    selGroup.add(b);
  }
  /** Select a plot by id: outline, beam, side panel, and fly the camera to it. */
  function select(id, fly = true) {
    const p = byId.get(+id);
    if (!p) return null;
    clearSelGroup();
    api.selected = { plot: p.id };
    const it = plotItem(
      { geometry: { coordinates: [[...p._ring.map(([e, n]) => [e / KX + LON0, n / KY + LAT0])]] } },
      0,
      -0.15
    );
    const g = padGeometry([it], Y.plotBase, Y.plotTop + 0.35);
    const col = g.attributes.color.array;
    for (let i = 0; i < col.length; i += 3) col.set([1, 0.85, 0.3], i);
    selGroup.add(
      new THREE.Mesh(
        g,
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          emissive: '#ffb800',
          emissiveIntensity: 0.55,
          roughness: 0.5
        })
      )
    );
    beam(p._c[0], -p._c[1], Y.plotTop, 70);
    if (fly) flyTo(new THREE.Vector3(p._c[0], 0, -p._c[1]), 170);
    if (opts.onPick) opts.onPick(publicProps(p));
    return publicProps(p);
  }
  /** Select a facility by id: outline, beam, side panel, and fly to it. */
  function selectLandmark(id, fly = true) {
    const lm = lmById.get(+id);
    if (!lm) return null;
    clearSelGroup();
    api.selected = { landmark: lm.id };
    const box = new THREE.BoxGeometry(lm._L + 2, lm._top + 2, lm._W + 2).translate(
      0,
      (lm._top + 2) / 2,
      0
    );
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(box),
      new THREE.LineBasicMaterial({ color: '#ffd84d' })
    );
    edges.position.copy(lm._center);
    edges.rotation.y = lm._group.rotation.y;
    selGroup.add(edges);
    beam(lm._center.x, lm._center.z, lm._top + 2, 60);
    if (fly)
      flyTo(
        lm._center.clone().setY(0),
        Math.max(110, Math.max(lm._L, lm._W) * 1.9 + lm._top * 1.5)
      );
    const out = publicLm(lm);
    if (opts.onPick) opts.onPick(out);
    return out;
  }
  /** Unselect everything. */
  function clearSelection() {
    clearSelGroup();
    api.selected = null;
  }
  /** A plot's properties without the internal fields (names starting with _). */
  const publicProps = p => {
    const o = {};
    for (const k in p) if (k[0] !== '_') o[k] = p[k];
    return o;
  };
  /** A facility's properties for the side panel. */
  const publicLm = lm =>
    Object.assign(publicProps(lm), {
      landmark: true,
      type_label: KIND_LABEL[lm.kind] || lm.kind,
      height_m: lm.kind === 'nala' ? null : Math.round(lm._top)
    });

  // ---- picking -------------------------------------------------------------------
  const ray = new THREE.Raycaster();
  ray.firstHitOnly = true;
  const ndc = new THREE.Vector2();
  /** What lies under a screen point: a plot (or house), a facility, or nothing. */
  function pickAt(cx, cy) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, (-(cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(pickables, false);
    for (const h of hits) {
      const o = h.object;
      if (o.userData.plots && h.face) {
        const pl = api.plots[o.geometry.attributes.pid.array[h.face.a]];
        if (pl) return { plot: pl };
        continue;
      }
      if (o.userData.landmarks && h.face)
        return { lm: lmById.get(o.geometry.attributes.lmid.array[h.face.a]) };
      if (o.userData.lm) return { lm: lmById.get(o.userData.lm) };
    }
    return null;
  }
  let down = null,
    hoverT = 0,
    labelDown = null;
  // Site names and block letters can be clicked, but a drag that starts on one must still pan, turn or tilt the map
  // (before, a drag that began on a label did nothing). The press is passed on to the map; a press that does not
  // move is the label's click.
  function passToMap(elm, action) {
    elm.addEventListener('pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();
      labelDown = { x: e.clientX, y: e.clientY, action };
      renderer.domElement.dispatchEvent(new PointerEvent('pointerdown', e));
    });
    elm.addEventListener('pointerup', e => labelUp(e));
    elm.addEventListener('contextmenu', e => e.preventDefault());
  }
  /** End of a press on a label: a click (no movement) runs the label's action. */
  function labelUp(e) {
    if (!labelDown) return false;
    const ld = labelDown;
    labelDown = null;
    down = null;
    if (Math.hypot(e.clientX - ld.x, e.clientY - ld.y) <= 6) ld.action();
    return true;
  }
  renderer.domElement.addEventListener('pointerdown', e => {
    down = [e.clientX, e.clientY];
  });
  renderer.domElement.addEventListener('pointerup', e => {
    if (labelUp(e)) return;
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6 || !built) {
      down = null;
      return;
    }
    down = null;
    const h = pickAt(e.clientX, e.clientY);
    if (h && h.plot) select(h.plot.id, false);
    else if (h && h.lm) selectLandmark(h.lm.id, false);
    else {
      clearSelection();
      if (opts.onPick) opts.onPick(null);
    }
  });
  renderer.domElement.addEventListener('pointermove', e => {
    if (!built || e.buttons) return;
    const now = performance.now();
    if (now - hoverT < 70) return;
    hoverT = now;
    const h = pickAt(e.clientX, e.clientY);
    const r = renderer.domElement.getBoundingClientRect(),
      pos = { x: e.clientX - r.left, y: e.clientY - r.top };
    if (h && h.plot) {
      const ring = h.plot._ring,
        a = new Float32Array(ring.length * 3);
      ring.forEach((q, i) => a.set([q[0], Y.plotTop + 0.06, -q[1]], i * 3));
      hoverLine.geometry.setAttribute('position', new THREE.BufferAttribute(a, 3));
      hoverLine.geometry.computeBoundingSphere();
      hoverLine.visible = true;
      renderer.domElement.style.cursor = 'pointer';
      if (opts.onHover) opts.onHover(publicProps(h.plot), pos);
    } else if (h && h.lm) {
      hoverLine.visible = false;
      renderer.domElement.style.cursor = 'pointer';
      if (opts.onHover) opts.onHover(publicLm(h.lm), pos);
    } else {
      hoverLine.visible = false;
      renderer.domElement.style.cursor = '';
      if (opts.onHover) opts.onHover(null, pos);
    }
  });
  renderer.domElement.addEventListener('pointerleave', () => {
    hoverLine.visible = false;
    if (opts.onHover) opts.onHover(null);
  });

  // ---- camera ------------------------------------------------------------------------
  let flight = null;
  const sph = new THREE.Spherical();
  /**
   * Fly the camera smoothly to look at target from dist metres, at the given tilt and direction.
   */
  function flyTo(target, dist, polar, azimuth, dur = 1.3) {
    const off = camera.position.clone().sub(controls.target);
    sph.setFromVector3(off);
    const from = { t: controls.target.clone(), r: sph.radius, phi: sph.phi, th: sph.theta };
    let th = azimuth == null ? sph.theta : azimuth;
    while (th - from.th > PI) th -= 2 * PI;
    while (th - from.th < -PI) th += 2 * PI;
    flight = {
      from,
      to: { t: target.clone(), r: dist, phi: polar == null ? Math.min(sph.phi, 1.05) : polar, th },
      t0: performance.now(),
      dur: dur * 1000
    };
  }
  /** Advance the current camera flight. */
  function stepFlight(now) {
    if (!flight) return;
    const k = Math.min(1, (now - flight.t0) / flight.dur),
      e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2,
      f = flight.from,
      t = flight.to;
    controls.target.lerpVectors(f.t, t.t, e);
    const r = Math.exp(Math.log(f.r) + (Math.log(t.r) - Math.log(f.r)) * e);
    sph.set(r, f.phi + (t.phi - f.phi) * e, f.th + (t.th - f.th) * e);
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sph));
    if (k >= 1) flight = null;
  }
  // opening flight: from high above and to the side, down to the home view
  function intro() {
    const az = Math.atan2(-Math.cos(axisRad), Math.sin(axisRad)) + 0.35;
    sph.set(Math.min(controls.maxDistance, homeDist * 2.6), 0.3, az - 1.1);
    controls.target.copy(homeTarget);
    camera.position.copy(homeTarget).add(new THREE.Vector3().setFromSpherical(sph));
    controls.update();
    flyTo(homeTarget, homeDist, 0.82, az, 4.2);
  }
  /** Fly back to the home view of the whole society. */
  function reset(dur = 1.6) {
    const az = Math.atan2(-Math.cos(axisRad), Math.sin(axisRad)) + 0.35; // from the south-west entrance, looking up the boulevard
    if (!dur) {
      sph.set(homeDist, 0.82, az);
      controls.target.copy(homeTarget);
      camera.position.copy(homeTarget).add(new THREE.Vector3().setFromSpherical(sph));
      controls.update();
      return;
    }
    flyTo(homeTarget, homeDist, 0.82, az, dur);
  }
  /** Zoom in (f < 1) or out (f > 1) towards the point looked at. */
  function zoomBy(f) {
    const t = controls.target,
      d = camera.position.distanceTo(t);
    flyTo(
      t.clone(),
      Math.max(controls.minDistance, Math.min(controls.maxDistance, d / f)),
      null,
      null,
      0.5
    );
  }
  /** Fly the camera over a block, far enough out to see all of it. */
  function flyToBlock(letter) {
    const ps = api.plots.filter(p => p.block.endsWith(' ' + String(letter).toUpperCase()));
    if (!ps.length) return false;
    let x = 0,
      y = 0;
    for (const p of ps) {
      x += p._c[0];
      y += p._c[1];
    }
    x /= ps.length;
    y /= ps.length;
    const L = String(letter).toUpperCase();
    if (blockCentres && blockCentres[L]) [x, y] = blockCentres[L];
    let r = 0;
    for (const p of ps) r = Math.max(r, Math.hypot(p._c[0] - x, p._c[1] - y));
    flyTo(new THREE.Vector3(x, 0, -y), Math.max(350, r * 1.9), 0.85);
    return true;
  }

  // ---- search ----------------------------------------------------------------------
  /**
   * Search plots (number in any spelling), facilities, blocks and "lat, lon"; returns result rows
   * for the map's search box.
   */
  function search(q) {
    q = String(q || '').trim();
    if (!q) return [];
    const m = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (m) {
      const lat = +m[1],
        lon = +m[2];
      if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) return [];
      const [e, n] = P(lon, lat);
      let best = null,
        bd = Infinity;
      for (const p of api.plots) {
        const d = Math.hypot(p._c[0] - e, p._c[1] - n);
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
      return best && bd < 1500
        ? [
            {
              id: best.id,
              label: best.plot_no,
              sub: best.block + ' · ' + Math.round(bd) + ' m from the point'
            }
          ]
        : [];
    }
    const ad =
        q.toUpperCase().match(/^(\d{1,4})\s*,?\s*([A-FX])\s*-?\s*(\d)$/) ||
        q.toUpperCase().match(/^([A-FX])\s*-?\s*(\d)\s*[-\s]\s*(\d{1,4})$/),
      bn = q.toUpperCase().match(/^([A-FX])\s*-\s*(\d{1,4})$/);
    if (ad || bn) {
      const no = ad ? +(/^\d/.test(ad[1]) ? ad[1] : ad[3]) : +bn[2],
        sub = ad ? (/^\d/.test(ad[1]) ? ad[2] + ad[3] : ad[1] + ad[2]) : null,
        blk = bn ? bn[1] : sub[0];
      const hit = api.plots.filter(
        p => p.plot_number === no && p.block.endsWith(' ' + blk) && (!sub || p.sub_block === sub)
      );
      if (hit.length)
        return hit.slice(0, 10).map(p => ({
          id: p.id,
          label: p.plot_no,
          sub:
            p.block +
            (p.sub_block ? ' · sub-block ' + p.sub_block + ' (estimated)' : '') +
            ' · ' +
            p.size
        }));
    }
    const n = q.toUpperCase().replace(/\s+/g, ''),
      out = [];
    const ex = byNo.get(n) || byNo.get(n.replace(/^([A-FX])(\d+)$/, '$1-$2'));
    if (ex != null) {
      const p = byId.get(ex);
      out.push({ id: p.id, label: p.plot_no, sub: p.block + ' · ' + p.size + ' · ' + p.status });
    }
    const bm = q.match(/^(?:block\s*)?([a-fxA-FX])$/);
    if (bm)
      out.push({
        block: bm[1].toUpperCase(),
        label: 'Block ' + bm[1].toUpperCase(),
        sub: api.plots.filter(p => p.block.endsWith(' ' + bm[1].toUpperCase())).length + ' plots'
      });
    const words = q.toLowerCase().split(/\s+/);
    for (const lm of api.landmarks) {
      const hay = (
        lm.name +
        ' ' +
        (KIND_LABEL[lm.kind] || '') +
        ' ' +
        (lm.block || '')
      ).toLowerCase();
      if (words.every(w => hay.includes(w) || (w.length === 1 && hay.includes('(' + w + ')'))))
        out.push({
          lm: lm.id,
          label: lm.name,
          sub: (KIND_LABEL[lm.kind] || lm.kind) + (lm.block ? ' · ' + lm.block : '')
        });
      if (out.length >= 10) break;
    }
    if (out.length) return out.slice(0, 10);
    const pref = n.replace(/^([A-FX])(\d)/, '$1-$2');
    for (const p of api.plots) {
      if (String(p.plot_no).toUpperCase().startsWith(pref)) {
        out.push({ id: p.id, label: p.plot_no, sub: p.block + ' · ' + p.size + ' · ' + p.status });
        if (out.length >= 8) break;
      }
    }
    return out;
  }

  // ---- day / night, ground, labels --------------------------------------------------
  /** Day, evening or night: sun, sky, haze, street lights, lit windows. */
  function setTime(t) {
    api.time = t === 'night' ? 'night' : t === 'evening' ? 'evening' : 'day';
    const night = api.time === 'night',
      eve = api.time === 'evening';
    SUN_DIR.copy(eve ? SUN_EVE : SUN_DAY);
    su.sunPosition.value.copy(SUN_DIR); // evening: low sun, long shadows
    su.turbidity.value = eve ? 8 : 5.5;
    su.rayleigh.value = eve ? 2.4 : 1.25;
    hemi.intensity = night ? 0.14 : eve ? 0.36 : 0.62;
    hemi.color.set(night ? '#5a6fa8' : eve ? '#ffd9b0' : '#fff3e0');
    hemi.groundColor.set(night ? '#1d1a14' : eve ? '#5a4a3a' : '#6b5b3b');
    sun.intensity = night ? 0.32 : eve ? 2.5 : 2.7;
    sun.color.set(night ? '#9fb4ff' : eve ? '#ffb26b' : '#fff0d4');
    scene.environmentIntensity = night ? 0.6 : eve ? 0.55 : 0.55; // the sky is blue: more would turn everything cold
    skyU.top.value.set(night ? '#060b1a' : '#5d93d6');
    skyU.hor.value.set(night ? '#1b2440' : '#dbe8f2');
    skyU.bot.value.set(night ? '#0d0f14' : '#c9c3b1');
    scene.fog.color.set(night ? '#141b30' : eve ? '#e9c9a6' : '#dbe8f2');
    scene.fog.density = night ? 7e-5 : eve ? 1.3e-4 : 1e-4;
    stars.visible = night;
    sky.visible = night;
    physSky.visible = !night;
    for (const m of M.night) m.emissiveIntensity = night ? (m === M.lampOn ? 4 : 1.3) : 0;
    for (const m of nightSigns) m.emissiveIntensity = night ? 0.7 : 0;
    M.water.emissiveIntensity = night ? 0.12 : 0.35;
    renderer.toneMappingExposure = night ? 1.1 : eve ? 0.92 : 1.0;
    for (const m of M.night) if (eve) m.emissiveIntensity = m === M.lampOn ? 1.6 : 0.35;
    if (night) ensureComposer();
    if (bloom) bloom.enabled = night;
    setSkyLight(night, eve);
  }
  /** Colour the plots by another layer. */
  function setLayer(layer) {
    if (!COLORS[layer] || !plotGeom) {
      api.layer = layer;
      return;
    }
    api.layer = layer;
    recolor();
  }
  /** Grey out the plots that do not match; returns how many match. */
  function setFilter(f) {
    api.filter = Object.assign({}, api.filter, f);
    if (plotGeom) recolor();
    return api.plots.filter(passes).length;
  }
  /** Figures for a block: plots, sizes, statuses, parks, mosques, facilities. */
  function blockStats(letter) {
    const ps = api.plots.filter(p => p.block.endsWith(' ' + letter)),
      by = k => ps.reduce((m, p) => ((m[p[k]] = (m[p[k]] || 0) + 1), m), {});
    const lms = api.landmarks.filter(l => l.block === 'Block ' + letter);
    return {
      block: letter,
      plots: ps.length,
      size: by('size'),
      status: by('status'),
      dev_class: by('dev_class'),
      parks: lms.filter(l => l.kind === 'park').length,
      mosques: lms.filter(l => l.kind === 'mosque').length,
      facilities: lms.filter(l => !['park', 'mosque'].includes(l.kind)).map(l => l.name)
    };
  }

  // ---- mini-map and compass ----------------------------------------------------------
  let mini = null;
  /**
   * Mini-map (click to fly there), compass (click: face north, drag: turn) and the turn / tilt
   * buttons.
   */
  function buildMinimap() {
    const wrap = document.createElement('div');
    wrap.className = 's3d-mini';
    const c = document.createElement('canvas');
    const S = 176;
    c.width = c.height = S * 2;
    c.style.width = c.style.height = S + 'px';
    wrap.appendChild(c);
    const comp = document.createElement('button');
    comp.className = 's3d-compass';
    comp.title = 'Face north (click) · drag sideways to turn';
    comp.innerHTML =
      '<svg viewBox="0 0 24 24"><path d="M12 2l4 10h-8z" fill="#e05a47"/><path d="M12 22l-4-10h8z" fill="#e8dfc8"/></svg>';
    el.appendChild(wrap);
    el.appendChild(comp);
    let minE = Infinity,
      maxE = -Infinity,
      minN = Infinity,
      maxN = -Infinity;
    for (const [e, n] of boundaryPlan) {
      minE = Math.min(minE, e);
      maxE = Math.max(maxE, e);
      minN = Math.min(minN, n);
      maxN = Math.max(maxN, n);
    }
    const pad = 40,
      sc = (S * 2 - 2 * pad) / Math.max(maxE - minE, maxN - minN),
      ox = S - ((minE + maxE) / 2) * sc,
      oy = S + ((minN + maxN) / 2) * sc;
    /** Plan metres to mini-map pixels and back. */
    const toC = (e, n) => [ox + e * sc, oy - n * sc],
      toPlan = (x, y) => [(x - ox) / sc, (oy - y) / sc];
    const base = document.createElement('canvas');
    base.width = base.height = S * 2;
    const g = base.getContext('2d');
    g.fillStyle = 'rgba(20,14,9,.88)';
    g.fillRect(0, 0, S * 2, S * 2);
    g.beginPath();
    boundaryPlan.forEach(([e, n], i) => {
      const [x, y] = toC(e, n);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    });
    g.closePath();
    g.fillStyle = '#4f6b3c';
    g.fill();
    for (const p of api.plots)
      if (!p.built) {
        const [x, y] = toC(p._c[0], p._c[1]);
        g.fillStyle = '#b9a67c';
        g.fillRect(x - 0.9, y - 0.9, 1.8, 1.8);
      }
    for (const p of api.plots)
      if (p.built) {
        const [x, y] = toC(p._c[0], p._c[1]);
        g.fillStyle = '#ff7a4d';
        g.fillRect(x - 1.6, y - 1.6, 3.2, 3.2);
      } // houses standing today
    if (api.nala) {
      g.strokeStyle = '#3d9be0';
      g.lineWidth = 3;
      g.beginPath();
      api.nala.forEach(([e, n], i) => {
        const [x, y] = toC(e, n);
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      });
      g.stroke();
    }
    for (const lm of api.landmarks) {
      if (lm.kind === 'nala') continue;
      const [x, y] = toC(lm._center.x, -lm._center.z);
      g.fillStyle = KIND_COLOR[lm.kind] || '#fff';
      g.beginPath();
      g.arc(x, y, lm.kind === 'park' ? 3 : 4, 0, 2 * PI);
      g.fill();
    }
    g.strokeStyle = '#f3ead8';
    g.lineWidth = 2;
    g.beginPath();
    boundaryPlan.forEach(([e, n], i) => {
      const [x, y] = toC(e, n);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    });
    g.closePath();
    g.stroke();
    const ctx = c.getContext('2d');
    mini = () => {
      ctx.drawImage(base, 0, 0);
      const t = controls.target,
        [x, y] = toC(t.x, -t.z),
        d = camera.position.distanceTo(t),
        az = Math.atan2(camera.position.x - t.x, camera.position.z - t.z);
      const half = Math.min(S * 0.9, d * 0.45 * sc),
        dir = [-Math.sin(az), Math.cos(az)];
      ctx.fillStyle = 'rgba(255,216,77,.22)';
      ctx.strokeStyle = '#ffd84d';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (const s of [-0.55, 0.55]) {
        const a = Math.atan2(dir[1], dir[0]) + s;
        ctx.lineTo(x + Math.cos(a) * half * 1.4, y - Math.sin(a) * half * 1.4);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffd84d';
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, 2 * PI);
      ctx.fill();
      comp.style.transform = `rotate(${az + PI}rad)`;
    };
    c.addEventListener('click', e => {
      const r = c.getBoundingClientRect(),
        [pe, pn] = toPlan((e.clientX - r.left) * 2, (e.clientY - r.top) * 2);
      flyTo(
        new THREE.Vector3(pe, 0, -pn),
        Math.min(camera.position.distanceTo(controls.target), 900)
      );
    });
    // turning and tilting without a right mouse button (touchpads, phones): buttons under the compass (press and
    // hold to keep turning), dragging the compass, the arrow keys, or Shift + drag on the map
    let compDrag = null;
    comp.addEventListener('click', () => {
      if (compDrag && compDrag.moved) return;
      flyTo(
        controls.target.clone(),
        camera.position.distanceTo(controls.target),
        currentPolar(),
        0,
        0.8
      );
    });
    comp.addEventListener('pointerdown', e => {
      compDrag = { x: e.clientX, moved: false };
      comp.setPointerCapture(e.pointerId);
    });
    comp.addEventListener('pointermove', e => {
      if (!compDrag) return;
      const dx = e.clientX - compDrag.x;
      if (Math.abs(dx) > 2) {
        compDrag.moved = true;
        compDrag.x = e.clientX;
        turnNow(-dx * 0.012, 0);
      }
    });
    comp.addEventListener('pointerup', () =>
      setTimeout(() => {
        compDrag = null;
      }, 0)
    );
    const turnPad = document.createElement('div');
    turnPad.className = 's3d-pad';
    const BTN = [
      ['Turn left (←)', '<path d="M8 5H3v5"/><path d="M3.5 9.5A8.5 8.5 0 1 1 6 18"/>', -1, 0],
      ['Turn right (→)', '<path d="M16 5h5v5"/><path d="M20.5 9.5A8.5 8.5 0 1 0 18 18"/>', 1, 0],
      ['Look more from above (↑)', '<path d="M12 19V5"/><path d="M6 11l6-6 6 6"/>', 0, -1],
      ['Tilt towards the horizon (↓)', '<path d="M12 5v14"/><path d="M6 13l6 6 6-6"/>', 0, 1]
    ];
    for (const [title, svg, dr, dt] of BTN) {
      const b = document.createElement('button');
      b.className = 's3d-pbtn';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
        svg +
        '</svg>';
      let rep = null;
      /** Stop the repeat of a held turn button. */
      const stop = () => {
        if (rep) {
          clearInterval(rep);
          rep = null;
        }
      };
      b.addEventListener('pointerdown', e => {
        e.preventDefault();
        turnBy((dr * PI) / 8, dt * 0.14);
        stop();
        const t0 = performance.now();
        rep = setInterval(() => {
          if (performance.now() - t0 > 380) turnNow(dr * 0.045, dt * 0.02);
        }, 30);
      });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, stop);
      turnPad.appendChild(b);
    }
    el.appendChild(turnPad);
    /** Arrow keys turn and tilt the view. */
    const onArrowKey = e => {
      if (
        !el.offsetParent ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (e.target && e.target.closest && e.target.closest('input,textarea,select'))
      )
        return;
      const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
        e.key
      ];
      if (!k) return;
      e.preventDefault();
      turnNow(k[0] * 0.06, k[1] * 0.035);
    };
    addEventListener('keydown', onArrowKey);
    cleanups.push(() => removeEventListener('keydown', onArrowKey));
  }
  /** The camera's current tilt (angle from straight down). */
  const currentPolar = () => {
    sph.setFromVector3(camera.position.clone().sub(controls.target));
    return sph.phi;
  };
  // turn the view about the point looked at: dAz radians to the right, dPolar radians towards the horizon
  function turnBy(dAz, dPolar, dur = 0.45) {
    const off = camera.position.clone().sub(controls.target);
    sph.setFromVector3(off);
    flyTo(
      controls.target.clone(),
      sph.radius,
      Math.max(0.02, Math.min(controls.maxPolarAngle, sph.phi + dPolar)),
      sph.theta - dAz,
      dur
    );
  }
  /** Turn and tilt at once (no animation), for dragging the compass. */
  function turnNow(dAz, dPolar) {
    flight = null;
    const off = camera.position.clone().sub(controls.target);
    sph.setFromVector3(off);
    sph.theta -= dAz;
    sph.phi = Math.max(0.02, Math.min(controls.maxPolarAngle, sph.phi + dPolar));
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sph));
    camera.lookAt(controls.target);
  }

  // ---- loop ------------------------------------------------------------------------
  /** Fit the renderer and camera to the element's size. */
  function resize() {
    const w = el.clientWidth || 800,
      h = el.clientHeight || 500;
    renderer.setSize(w, h, false);
    labelR.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (composer) {
      composer.setSize(w, h);
      bloom.setSize(w, h);
    }
  }
  const resizeObs = new ResizeObserver(resize);
  resizeObs.observe(el);
  resize();
  cleanups.push(() => resizeObs.disconnect());
  let last = performance.now(),
    lastMini = 0,
    shadowD = 0;
  // graphics quality. 'auto': ambient occlusion goes on once the device draws a frame in under 20 ms without it
  // (measured for 2.5 s after loading) and off again if frames then take over 34 ms. 'high': on, and details drawn
  // further out. 'medium': off, details at the normal distance. 'fast': off, details only close by. Weak devices (lowEnd) never switch it on by themselves.
  api.quality = ['auto', 'high', 'medium', 'fast'].includes(opts.quality) ? opts.quality : 'auto';
  let frameMs = 16,
    autoState = 'wait',
    autoT = 0;
  /**
   * Auto quality: switch ambient occlusion on when frames are fast, off again when they get slow.
   */
  function autoQuality(now, ms) {
    frameMs += (ms - frameMs) * 0.05;
    if (api.quality !== 'auto' || aoFailed || lowEnd) return;
    if (autoState === 'wait') {
      if (built && frames > 90) {
        autoState = 'measure';
        autoT = now;
      }
      return;
    }
    if (autoState === 'measure' && now - autoT > 2500) {
      autoState = frameMs < 20 ? 'on' : 'off';
      autoT = now;
      if (autoState === 'on') setAO(true);
      return;
    }
    if (autoState === 'on' && aoOn && now - autoT > 4000 && frameMs > 34) {
      autoState = 'off';
      setAO(false);
    }
  }
  if (api.quality === 'high') setTimeout(() => setAO(true), 0);
  /**
   * One frame: camera flight, cars, walkers, water, level of detail, labels, mini-map, then render.
   */
  function loop(now) {
    if (disposed) return;
    requestAnimationFrame(loop);
    if (document.hidden) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    stepFlight(now);
    controls.update();
    sky.position.copy(camera.position);
    stars.position.copy(camera.position);
    physSky.position.copy(camera.position);
    if (M.water.normalMap) {
      M.water.normalMap.offset.x += dt * 0.018;
      M.water.normalMap.offset.y += dt * 0.011;
    }
    if (M.nalaWater.normalMap) {
      M.nalaWater.normalMap.offset.x += dt * 0.03;
    }
    M.waterTime.value = now / 1000;
    fountainTime.value = now / 1000;
    if (built) stepWalkers(dt);
    // shadow frustum follows the view
    const t = controls.target,
      dist = camera.position.distanceTo(t),
      d = Math.max(110, Math.min(2600, dist * 1.05));
    if (Math.abs(d - shadowD) / d > 0.06) {
      shadowD = d;
      const sc = sun.shadow.camera;
      sc.left = -d;
      sc.right = d;
      sc.top = d;
      sc.bottom = -d;
      sc.near = 10;
      sc.far = d * 4 + 3000;
      sc.updateProjectionMatrix();
    }
    sun.target.position.copy(t);
    sun.position.copy(t).addScaledVector(SUN_DIR, d * 1.6 + 600);
    if (built) {
      stepCars(dt);
      const tt = now / 1000;
      for (const f of flags) {
        const a = f.m.geometry.attributes.position,
          b = f.base;
        for (let i = 0; i < a.count; i++) {
          const x = b[i * 3];
          a.array[i * 3 + 2] = b[i * 3 + 2] + (Math.sin(x * 2.4 - tt * 4) * 0.14 * x) / 2.4;
        }
        a.needsUpdate = true;
      }
      beamMat.opacity = 0.2 + 0.12 * Math.sin(tt * 3);
      updateLabels(now);
      if (mini && now - lastMini > 90) {
        lastMini = now;
        mini();
      }
    }
    updateLod();
    autoQuality(now, dt * 1000);
    if (composer && (aoOn || api.time === 'night')) composer.render();
    else renderer.render(scene, camera);
    labelR.render(scene, camera);
    frames++;
  }
  requestAnimationFrame(loop);

  Object.assign(api, {
    setLayer,
    setTime,
    setFilter,
    blockStats,
    select,
    selectLandmark,
    reset,
    flyToBlock,
    search,
    /** Fly to a point given in plan metres (east, north). */
    flyTo: (e, n, dist, polar, az, dur) => flyTo(new THREE.Vector3(e, 0, -n), dist, polar, az, dur),
    /** Zoom in one step. */
    zoomIn: () => zoomBy(1.7),
    /** Zoom out one step. */
    zoomOut: () => zoomBy(1 / 1.7),
    /** Whether the scene has been drawn a few times (the page hides the loading message). */
    rendered: () => built && frames > 3,
    /** Kept for the page's API; the loop draws every frame anyway. */
    requestRender: () => {},
    resize,
    dispose,
    setPlotStatus,
    intro
  });
  // a Society Head's status update (kept in the browser until there is a backend) shown on the map at once
  function setPlotStatus(id, status, source, confidence) {
    const p = byId.get(+id);
    if (!p) return false;
    p.status = status;
    if (source) p.source = source;
    if (confidence) p.confidence = confidence;
    if (plotGeom) recolor();
    return true;
  }
  // free the WebGL context, the render loop and the listeners (React unmounts the map page)
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const f of cleanups) {
      try {
        f();
      } catch (e) {
        /* already gone */
      }
    }
    try {
      controls.dispose();
    } catch (e) {
      /* ignore */
    }
    const seen = new Set();
    scene.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      for (const m of [].concat(o.material || [])) {
        if (seen.has(m)) continue;
        seen.add(m);
        for (const k of ['map', 'emissiveMap', 'normalMap', 'alphaMap']) if (m[k]) m[k].dispose();
        m.dispose();
      }
    });
    if (composer) {
      try {
        composer.dispose();
      } catch (e) {
        /* ignore */
      }
    }
    if (envTarget) envTarget.dispose();
    pmrem.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    el.innerHTML = '';
    el.classList.remove('s3d');
  }
  api.ready = build().catch(e => {
    console.error(e);
    status(
      'error',
      'The 3D model could not be built: ' +
        (e && e.message ? e.message : e) +
        '. Run the site with npm run dev (or serve the built dist folder over http), not from file://.'
    );
    throw e;
  });
  return api;
}

// ---- helpers ---------------------------------------------------------------------------
/** Whether a point lies inside a polygon (ray casting). */
function pipPlan(x, y, poly) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i],
      [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}
// Largest axis-aligned rectangle inside a polygon (points [x, z]); returns [x0, z0, x1, z1] or null.
function inscribedRect(poly, n = 60, margin = 1.0, holes = []) {
  let minx = Infinity,
    maxx = -Infinity,
    minz = Infinity,
    maxz = -Infinity;
  for (const [x, z] of poly) {
    minx = Math.min(minx, x);
    maxx = Math.max(maxx, x);
    minz = Math.min(minz, z);
    maxz = Math.max(maxz, z);
  }
  const cs = Math.max(maxx - minx, maxz - minz) / n;
  if (!(cs > 0)) return null;
  const cols = Math.ceil((maxx - minx) / cs),
    rows = Math.ceil((maxz - minz) / cs),
    h = new Int32Array(cols);
  let best = null,
    bestA = 0,
    deep = [0, 0, 0];
  for (let r = 0; r < rows; r++) {
    const z = minz + (r + 0.5) * cs;
    for (let c = 0; c < cols; c++) {
      const x = minx + (c + 0.5) * cs;
      let d = pipPlan(x, z, poly) ? edgeDistPlan(x, z, poly) : 0;
      for (const hl of holes) {
        if (d <= 0) break;
        d = pipPlan(x, z, hl) ? 0 : Math.min(d, edgeDistPlan(x, z, hl));
      }
      if (d > deep[0]) deep = [d, x, z];
      h[c] = d > cs * 0.75 + margin ? h[c] + 1 : 0;
    }
    const st = []; // largest rectangle in the histogram h
    for (let c = 0; c <= cols; c++) {
      const cur = c < cols ? h[c] : 0;
      while (st.length && h[st[st.length - 1]] >= cur) {
        const top = st.pop(),
          left = st.length ? st[st.length - 1] + 1 : 0,
          wd = c - left,
          ht = h[top],
          A = wd * ht * Math.min(1, (2.2 * Math.min(wd, ht)) / Math.max(wd, ht) + 0.25);
        if (A > bestA) {
          bestA = A;
          best = [minx + left * cs, minz + (r - ht + 1) * cs, minx + c * cs, minz + (r + 1) * cs];
        }
      }
      st.push(c);
    }
  }
  if (best && best[2] - best[0] > 2.5 && best[3] - best[1] > 2.5) return best;
  const q = deep[0] * 0.68; // sliver: fall back to the square around the deepest interior point
  return q > 0.6 ? [deep[1] - q, deep[2] - q, deep[1] + q, deep[2] + q] : null;
}
/** Distance from a point to a polygon's edge. */
function edgeDistPlan(x, y, poly) {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++)
    d = Math.min(d, segDist(x, y, poly[i], poly[(i + 1) % poly.length]));
  return d;
}
// raised kerb with alternating paint along closed rings (plan coordinates): outer face + top face
function kerbGeometry(rings, y0, h, w) {
  const pos = [],
    nor = [],
    uv = [];
  for (const ring of rings) {
    let area = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    const sgn = area > 0 ? 1 : -1;
    let u = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length],
        dx = b[0] - a[0],
        dy = b[1] - a[1],
        L = Math.hypot(dx, dy);
      if (L < 0.02) continue;
      const nx = (dy / L) * sgn,
        ny = (-dx / L) * sgn; // outward normal
      const ix = -nx * w,
        iy = -ny * w,
        u1 = u + L;
      const A0 = [a[0], y0, -a[1]],
        B0 = [b[0], y0, -b[1]],
        A1 = [a[0], y0 + h, -a[1]],
        B1 = [b[0], y0 + h, -b[1]],
        A2 = [a[0] + ix, y0 + h, -(a[1] + iy)],
        B2 = [b[0] + ix, y0 + h, -(b[1] + iy)];
      /** Add one kerb face (two triangles) with its texture coordinates. */
      const quad = (p, q, r, s, n, ua, ub) => {
        for (const [v, uu, vv] of [
          [p, ua, 0],
          [q, ub, 0],
          [r, ub, 1],
          [p, ua, 0],
          [r, ub, 1],
          [s, ua, 1]
        ]) {
          pos.push(...v);
          nor.push(...n);
          uv.push(uu / 2, vv);
        }
      };
      quad(A0, B0, B1, A1, [nx, 0, -ny], u, u1);
      quad(A1, B1, B2, A2, [0, 1, 0], u, u1);
      u = u1;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}
/** Distance from a point to a line segment. */
function segDist(x, y, a, b) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    l2 = dx * dx + dy * dy || 1,
    t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2));
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
}

/** Drawn texture of the farmland round the society (fields along the society's axis). */
function farmTexture(axisRad) {
  const S = Math.min(4096, (navigator.hardwareConcurrency || 8) <= 4 ? 2048 : 4096),
    c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d'),
    r = rng(42);
  g.fillStyle = '#8a9558';
  g.fillRect(0, 0, S, S);
  g.save();
  g.translate(S / 2, S / 2);
  g.rotate(-axisRad);
  const pal = [
    '#6e8d3d',
    '#7c9a45',
    '#86a24c',
    '#9aa45a',
    '#b2a568',
    '#a08a5a',
    '#6b8a3a',
    '#c0b273',
    '#5f7f35'
  ];
  const k = S / 2048;
  for (let y = -S; y < S; y += (13 + r() * 6) * k)
    for (let x = -S; x < S;) {
      const w = (12 + r() * 20) * k;
      g.fillStyle = pal[(r() * pal.length) | 0];
      g.fillRect(x, y, w - 1.2 * k, 13 * k);
      g.globalAlpha = 0.18;
      g.fillStyle = '#3f5a26';
      for (let i = 0; i < 3; i++) g.fillRect(x + r() * w, y, 0.8 * k, 13 * k);
      g.globalAlpha = 1;
      x += w;
    }
  g.restore();
  for (let i = 0; i < 9000 * k * k; i++) {
    g.globalAlpha = 0.15;
    g.fillStyle = r() < 0.5 ? '#4d6a2c' : '#c9b98a';
    g.fillRect(r() * S, r() * S, 2, 2);
  }
  g.globalAlpha = 1;
  for (let v = 0; v < 26; v++) {
    const x = r() * S,
      y = r() * S;
    if (Math.hypot(x - S / 2, y - S / 2) < 260) continue;
    const R = (10 + r() * 16) * k;
    for (let i = 0; i < 70 * k; i++) {
      const a = r() * 2 * PI,
        d = r() * R;
      g.fillStyle = r() < 0.7 ? '#a48c6c' : '#3f6a2e';
      g.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d, (2 + r() * 3) * k, (2 + r() * 3) * k);
    }
  }
  g.strokeStyle = '#4f86a8';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(0, S * 0.82);
  g.bezierCurveTo(S * 0.3, S * 0.76, S * 0.6, S * 0.9, S, S * 0.8);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Add the map's own CSS (labels, mini-map, buttons) to the page once. */
function injectCss() {
  if (document.getElementById('s3d-css')) return;
  const s = document.createElement('style');
  s.id = 's3d-css';
  s.textContent = `
.s3d{position:relative;overflow:hidden}
.s3d-canvas{display:block;width:100%;height:100%;touch-action:none}
.s3d-labels{position:absolute;inset:0;pointer-events:none;z-index:1}
.s3d-lbl{pointer-events:auto;cursor:pointer;background:rgba(20,14,9,.82);color:#f3ead8;border-left:3px solid var(--k,#7bd08b);padding:3px 8px;border-radius:6px;font:600 11.5px "Plus Jakarta Sans","Segoe UI",sans-serif;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,.35);transform:translateY(-6px)}
.s3d-lbl:hover{background:#2a1f15}
.s3d-blk{color:#f3ead8;font:800 20px "Plus Jakarta Sans","Segoe UI",sans-serif;letter-spacing:.06em;text-shadow:0 2px 8px rgba(0,0,0,.85),0 0 2px #000}
.s3d-ctx{color:#fff8e6;font:700 13px "Plus Jakarta Sans","Segoe UI",sans-serif;letter-spacing:.12em;text-transform:uppercase;text-shadow:0 1px 6px rgba(0,0,0,.9);opacity:.85}
.s3d-ic{margin-right:5px;font-size:12px;filter:saturate(.9)}
.s3d-pn{color:#1d150d;background:rgba(243,234,216,.86);font:700 9.5px "Segoe UI",sans-serif;padding:0 3px;border-radius:3px}
.s3d-mini{position:absolute;right:14px;bottom:12px;border-radius:14px;overflow:hidden;border:1px solid rgba(227,207,165,.25);box-shadow:0 10px 24px rgba(0,0,0,.45);cursor:crosshair;z-index:3}
.s3d-mini canvas{display:block}
.s3d-compass{position:absolute;right:14px;top:14px;width:38px;height:38px;border-radius:50%;border:1px solid rgba(227,207,165,.3);background:rgba(20,14,9,.85);cursor:pointer;padding:6px;z-index:3}
.s3d-compass svg{width:100%;height:100%}
.s3d-pad{position:absolute;right:14px;top:106px;display:flex;flex-direction:column;gap:6px;z-index:3}
.s3d-pbtn{width:38px;height:38px;border-radius:50%;border:1px solid rgba(227,207,165,.3);background:rgba(20,14,9,.85);color:#f3ead8;cursor:pointer;padding:9px;touch-action:none}
.s3d-pbtn:hover{border-color:#7bd08b;color:#7bd08b}.s3d-pbtn svg{display:block;width:100%;height:100%}
.s3d-compass{touch-action:none}
@media(max-width:760px){.s3d-mini{display:none}}`;
  document.head.appendChild(s);
}
