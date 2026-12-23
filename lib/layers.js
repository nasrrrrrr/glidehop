// Map layers and plan tools shared by the Glidehop app and website.
//   heat      chest, loot and landing density from parsed replays, weighted by spawnProbability; storm risk from storm circles
//   relief    hill shading and contour lines from the replay height map
//   bus       the 12 bus lines (4 quadrants, 3 parts each) and the best drop for each
//   squad     how far apart a squad lands when everyone follows one plan
//   share     plans to a link and back, and to a JSON file
// Positions are map pixels (2048 for the island) unless a name says metres.
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.Layers = make(); })(this, function () {
  'use strict';
  // Viridis: perceptually uniform and readable for colour-blind players. 0 = low, 1 = high.
  const VIRIDIS = [[68, 1, 84], [72, 40, 120], [62, 74, 137], [49, 104, 142], [38, 130, 142], [31, 158, 137], [53, 183, 121], [109, 205, 89], [180, 222, 44], [253, 231, 37]];
  function viridis(t) {
    t = Math.max(0, Math.min(1, t)) * (VIRIDIS.length - 1);
    const i = Math.min(VIRIDIS.length - 2, Math.floor(t)), f = t - i, a = VIRIDIS[i], b = VIRIDIS[i + 1];
    return [0, 1, 2].map(k => Math.round(a[k] + (b[k] - a[k]) * f));
  }

  const HEAT = {
    chest: { name: 'Chests', unit: 'chests expected within 100 m', kinds: ['chest', 'rare'] },
    loot: { name: 'All loot', unit: 'loot spots expected within 100 m', kinds: ['chest', 'rare', 'floor', 'ammo', 'produce'] },
    landing: { name: 'Landings', unit: 'real landings within 100 m', kinds: [] },
    storm: { name: 'Storm risk', unit: '% of storm circles that left this spot outside', kinds: [] },
  };

  // Each spot counts as its spawnProbability (0 to 1), spread over a soft disc of radius R metres.
  // A value of 3 means: about 3 of these show up within R metres in a game.
  function points(data, type) {
    if (type === 'landing') return (data.landings || []).map(([x, y]) => [x, y, 1]);
    const out = [];
    for (const k of HEAT[type].kinds) for (const r of data.loot[k] || []) out.push([r[0], r[1], r[3] == null ? 1 : r[3] / 100]);
    return out;
  }
  function density(list, { size, mpp, cells = 192, radius = 100 }) {
    const n = cells, cell = size / n, R = radius / mpp, grid = new Float32Array(n * n);
    for (const [x, y, w] of list) {
      const c0 = Math.max(0, Math.floor((x - R * 1.25) / cell)), c1 = Math.min(n - 1, Math.floor((x + R * 1.25) / cell));
      const r0 = Math.max(0, Math.floor((y - R * 1.25) / cell)), r1 = Math.min(n - 1, Math.floor((y + R * 1.25) / cell));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const d = Math.hypot((c + .5) * cell - x, (r + .5) * cell - y) / R;
        // full weight inside the disc, a short soft edge outside it, so the map has no hard rings
        const k = d <= .85 ? 1 : d >= 1.25 ? 0 : .5 + .5 * Math.cos(Math.PI * (d - .85) / .4);
        if (k) grid[r * n + c] += w * k;
      }
    }
    return { grid, n, cell };
  }
  // Storm risk: of the storm circles after the first, how many left this spot outside.
  function stormRisk(data, { size, cells = 192 }) {
    const n = cells, cell = size / n, grid = new Float32Array(n * n), circles = (data.storm || []).filter(c => c[3] >= 2);
    if (!circles.length) return { grid, n, cell, count: 0 };
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const x = (c + .5) * cell, y = (r + .5) * cell;
      let out = 0; for (const z of circles) if (Math.hypot(x - z[0], y - z[1]) > z[2]) out++;
      grid[r * n + c] = 100 * out / circles.length;
    }
    return { grid, n, cell, count: circles.length };
  }
  function heat(data, type, o = {}) {
    const size = data.size, mpp = data.metersPerPixel;
    const g = type === 'storm' ? stormRisk(data, { size, ...o }) : density(points(data, type), { size, mpp, ...o });
    let max = 0; for (const v of g.grid) if (v > max) max = v;
    if (type === 'storm') max = 100;
    return { ...g, type, min: 0, max, ...HEAT[type], from: type === 'storm' ? g.count + ' storm circles' : type === 'landing' ? (data.landings || []).length + ' real landings' : data.matches + ' parsed matches' };
  }
  // RGBA pixels for a heat grid. Empty cells stay clear; the rest fade in so the island still shows.
  function paint(h, { alpha = .78, floor = .01 } = {}) {
    const px = new Uint8ClampedArray(h.n * h.n * 4);
    for (let i = 0; i < h.grid.length; i++) {
      const t = h.max ? h.grid[i] / h.max : 0;
      if (t <= floor && h.type !== 'storm') continue;
      const [r, g, b] = viridis(t); px.set([r, g, b, Math.round(255 * alpha * Math.min(1, .5 + t))], i * 4);
    }
    return px;
  }

  // ---------------------------------------------------------------- relief
  // Light from the north-west. Contour lines every `step` metres. ground(xm, ym) gives metres above sea level.
// known(xm, ym): false where the heights are only a guess, so those parts are left out instead of drawn as if real.
  function relief(ground, { size, mpp, cells = 768, step = 10, alpha = .5, known = null }) {
    const n = cells, cell = size / n, m = cell * mpp, z = new Float32Array(n * n);
    let min = Infinity, max = -Infinity;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { const v = ground((c + .5) * m, (r + .5) * m); z[r * n + c] = v; if (v < min) min = v; if (v > max) max = v; }
    const px = new Uint8ClampedArray(n * n * 4), at = (r, c) => z[Math.max(0, Math.min(n - 1, r)) * n + Math.max(0, Math.min(n - 1, c))];
    const L = [-1, -1, 1.4], ln = Math.hypot(...L);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const dx = (at(r, c + 1) - at(r, c - 1)) / (2 * m), dy = (at(r + 1, c) - at(r - 1, c)) / (2 * m);
      const shade = Math.max(0, (-dx * L[0] - dy * L[1] + L[2]) / (Math.hypot(dx, dy, 1) * ln));
      const v = z[r * n + c], t = (v - min) / Math.max(1, max - min);
      // Sea stays clear. On land: dark on slopes facing away from the light, a soft tint by height, white contour lines.
      if (v <= .5 || known && !known((c + .5) * m, (r + .5) * m)) continue;
      const line = Math.floor(v / step) !== Math.floor(at(r, c + 1) / step) || Math.floor(v / step) !== Math.floor(at(r + 1, c) / step);
      if (line) { px.set([255, 255, 255, 115], (r * n + c) * 4); continue; }
      const dark = Math.max(0, .78 - shade), tint = [40 + 120 * t, 52 + 110 * t, 78 + 70 * t];
      px.set([...tint.map(Math.round), Math.round(255 * Math.min(alpha, .18 + dark * 1.1))], (r * n + c) * 4);
    }
    return { px, n, min: Math.round(min), max: Math.round(max), step };
  }

  // ---------------------------------------------------------------- bus lines
  // Copilot-style: the 360° of bus directions in 4 quadrants of 3 parts, so 12 headings, each crossing near the island centre.
  // heading: degrees the bus flies toward, 0 = north (up), clockwise.
  function busLines(size, n = 12) {
    const c = size / 2, out = [];
    for (let k = 0; k < n; k++) {
      const h = (360 / n) * k + 180 / n, a = h * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a), far = size * .75;
      out.push({ id: k, heading: Math.round(h), quadrant: Math.floor(h / 90) + 1, part: Math.floor((h % 90) / 30) + 1,
        a: { x: c - dx * far, y: c - dy * far }, b: { x: c + dx * far, y: c + dy * far } });
    }
    return out;
  }
  // Best drop to one spot for every bus line. Drop: the flight model. M: map px -> metres.
  function bestPerLine(Drop, ground, spot, lines, M, R) {
    const to = M(spot);
    return lines.map(l => ({ line: l, plan: Drop.plan(M(l.a), M(l.b), to, ground, R) }))
      .map(r => ({ ...r, total: r.plan.reachable ? r.plan.total : Infinity, air: r.plan.reachable ? r.plan.time : Infinity }))
      .sort((a, b) => a.total - b.total);
  }

  // ---------------------------------------------------------------- squad spread
  // Everyone jumps `gap` seconds after the one before. Same flight: they land where the plan lands, shifted by the bus.
  // Aim for the spot instead: they land together, a little later each. Both answers, in metres and seconds.
  function squad(Drop, ground, plan, to, { size = 4, gap = .3, busSpeed } = {}) {
    if (!plan || !plan.reachable) return null;
    const v = busSpeed || Drop.RULES.busSpeed, ux = plan.busDir?.x ?? 0, uy = plan.busDir?.y ?? 0;
    const shift = (size - 1) * gap * v, times = [];
    for (let k = 0; k < size; k++) {
      const from = { x: plan.jump.x + ux * k * gap * v, y: plan.jump.y + uy * k * gap * v, z: plan.jump.z };
      const r = Drop.quickest(from, to, ground);
      if (r) times.push(k * gap + r.time);
    }
    return { size, gap, sameFlightMetres: Math.round(shift), aimTimes: times, aimSpread: times.length ? +(Math.max(...times) - Math.min(...times)).toFixed(2) : null };
  }

  // ---------------------------------------------------------------- share
  const b64 = typeof btoa === 'function' ? s => btoa(unescape(encodeURIComponent(s))) : s => Buffer.from(s, 'utf8').toString('base64');
  const unb64 = typeof atob === 'function' ? s => decodeURIComponent(escape(atob(s))) : s => Buffer.from(s, 'base64').toString('utf8');
  const round = p => p && { x: Math.round(p.x), y: Math.round(p.y) };
  // A plan is { a, b, to, name?, color? } in map pixels.
  function encode(plans) {
    const s = JSON.stringify(plans.map(p => [round(p.a), round(p.b), round(p.to), p.name || ''].map(v => v && v.x != null ? [v.x, v.y] : v)));
    return b64(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function decode(code) {
    try {
      const list = JSON.parse(unb64(code.replace(/-/g, '+').replace(/_/g, '/')));
      return list.filter(p => Array.isArray(p) && p.length >= 3).slice(0, 8).map(([a, b, t, name]) => ({ a: { x: +a[0], y: +a[1] }, b: { x: +b[0], y: +b[1] }, to: { x: +t[0], y: +t[1] }, name: String(name || '') }))
        .filter(p => [p.a, p.b, p.to].every(q => Number.isFinite(q.x) && Number.isFinite(q.y)));
    } catch { return []; }
  }
  // Everything a plan says, for a JSON file. Heights in metres to `precision` metres.
  function toJSON(entries, { version, precision = 1, accuracy } = {}) {
    const r = v => Math.round(v / precision) * precision;
    return {
      app: 'Glidehop', version, made: new Date().toISOString(), units: { position: 'map pixels (2048 = island)', height: 'metres', time: 'seconds' },
      precision: accuracy ? { medianErrorSeconds: accuracy.medianError, goalSeconds: accuracy.goal, met: accuracy.met, drops: accuracy.drops } : null,
      plans: entries.map(e => ({
        name: e.name, color: e.color, bus: { start: round(e.a), end: round(e.b) }, landing: round(e.to),
        reachable: !!e.plan?.reachable,
        ...(e.plan?.reachable ? {
          jumpAfterSeconds: +e.plan.busTime.toFixed(2), timeInAirSeconds: +e.plan.time.toFixed(2), landAfterSeconds: +e.plan.total.toFixed(2),
          diveAngle: Math.round(e.plan.dive), glider: { x: e.deploy.x, y: e.deploy.y, heightAboveGround: r(e.plan.ev.open.above), heightAboveSea: r(e.plan.ev.open.z) },
        } : {}),
      })),
    };
  }

  // Line colours for up to 6 plans side by side. Distinct, and none of them is a flight-state colour.
  const PLAN_COLORS = ['#2f6bff', '#ff5ca8', '#22d3ee', '#c084fc', '#f97316', '#e5e7eb'];
  // Community drop-map marks: blue landing, yellow drop markers, orange best, green best bus start.
  const MARKS = { landing: '#2f6bff', drop: '#ffd400', best: '#ff8a00', busStart: '#22c55e' };

  return { VIRIDIS, viridis, HEAT, points, density, stormRisk, heat, paint, relief, busLines, bestPerLine, squad, encode, decode, toJSON, PLAN_COLORS, MARKS };
});
