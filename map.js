'use strict';
// Dropline Map: one island, drawn with Leaflet in plain square coordinates (L.CRS.Simple).
// 2048 map pixels = 256 Leaflet units. Distances for the flight model are metres.
// Flight model and its sources: lib/drop.js. Loot, spawn rates and heights: tools/site/build-data.cjs.
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)], E = window.Engine, D = window.Drop, data = DROPLINE_MAP;
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('dropline-map-' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('dropline-map-' + k, JSON.stringify(v)); } catch { /* private window */ } },
};
// Animations follow the switch in the panel (on by default), like in the Dropline app.
let CALM = store.get('motion', true) === false;
document.body.classList.toggle('calm', CALM);
const ll = (x, y) => L.latLng(-y / 8, x / 8), px = p => ({ x: p.lng * 8, y: -p.lat * 8 }), mpp = data.metersPerPixel;
const M = p => ({ x: p.x * mpp, y: p.y * mpp }), U = p => ll(p.x / mpp, p.y / mpp);
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const secs = v => v.toFixed(1) + ' s', metres = m => m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m';
const compass = a => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(a / 45) % 8];
let toastTimer;
function toast(text) {
  $('#toast').textContent = text; $('#toast').classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('on'), 2200);
}

// ---------------------------------------------------------------- heights
const relief = (() => {
  const t = DROPLINE_TERRAIN, bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)), far = bytes(t.far);
  const ground = D.terrain(new Int16Array(bytes(t.z).buffer), t.n, t.side);
  // Distance to the nearest real measurement, and how far off a height there usually is.
  const gap = (x, y) => far[Math.max(0, Math.min(t.m - 1, Math.floor(y / t.side * t.m))) * t.m + Math.max(0, Math.min(t.m - 1, Math.floor(x / t.side * t.m)))];
  const error = (x, y) => { const g = gap(x, y), i = t.errorEdges.findIndex(e => g < e); return t.typicalError[i < 0 ? t.typicalError.length - 1 : i]; };
  return { ground, gap, error };
})();
const ground = relief.ground;

// ---------------------------------------------------------------- loot art, drawn once and shared
const K = '#101a30', box = 'M4 18q0-11 10-11h20q10 0 10 11v21q0 3-3 3H7q-3 0-3-3z', lid = 'M4 21v-3Q4 7 14 7h20q10 0 10 11v3z', straps = 'M10 8h7v34h-7zM31 8h7v34h-7z';
const art = {
  chest: `<path d="${box}" fill="#d9822b"/><path d="${lid}" fill="#ffc33d"/><path d="${straps}" fill="#ffe27a"/><path d="M4 21h40" stroke="${K}" stroke-width="3"/><rect x="18.5" y="16" width="11" height="12" rx="2.5" fill="#fff3b8" stroke="${K}" stroke-width="2.6"/><path d="${box}" fill="none" stroke="${K}" stroke-width="3"/>`,
  rare: `<path d="${box}" fill="#7d3ff0"/><path d="${lid}" fill="#b98bff"/><path d="${straps}" fill="#e2ceff"/><path d="M4 21h40" stroke="${K}" stroke-width="3"/><path d="m24 13 3 6 6 1-4.500 4.500 1 6.500-5.500-3-5.500 3 1-6.500L15 20l6-1z" fill="#fff" stroke="${K}" stroke-width="2"/><path d="${box}" fill="none" stroke="${K}" stroke-width="3"/>`,
  ammo: `<path d="M16 15V8h16v7" fill="none" stroke="${K}" stroke-width="7"/><path d="M16 15V8h16v7" fill="none" stroke="#b9f0a8" stroke-width="2.6"/><rect x="5" y="14" width="38" height="27" rx="3" fill="#3f9a5c" stroke="${K}" stroke-width="3"/><path d="M5 21h38" stroke="${K}" stroke-width="2.6"/><path d="M15 36v-7q0-3 2.500-3t2.500 3v7zM22 36v-7q0-3 2.500-3t2.500 3v7zM29 36v-7q0-3 2.500-3t2.500 3v7z" fill="#ffe08a" stroke="${K}" stroke-width="1.8"/>`,
  floor: `<circle cx="24" cy="24" r="19" fill="#2f8df5" stroke="${K}" stroke-width="3"/><path d="M11 20h24l3 3v4H25l-2 3h-4l-1 7h-6l1.500-10H11z" fill="#fff" stroke="${K}" stroke-width="2.2"/>`,
  produce: `<circle cx="17" cy="16" r="8" fill="#ff6653" stroke="${K}" stroke-width="2.6"/><path d="M25 21q-1-14 14-13-1 13-14 13z" fill="#7ed76a" stroke="${K}" stroke-width="2.6"/><path d="M4 21h40l-3 20H7z" fill="#e6964a" stroke="${K}" stroke-width="3"/><path d="M6 30h36M16 22v18M32 22v18" stroke="#8a4b1c" stroke-width="2.4"/>`,
  supply: `<path d="M8 19q0-15 16-15t16 15q-4-3-8 0-4-3-8 0-4-3-8 0-4-3-8 0z" fill="#ff5c7c" stroke="${K}" stroke-width="2.8"/><path d="m8 19 9 10m23-10-9 10M24 19v10" stroke="#fff" stroke-width="1.8"/><rect x="14" y="28" width="20" height="16" rx="2" fill="#4aa8ff" stroke="${K}" stroke-width="2.8"/><path d="M14 34h20M24 28v16" stroke="#fff" stroke-width="2.4"/>`,
};
const kinds = {
  chest: ['Chests', 'Chest', '#ffc33d'], rare: ['Rare chests', 'Rare chest', '#b98bff'], floor: ['Floor loot', 'Floor loot', '#4a8cff'],
  ammo: ['Ammo boxes', 'Ammo box', '#62d77f'], produce: ['Food boxes', 'Food box', '#ff9a4d'], supply: ['Supply drops', 'Supply drop', '#ff5c7c'],
};
const sprite = {};
for (const k in art) {
  sprite[k] = new Image();
  sprite[k].src = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 48 48" stroke-linejoin="round" stroke-linecap="round">${art[k]}</svg>`);
}

// ---------------------------------------------------------------- map
const dense = devicePixelRatio > 1.25;
// One extra pixel per tile, so no hairlines show at in-between zoom levels.
L.GridLayer.include({ _initTile: (old => function (tile) {
  old.call(this, tile);
  const s = this.getTileSize(); tile.style.width = s.x + 1 + 'px'; tile.style.height = s.y + 1 + 'px';
})(L.GridLayer.prototype._initTile) });
const renderer = L.canvas({ padding: .4 });
const map = L.map('map', { crs: L.CRS.Simple, zoomControl: false, attributionControl: false, zoomSnap: 0, zoomDelta: 1, scrollWheelZoom: false, maxZoom: 7.4, minZoom: 0,
  maxBoundsViscosity: .7, renderer, fadeAnimation: !CALM, zoomAnimation: !CALM, inertiaDeceleration: 2600 }).setView([-128, 128], 1);
map.createPane('flight').style.zIndex = 560;
map.createPane('labels').style.zIndex = 640;
map.createPane('handles').style.zIndex = 660;
map.createPane('actors').style.zIndex = 680;
map.getPane('actors').style.pointerEvents = 'none';
const vector = L.svg({ pane: 'flight', padding: .6 });
const bounds = L.latLngBounds(ll(0, data.size), ll(data.size, 0));

// A scale bar in game metres.
const Scale = L.Control.Scale.extend({ _updateMetric() {
  const real = this.options.maxWidth / (256 * 2 ** map.getZoom()) * data.size * mpp, m = this._getRoundNum(real);
  this._updateScale(this._mScale, m < 1000 ? m + ' m' : m / 1000 + ' km', m / real);
} });
new Scale({ position: 'bottomright', imperial: false, maxWidth: 110 }).addTo(map);

// Wheel zoom that glides toward the pointer instead of jumping in steps.
let goal = null, anchor, wheelFrame = 0;
map.getContainer().addEventListener('wheel', e => {
  e.preventDefault();
  const p = map.mouseEventToContainerPoint(e);
  if (goal === null) { map.stop(); goal = map.getZoom(); map._moveStart(true, false); }
  anchor = { p, at: map.containerPointToLatLng(p) };
  const step = -e.deltaY * (e.deltaMode === 1 ? 18 : 1) * (e.ctrlKey ? .011 : .0042);
  goal = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), goal + Math.max(-1.2, Math.min(1.2, step))));
  if (!wheelFrame) wheelFrame = requestAnimationFrame(glide);
}, { passive: false });
function glide() {
  const z = map.getZoom(), left = goal - z, next = Math.abs(left) < .002 || CALM ? goal : z + left * .17;
  const half = map.getSize().divideBy(2);
  map._move(map.unproject(map.project(anchor.at, next).subtract(anchor.p).add(half), next), next);
  if (next === goal) { goal = null; wheelFrame = 0; map._moveEnd(true); }
  else wheelFrame = requestAnimationFrame(glide);
}

// Loot pins share one canvas, so thousands of them stay smooth. Unlikely spots are drawn fainter.
const Pin = L.CircleMarker.extend({ _updatePath() {
  const r = this._renderer, c = r._ctx, p = this._point, o = this.options;
  if (!r._drawing || this._empty()) return;
  const z = map.getZoom();
  c.save(); c.globalAlpha = found.has(o.id) ? .3 : o.chance == null ? 1 : Math.min(1, .5 + o.chance / 120);
  if (z < 2.7) {
    c.beginPath(); c.arc(p.x, p.y, 4.2, 0, 7); c.fillStyle = kinds[o.kind][2]; c.fill(); c.lineWidth = 1.6; c.strokeStyle = '#101114'; c.stroke();
  } else {
    const s = Math.min(38, 15 + z * 4.6) * (o.kind === 'floor' ? .78 : 1);
    c.imageSmoothingQuality = 'high'; c.shadowColor = '#030a1c99'; c.shadowBlur = 5; c.shadowOffsetY = 2;
    c.drawImage(sprite[o.kind], p.x - s / 2, p.y - s / 2, s, s);
  }
  c.restore();
} });
let layers = {};
const found = new Set(store.get('found-br', [])), placeLayer = L.layerGroup().addTo(map);
const shown = store.get('kinds', { chest: true, rare: true, floor: false, ammo: false, produce: false, supply: false });
const between = (a, x, y) => Math.hypot(a[0] - x, a[1] - y);
const nearest = (x, y) => data.places.reduce((best, p) => Math.hypot(p[1] - x, p[2] - y) < Math.hypot(best[1] - x, best[2] - y) ? p : best);

// The free space beside the panel.
function padding() {
  const open = !document.body.classList.contains('folded');
  return innerWidth > 720 ? { paddingTopLeft: [open ? 376 : 20, 20], paddingBottomRight: [70, 20] }
    : { paddingTopLeft: [10, 10], paddingBottomRight: [10, open ? innerHeight * .56 + 20 : 20] };
}
function home(animate = true) {
  if (animate && !CALM) map.flyToBounds(bounds, { ...padding(), duration: .8 });
  else map.fitBounds(bounds, { ...padding(), animate: false });
}
function fly(x, y, z) {
  const p = padding(), shift = L.point((p.paddingTopLeft[0] - p.paddingBottomRight[0]) / 2, (p.paddingTopLeft[1] - p.paddingBottomRight[1]) / 2);
  const c = map.unproject(map.project(ll(x, y), z).subtract(shift), z);
  if (CALM) map.setView(c, z); else map.flyTo(c, z, { duration: 1.1, easeLinearity: .2 });
}
function frame(points, pad = .45, maxZoom = 4.6) { map.flyToBounds(L.latLngBounds(points).pad(pad), { ...padding(), animate: !CALM, duration: 1.1, maxZoom }); }

function drawPins() {
  for (const k in layers) if (shown[k]) layers[k].addTo(map); else map.removeLayer(layers[k]);
  $$('.kind').forEach(b => b.setAttribute('aria-pressed', !!shown[b.dataset.kind]));
  store.set('kinds', shown);
}
function buildPins() {
  for (const k in layers) map.removeLayer(layers[k]);
  layers = {};
  const hide = $('#hideFound').checked;
  for (const k in kinds) {
    const list = data.loot[k] || [];
    if (!list.length) continue;
    layers[k] = L.layerGroup();
    // spawnProbability (%) and measurementMatchCount travel with every spot.
    for (const [x, y, z, spawnProbability, measurementMatchCount, seen] of list) {
      const id = k + Math.round(x) + '_' + Math.round(y) + '_' + z;
      if (hide && found.has(id)) continue;
      const m = new Pin(ll(x, y), { renderer, radius: 11, kind: k, id, chance: spawnProbability });
      m.info = { x, y, z, spawnProbability, measurementMatchCount, seen, id, k };
      m.on('click', e => { L.DomEvent.stop(e); if (planning()) addPoint({ x, y }); else open(m.info); });
      layers[k].addLayer(m);
    }
  }
  drawPins();
}
function open(i) {
  const p = nearest(i.x, i.y), d = Math.hypot(p[1] - i.x, p[2] - i.y) * mpp, box = el('div'), n = i.measurementMatchCount;
  box.innerHTML = '<div class="pop"><img alt=""><div><b></b><small></small></div></div><div class="chance"><i><u></u></i><span></span></div><div class="acts"><button class="go">Land here</button><button class="view">360° view</button><button class="got"></button></div>';
  const q = s => box.querySelector(s);
  q('img').src = sprite[i.k].src; q('b').textContent = kinds[i.k][1];
  q('small').textContent = (d < 90 ? 'In ' + p[0] : metres(d) + ' from ' + p[0]) + (i.k === 'supply' ? '. The spot changes every game' : '. ' + i.z + ' m high');
  if (i.spawnProbability == null) q('.chance').remove();
  else {
    q('u').style.width = i.spawnProbability + '%';
    q('.chance span').textContent = 'There in about ' + i.spawnProbability + '% of games. ' + (data.source === 'tournament' ? 'Measured in ' + n + ' tournament games' : 'Checked in ' + n + (n === 1 ? ' game' : ' games'));
  }
  const got = q('.got'), word = () => { got.textContent = found.has(i.id) ? 'Not looted' : 'Looted'; };
  word();
  if (i.k === 'supply') got.remove();
  got.onclick = () => {
    if (!found.delete(i.id)) found.add(i.id);
    store.set('found-br', [...found]); word();
    if ($('#hideFound').checked) map.closePopup();
    buildPins();
  };
  q('.go').onclick = () => landAt({ x: i.x, y: i.y });
  q('.view').onclick = () => { map.closePopup(); circle({ x: i.x, y: i.y }, kinds[i.k][1] + (d < 90 ? ' in ' : ' near ') + p[0]); };
  L.popup({ offset: [0, -6], maxWidth: 260 }).setLatLng(ll(i.x, i.y)).setContent(box).openOn(map);
}
function landAt(p) {
  map.closePopup(); clearCircle(); tab('plan');
  if (plan.length > 1) { plan.length = 2; addPoint(p); frameFlight(); }
  else { wish = p; toast('Now click where the bus starts'); step(); }
}

// ---------------------------------------------------------------- places
const allChests = [...(data.loot.chest || []), ...(data.loot.rare || [])];
function placeFacts(p) {
  const near = r => allChests.filter(c => between(c, p[1], p[2]) * mpp <= r), list = near(150), c = M({ x: p[1], y: p[2] }), z = [];
  let known = 0, n = 0;
  for (let a = -150; a <= 150; a += 10) for (let b = -150; b <= 150; b += 10) if (Math.hypot(a, b) <= 150) { z.push(ground(c.x + a, c.y + b)); n++; if (relief.gap(c.x + a, c.y + b) <= 30) known++; }
  z.sort((a, b) => a - b);
  const sum = list.reduce((s, q) => s + q[3], 0) / 100, games = list.map(q => q[4]);
  return { chests: list.length, wide: near(250).length, expected: sum, rate: list.length ? Math.round(100 * sum / list.length) : null,
    games: games.length ? [Math.min(...games), Math.max(...games)] : null, height: ground(c.x, c.y), low: z[0], high: z.at(-1), error: relief.error(c.x, c.y), known: known / n };
}
const ranked = data.places.filter(p => p[3]).map(p => ({ p, ...placeFacts(p) })).sort((a, b) => b.expected - a.expected || b.wide - a.wide);
let placeNow = null;
function showPlace(p, move = true) {
  const f = placeFacts(p), box = $('#place');
  placeNow = p; clearCircle(false); tab('places');
  $('#placeList').hidden = true; box.hidden = false;
  const back = el('button', 'All places', 'back'), facts = el('dl'), fact = (name, value, note) => { const d = el('div'); d.append(el('dt', name), el('dd', value)); if (note) d.append(el('small', note)); facts.append(d); };
  back.onclick = () => { placeNow = null; clearCircle(); box.hidden = true; $('#placeList').hidden = false; };
  fact('Chest spots', String(f.chests), f.wide + ' within 250 m');
  fact('Chests per game', f.chests ? 'about ' + (f.expected < 10 ? f.expected.toFixed(1) : Math.round(f.expected)) : 'unknown', f.rate == null ? 'No chest opened here yet' : 'Each one is there ' + f.rate + '% of the time');
  fact('Ground height', Math.round(f.height) + ' m', 'give or take ' + Math.max(1, Math.round(f.error)) + ' m');
  fact('Heights nearby', Math.round(f.low) + ' to ' + Math.round(f.high) + ' m', 'within 150 m');
  const acts = el('div', null, 'row'), land = el('button', 'Plan a drop here'), view = el('button', '360° view');
  view.className = 'main'; view.onclick = () => circle({ x: p[1], y: p[2] }, p[0]); land.onclick = () => landAt({ x: p[1], y: p[2] });
  acts.append(view, land);
  const part = Math.round(f.known * 100);
  box.replaceChildren(back, el('h2', p[0]), facts, acts,
    el('p', (f.games ? 'Chest chances come from ' + (f.games[0] === f.games[1] ? f.games[0] : f.games[0] + ' to ' + f.games[1]) + (data.source === 'tournament' ? ' tournament games. ' : ' recorded games. ') : 'None of the recorded games looted this place, so real chests are missing here. ') +
      (part >= 60 ? 'Heights here are measured.' : part >= 15 ? 'Heights here are partly measured.' : 'Heights here are estimated from the land around it.'), 'note'));
  if (innerWidth > 720 || !document.body.classList.contains('folded')) $('[data-pane=places]').scrollTop = 0;
  if (move) fly(p[1], p[2], p[3] ? 3.9 : 4.6);
}
function placeButton(p) {
  const b = el('button'), r = ranked.find(r => r.p === p);
  b.append(el('span', p[0]), el('small', r ? r.chests ? r.chests + (r.chests === 1 ? ' chest spot' : ' chest spots') : 'no data yet' : ''));
  b.onclick = () => { $('#query').value = ''; $('#hits').hidden = true; showPlace(p); };
  return b;
}
for (const p of data.places) {
  const [name, x, y, main] = p, e = el('span', name);
  const m = L.marker(ll(x, y), { pane: 'labels', keyboard: false, icon: L.divIcon({ className: 'place' + (main ? '' : ' minor'), html: e }) }).addTo(placeLayer);
  m.spot = [x, y]; m.name = name; m.main = !!main;
  m.on('click', ev => { L.DomEvent.stop(ev); if (planning()) addPoint({ x, y }); else { if (innerWidth <= 720) fold(false); showPlace(p); } });
}
function zoomLook() { const z = map.getZoom(), c = map.getContainer().classList; c.toggle('far', z < 3.1); c.toggle('close', z > 3.8); }
map.on('zoom zoomend', zoomLook);
// When names would overlap, the place with more loot keeps its name.
function declutter() {
  const z = map.getZoom(), size = z > 3.8 ? 19 : 15.5, kept = [], labels = [];
  placeLayer.eachLayer(m => labels.push(m));
  const weight = m => m.main ? 1000 + (ranked.find(r => r.p[1] === m.spot[0] && r.p[2] === m.spot[1])?.wide || 0) : 0;
  labels.sort((a, b) => weight(b) - weight(a));
  for (const m of labels) {
    const p = map.project(m.getLatLng(), z), w = m.name.length * size * (m.main ? .27 : .22) + 4, seen = m.main || z >= 3.1;
    const hit = seen && kept.some(k => Math.abs(k.x - p.x) < k.w + w && Math.abs(k.y - p.y) < size + 3);
    m.getElement()?.classList.toggle('crowd', hit);
    if (seen && !hit) kept.push({ x: p.x, y: p.y, w });
  }
}
map.on('zoomend', declutter);
const hideNames = p => placeLayer.eachLayer(m => m.getElement()?.classList.toggle('under', !!p && between(m.spot, p.x, p.y) * mpp < 40));

// ---------------------------------------------------------------- flight colours, shared by the map, the side view and the steps
const state = { dive: ['Dive', '#a9c4ff'], open: ['Glider and cut', '#ffb020'], cut: ['Glider and cut', '#ffb020'], catch: ['Landing', '#35c988'] };
const DARK = '#101114';
// Draws a traced flight on the map, one colour per state.
function drawTrace(trace, from, to, put) {
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1, at = s => U({ x: from.x + (to.x - from.x) * s / len, y: from.y + (to.y - from.y) * s / len }), runs = [];
  for (const t of trace) { const r = runs.at(-1); if (r && r.state === t.state) r.b = t.s; else { if (r) r.b = t.s; runs.push({ state: t.state, a: t.s, b: t.s }); } }
  put(at(0), at(len), { color: DARK, weight: 10, opacity: .65 });
  for (const r of runs) put(at(r.a), at(r.b), { color: state[r.state][1], weight: 5, ...(r.state === 'cut' ? { dashArray: '2 8' } : {}) });
}
// Side view: the flight against the ground below it.
function sideView(trace) {
  const W = 300, H = 132, far = Math.max(1, trace.at(-1).s), top = Math.max(...trace.map(t => t.z)), low = Math.min(0, ...trace.map(t => t.ground));
  // The last 160 m matter most, so height is stretched near the ground.
  const X = s => 8 + (W - 16) * s / far, Y = z => { const u = (z - low) / (top - low); return H - 8 - (H - 18) * Math.sqrt(Math.max(0, u)); };
  const pts = trace.filter((t, i) => i % 3 === 0 || i === trace.length - 1 || trace[i - 1].state !== t.state), runs = [];
  for (const t of pts) { const r = runs.at(-1); if (!r || r.state !== t.state) { if (r) r.d += 'L' + X(t.s).toFixed(1) + ' ' + Y(t.z).toFixed(1); runs.push({ state: t.state, d: 'M' + X(t.s).toFixed(1) + ' ' + Y(t.z).toFixed(1) }); } else r.d += 'L' + X(t.s).toFixed(1) + ' ' + Y(t.z).toFixed(1); }
  const land = 'M8 ' + H + pts.map(t => 'L' + X(t.s).toFixed(1) + ' ' + Y(t.ground).toFixed(1)).join('') + 'L' + (W - 8) + ' ' + H + 'z';
  const f = el('figure'), changes = pts.filter((t, i) => i && pts[i - 1].state !== t.state);
  f.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Side view of the flight"><path d="${land}" fill="#4a4a51" stroke="none"/>${runs.map(r => `<path d="${r.d}" stroke="${state[r.state][1]}" stroke-width="3" ${r.state === 'cut' ? 'stroke-dasharray="2 6"' : ''}/>`).join('')}${changes.map(t => `<circle cx="${X(t.s).toFixed(1)}" cy="${Y(t.z).toFixed(1)}" r="4" fill="#fff" stroke="${DARK}" stroke-width="1.5"/>`).join('')}</svg>`;
  f.append(el('figcaption', 'Side view. Heights near the ground are stretched'));
  return f;
}
function legend() {
  const l = el('div', null, 'legend');
  for (const k of ['dive', 'open', 'catch']) { const s = el('span', state[k][0]); s.style.setProperty('--c', state[k][1]); l.append(s); }
  return l;
}
// Where to be, in game coordinates, at each moment that matters.
function moments(r) {
  const ol = el('ol', null, 'cues'), cue = (k, head, e, extra) => {
    if (!e) return;
    const li = el('li', head), m = el('small', Math.round(e.z) + ' m high, ' + Math.round(Math.max(0, e.above)) + ' m above the ground' + (extra ? '. ' + extra : ''));
    li.style.setProperty('--c', state[k][1]); li.append(m); ol.append(li);
  };
  cue('open', 'Glider opens by itself', r.ev.open);
  if (r.ev.cut) cue('cut', 'Cut the glider', r.ev.cut, 'After ' + secs(r.ev.cut.t - r.ev.open.t) + ' of gliding');
  if (r.ev.catch) cue('catch', 'Glider opens again', r.ev.catch);
  return ol;
}

// ---------------------------------------------------------------- 360° view: every direction into one spot
let ring = null, ringLines = [], ringTags = [], handle = null;
function clearCircle(panel = true) {
  for (const l of [...ringLines, ...ringTags]) map.removeLayer(l);
  ringLines = []; ringTags = [];
  if (handle) { map.removeLayer(handle); handle = null; }
  if (ring) hideNames(null);
  ring = null; document.body.classList.remove('circling');
  if (panel) { $('#circle').hidden = true; if (placeNow) $('#place').hidden = false; else { $('#place').hidden = true; $('#placeList').hidden = false; } }
}
function circle(spot, name) {
  clearPlan(); clearCircle(false); tab('places');
  for (const s of ['#placeList', '#place']) $(s).hidden = true;
  $('#circle').hidden = false; document.body.classList.add('circling');
  ring = { spot, to: M(spot), name, distance: store.get('distance', 300), angle: 0 };
  compute(1); ring.angle = ring.all.best?.angle ?? 0;
  hideNames(spot);
  handle = L.marker(ll(0, 0), { draggable: true, pane: 'handles', keyboard: false, title: 'Leave the bus here. Drag to try another direction', icon: L.divIcon({ className: 'pin bus', iconSize: [34, 34], html: '<svg viewBox="0 0 24 24"><path d="M5 11V8a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v8H5zM5 12h14M8 18.500v-2M16 18.500v-2"/></svg>' }) }).addTo(map);
  handle.on('drag', () => {
    const p = M(px(handle.getLatLng())), dx = p.x - ring.to.x, dy = p.y - ring.to.y, d = Math.max(60, Math.min(600, Math.round(Math.hypot(dx, dy) / 10) * 10));
    ring.angle = (Math.round(Math.atan2(dx, -dy) * 180 / Math.PI) + 360) % 360;
    if (d !== ring.distance) { ring.distance = d; compute(6); }
    drawCircle(false);
  });
  handle.on('dragend', () => { store.set('distance', ring.distance); compute(1); drawCircle(); });
  drawCircle();
  const r = Math.max(ring.distance, 130) / mpp;
  frame([ll(spot.x - r, spot.y - r), ll(spot.x + r, spot.y + r)], .18, 5);
}
function compute(stepSize) { ring.all = D.around(ring.to, ground, ring.distance, stepSize); }
// The exact flight for one direction, with its full path.
function flightFrom(angle) {
  const rad = angle * Math.PI / 180, from = { x: ring.to.x + Math.sin(rad) * ring.distance, y: ring.to.y - Math.cos(rad) * ring.distance, z: D.RULES.busHeight }, near = ring.all.list.reduce((b, q) => !q.ev ? b : !b || Math.abs(q.angle - angle) < Math.abs(b.angle - angle) ? q : b, null), r = D.quickest(from, ring.to, ground, D.RULES, undefined, near?.ev.open.s);
  if (!r) return { from, angle };
  const trace = []; D.fly(from, ring.to, ground, r.forward, r.hold, D.RULES, trace);
  return { ...r, from, angle, dive: D.angleOf(r), trace };
}
function drawCircle(movePin = true) {
  for (const l of [...ringLines, ...ringTags]) map.removeLayer(l);
  ringLines = []; ringTags = [];
  const put = (a, b, o) => ringLines.push(L.polyline(Array.isArray(a) ? a : [a, b], { interactive: false, renderer: vector, lineCap: 'round', lineJoin: 'round', ...o }).addTo(map));
  const { list, best, worst } = ring.all, ok = list.filter(r => r.ev), gapless = list.length === ok.length, loop = k => { const l = ok.map(r => U(r.ev[k] || r.ev.open)); return gapless ? [...l, l[0]] : l; };
  if (ok.length) {
    const span = Math.max(.05, worst.time - best.time);
    // Outer band: how good each direction is. Solid = fastest, faint = slowest.
    const R = ring.distance, at = (a, r) => U({ x: ring.to.x + Math.sin(a * Math.PI / 180) * r, y: ring.to.y - Math.cos(a * Math.PI / 180) * r }), size = 360 / Math.min(72, list.length);
    for (let a = 0; a < 360; a += size) {
      const part = ok.filter(r => r.angle >= a && r.angle < a + size);
      if (!part.length) continue;
      const u = (Math.min(...part.map(r => r.time)) - best.time) / span, arc = [];
      for (let i = 0; i <= 4; i++) arc.push(at(a + size * i / 4, R));
      put(arc, null, { color: DARK, weight: 11, opacity: .45, lineCap: 'butt' });
      put(arc, null, { color: state.dive[1], weight: 7, opacity: .95 - .75 * u, lineCap: 'butt' });
    }
    for (const k of ['open', 'cut', 'catch']) { const color = state[k][1], l = loop(k); put(l, null, { color: DARK, weight: 7, opacity: .55 }); put(l, null, { color, weight: 3.5, ...(k === 'cut' ? { dashArray: '2 8' } : {}) }); }
    const tagAt = (at, text, color) => { const s = el('span', text); s.style.setProperty('--c', color); ringTags.push(L.marker(at, { pane: 'labels', interactive: false, keyboard: false, icon: L.divIcon({ className: 'tag', html: s }) }).addTo(map)); };
    tagAt(U(best.from), 'Fastest ' + secs(best.time), state.dive[1]);
  }
  const f = flightFrom(ring.angle); ring.flight = f;
  if (f.trace) { drawTrace(f.trace, f.from, ring.to, put); for (const k of ['open', 'cut', 'catch']) if (f.ev[k]) ringLines.push(L.circleMarker(U(f.ev[k]), { renderer: vector, interactive: false, radius: 6, color: '#fff', weight: 2.5, fillColor: state[k][1], fillOpacity: 1 }).addTo(map)); }
  else put(U(f.from), U(ring.to), { color: '#c9c9d1', weight: 4, dashArray: '4 10' });
  ringLines.push(L.circleMarker(ll(ring.spot.x, ring.spot.y), { renderer: vector, interactive: false, radius: 9, color: '#fff', weight: 4, fillColor: '#2f6bff', fillOpacity: 1 }).addTo(map));
  if (movePin) handle.setLatLng(U(f.from));
  circlePanel(f);
}
function circlePanel(f) {
  const { best, worst } = ring.all;
  $('#circleName').textContent = ring.name;
  $('#angle').value = ring.angle; $('#distance').value = ring.distance;
  $('#angleText').textContent = ring.angle + '°, from the ' + compass(ring.angle); $('#distanceText').textContent = ring.distance + ' m away';
  const out = $('#circleResult');
  if (!f.trace) { out.replaceChildren(el('p', 'Too far away. Bring the bus closer to the spot.')); $('#bestWay').hidden = !best; return; }
  const times = el('div', null, 'times'), a = el('div', 'Time to land'), b = el('div', 'Dive angle'), slower = f.time - best.time;
  a.append(el('b', secs(f.time))); b.append(el('b', Math.round(f.dive) + '°')); times.append(a, b);
  // x, y and z in metres in the game's own coordinates, so they match the numbers other Fortnite tools use.
  const game = e => { const T = data.world, u = (e.x / mpp - T.bx) / 100, v = (e.y / mpp - T.by) / 100, n = T.ar * T.ar + T.ai * T.ai; return [(T.ar * u + T.ai * v) / n, (T.ar * v - T.ai * u) / n].map(Math.round); };
  const act = f.ev.cut || f.ev.open, c = game(act), o = game(f.ev.open);
  out.replaceChildren(times, el('p', slower < .05 ? 'This is the fastest direction.' : secs(slower) + ' slower than the fastest direction.', 'lead'), sideView(f.trace), legend(), moments(f),
    el('p', `Opening point: x ${o[0]}, y ${o[1]}, z ${Math.round(f.ev.open.z)}. ` + (f.ev.cut ? `Cut point: x ${c[0]}, y ${c[1]}, z ${Math.round(f.ev.cut.z)}.` : 'No cut: the glider is needed the whole way.'), 'note'),
    el('p', worst && worst.time - best.time > .3 ? 'The slowest direction takes ' + secs(worst.time - best.time) + ' longer, because the ground on the way is higher.' : 'The ground around this spot is even, so every direction takes about the same time.', 'note'));
  $('#bestWay').hidden = slower < .05;
}
$('#angle').oninput = e => { ring.angle = +e.target.value; drawCircle(); };
$('#distance').oninput = e => { ring.distance = +e.target.value; compute(6); drawCircle(); };
$('#distance').onchange = () => { store.set('distance', ring.distance); compute(1); drawCircle(); };
$('#bestWay').onclick = () => { ring.angle = ring.all.best.angle; drawCircle(); };
$('#circleBack').onclick = () => clearCircle();

// ---------------------------------------------------------------- drop planner
let plan = [], wish = null, pins = [], lines = [], tags = [], actors = null, drop = null, show = null, began = 0, raf = 0;
const planning = () => document.body.classList.contains('planning');
function clearFlight() {
  cancelAnimationFrame(raf); raf = 0;
  for (const l of [...lines, ...tags]) map.removeLayer(l);
  lines = []; tags = [];
  if (actors) { map.removeLayer(actors.bus); map.removeLayer(actors.man); actors = null; }
  hideNames(null);
  $('#hud').hidden = true; $('#result').hidden = true; drop = show = null;
}
function clearPlan() { plan = []; wish = null; for (const p of pins) map.removeLayer(p); pins = []; clearFlight(); step(); }
function step() {
  const n = plan.length;
  $$('#steps li').forEach((l, i) => { l.className = i < n ? 'done' : i === n ? 'now' : ''; });
  document.body.classList.toggle('planning', n < 3 && !$('[data-pane=plan]').hidden);
}
function fullRoute() { const e = E.extendToBounds(plan[0], plan[1], data.size); plan[0] = e.a; plan[1] = e.b; }
function addPoint(p) {
  if (plan.length > 2) return;
  if (plan.length === 1 && Math.hypot(p.x - plan[0].x, p.y - plan[0].y) < 60) return toast('Pick a point further away');
  plan.push({ x: p.x, y: p.y });
  if (plan.length === 2) { fullRoute(); if (wish) { plan.push(wish); wish = null; } }
  drawPlan(); step();
}
function drawPlan() {
  for (const p of pins) map.removeLayer(p);
  pins = plan.map((p, i) => {
    const m = L.marker(ll(p.x, p.y), { draggable: true, autoPan: true, pane: 'handles', title: ['Bus start', 'Bus end', 'Landing spot'][i] + '. Drag to move', icon: L.divIcon({ className: 'pin ' + ['a', 'b', 'land'][i], iconSize: i === 2 ? [24, 24] : [22, 22] }) }).addTo(map);
    m.on('drag', e => { const q = px(e.target.getLatLng()); plan[i] = { x: E.clamp(q.x, 0, data.size), y: E.clamp(q.y, 0, data.size) }; if (plan.length > 1) route(false); });
    m.on('dragend', () => { if (i < 2 && plan.length > 1) { fullRoute(); drawPlan(); } else if (plan.length > 1) route(true); });
    return m;
  });
  if (plan.length > 1) route(true);
}
function line(a, b, o) { const l = L.polyline([a, b], { interactive: false, renderer: vector, lineCap: 'round', ...o }).addTo(map); lines.push(l); return l; }
function tag(at, text, color) {
  const s = el('span', text); s.style.setProperty('--c', color);
  tags.push(L.marker(at, { pane: 'labels', interactive: false, keyboard: false, icon: L.divIcon({ className: 'tag', html: s }) }).addTo(map));
}
function route(animate) {
  clearFlight();
  const [a, b, t] = plan, A = ll(a.x, a.y), B = ll(b.x, b.y);
  line(A, B, { color: DARK, weight: 9, opacity: .6 }); line(A, B, { color: '#f2f7ff', weight: 4 });
  if (!t) return;
  hideNames(t); // the landing pin replaces the name it covers; the panel still shows it
  drop = D.plan(M(a), M(b), M(t), ground);
  const R = $('#result'), head = el('h2', nearest(t.x, t.y)[0]);
  R.hidden = false; R.replaceChildren(head);
  if (!drop.reachable) { R.append(el('p', 'Too far from this bus. Pick a spot closer to the line.')); return; }
  drawTrace(drop.trace, drop.jump, M(t), line);
  tag(U(drop.jump), 'Jump', '#ffffff');
  if (map.latLngToLayerPoint(U(drop.jump)).distanceTo(map.latLngToLayerPoint(U(drop.ev.open))) > 60) tag(U(drop.ev.open), 'Glider opens', state.open[1]);
  const times = el('div', null, 'times'), one = el('div', 'Jump after'), two = el('div', 'Time in the air'), ol = moments(drop);
  one.append(el('b', secs(drop.busTime))); two.append(el('b', secs(drop.time))); times.append(one, two);
  const cue = (c, text, sub) => { const li = el('li', text); li.style.setProperty('--c', c); li.append(el('small', sub)); return li; };
  ol.prepend(cue('#ffffff', 'Jump', secs(drop.busTime) + ' after the bus starts, ' + secs(Math.max(0, drop.busTime - D.RULES.doors)) + ' after the doors open'),
    cue(state.dive[1], 'Dive at ' + Math.round(drop.dive) + '°', drop.forward < 1 ? 'Straight down for ' + secs(drop.ev.open.t) : 'Lean forward for ' + secs(drop.ev.open.t)));
  ol.append(cue(state.catch[1], 'Land', secs(drop.total) + ' after the bus starts'));
  const acc = data.accuracy, e = relief.error(M(t).x, M(t).y), view = el('button', 'See every direction');
  const row = el('div', null, 'row'); view.onclick = () => circle({ x: t.x, y: t.y }, nearest(t.x, t.y)[0]); row.append(view);
  R.append(times, sideView(drop.trace), legend(), ol, row,
    el('p', `Checked against ${acc.drops} real drops on this island: ${acc.atLeastOurBest === acc.drops ? 'none landed sooner than this plan allows' : acc.atLeastOurBest + ' of them took longer than the plan'}.` +
      (acc.glider ? ` From the glider opening to the ground, real players ${acc.glider.bias < 0 ? 'took' : 'were'} about ${Math.abs(acc.glider.bias).toFixed(1)} s ${acc.glider.bias < 0 ? 'longer' : 'quicker'} than the model (middle value of ${acc.glider.n} drops).` : '') + ` The ground height here is good to about ${Math.max(1, Math.round(e))} m.`, 'note'));
  if (animate) play();
}
const busSvg = '<svg width="46" height="62" viewBox="-23 -44 46 62"><g stroke="#101114" stroke-width="1.700"><ellipse cy="-27" rx="17" ry="15.500" fill="#ffffff"/><ellipse cy="-27" rx="6.500" ry="15.500" fill="#a9c4ff"/><path d="m-11-15 2 12M11-15 9-3"/><rect x="-15" y="-3" width="30" height="15" rx="4.500" fill="#2f6bff"/></g><path d="M-11 1h6v5h-6zM-3 1h6v5h-6zM5 1h6v5H5z" fill="#eaf4ff" stroke="none"/></svg>';
const manSvg = '<svg width="52" height="64" viewBox="-26 -46 52 64"><g class="glider"><path d="m-20-21 20 19 20-19M-7-24 0-2 7-24" stroke="#ffffff" stroke-width="1.500"/><path d="M-23-20q2-23 23-23t23 23q-7-7-15 0-8-7-16 0-8-7-15 0z" fill="#2f6bff" stroke="#ffffff" stroke-width="2"/></g><g class="body"><g class="dive" stroke="#fff" stroke-width="4.400"><path d="M0-3v8M-8 2l8-4 8 4M-4 13l4-8 4 8"/></g><g class="hang" stroke="#fff" stroke-width="4.400"><path d="M0-1v8M-6-7l6 6 6-6M-3.500 15 0 7l3.500 8"/></g><circle cy="-8" r="4.400" fill="#ffd48a" stroke="none"/></g></svg>';
const words = { bus: ['On the bus', '#ffffff'], dive: ['Diving', state.dive[1]], open: ['Gliding', state.open[1]], cut: ['Falling', state.cut[1]], catch: ['Landing', state.catch[1]], landed: ['Landed', state.catch[1]] };
function play() {
  show = D.playback(drop);
  const make = (svg, cls) => L.marker(ll(0, 0), { pane: 'actors', interactive: false, keyboard: false, icon: L.divIcon({ className: 'actor ' + cls, html: svg, iconSize: [0, 0] }) }).addTo(map);
  actors = { bus: make(busSvg, 'bus'), man: make(manSvg, 'man') };
  const b = actors.bus.getElement().firstElementChild, m = actors.man.getElement().firstElementChild, part = s => m.querySelector(s);
  b.style.cssText = 'left:-23px;top:-50px'; m.style.cssText = 'left:-26px;top:-48px';
  const glider = part('.glider'), dive = part('.dive'), hang = part('.hang'), body = part('.body');
  const ghost = Array.from({ length: 12 }, (_, i) => line(ll(0, 0), ll(0, 0), { color: '#fff', weight: 11 - i * .7, opacity: 0 }));
  const J = U(drop.jump), T = ll(plan[2].x, plan[2].y), A = ll(plan[0].x, plan[0].y), B = ll(plan[1].x, plan[1].y);
  const mix = (a, c, f) => L.latLng(a.lat + (c.lat - a.lat) * f, a.lng + (c.lng - a.lng) * f), where = s => mix(J, T, drop.distance ? Math.min(1, s.s / drop.distance) : 1);
  const len = E.dist(M(plan[0]), M(plan[1]));
  if (CALM) { actors.bus.setLatLng(J); actors.man.setLatLng(T); return; }
  $('#hud').hidden = false;
  let last = '';
  began = performance.now();
  const tick = now => {
    if (!show || !actors) return;
    const t = Math.max(0, now - began) / 1000 % show.total, s = show.state(t), w = now / 1000, f = s.bus / len;
    actors.bus.setLatLng(mix(A, B, f));
    b.style.opacity = f < 0 || f > 1 ? 0 : Math.min(1, f * len / 60, (1 - f) * len / 60, (show.total - t) / .5, t / .4);
    b.style.transform = `translateY(${Math.sin(w * 2.4) * 2}px) rotate(${Math.sin(w * 1.7) * 2.5}deg)`;
    const flying = t >= show.jumpAt, diving = s.kind === 'dive';
    actors.man.setLatLng(where(s));
    m.style.opacity = flying ? Math.min(1, (show.total - t) / .5) : 0;
    if (flying) {
      const p = map.latLngToLayerPoint(J), r = map.latLngToLayerPoint(T), turn = Math.atan2(r.y - p.y, r.x - p.x) * 180 / Math.PI + 90, o = s.open, pop = o * (1 + .16 * Math.sin(o * Math.PI));
      glider.style.opacity = Math.min(1, o * 2);
      glider.style.transform = `rotate(${Math.sin(w * 2.2) * 4}deg) scale(${.25 + .75 * pop},${pop})`;
      dive.style.opacity = diving ? 1 : 0; hang.style.opacity = diving ? 0 : 1;
      body.style.transform = `rotate(${diving ? turn + Math.sin(w * 7) * 3 : Math.sin(w * 2.2) * 4}deg)`;
    }
    ghost.forEach((g, i) => {
      const older = t - (i + 1) * .055, on = flying && s.kind !== 'landed' && older > show.jumpAt;
      g.setStyle({ opacity: on ? .5 * (1 - i / 12) : 0, color: words[s.kind][1] });
      if (on) g.setLatLngs([where(show.state(older + .055)), where(show.state(older))]);
    });
    const [name, color] = words[s.kind];
    if (name !== last) { last = name; $('#hud b').textContent = name; $('#hud').style.setProperty('--c', color); }
    $('#hud span').textContent = s.kind === 'landed' ? '0 m' : Math.round(s.above) + ' m';
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}
function frameFlight() { if (drop?.reachable) frame([U(drop.jump), ll(plan[2].x, plan[2].y)]); }
map.on('click', e => {
  if (!planning()) return;
  const p = px(e.latlng);
  if (p.x < 0 || p.y < 0 || p.x > data.size || p.y > data.size) return;
  addPoint(p);
  if (plan.length === 3) frameFlight();
});

// ---------------------------------------------------------------- panel
function tab(name) {
  $$('[role=tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === name));
  $$('[data-pane]').forEach(s => { s.hidden = s.dataset.pane !== name; });
  step();
}
function fold(v) { document.body.classList.toggle('folded', v); $('#unfold').hidden = !v; }
$$('[role=tab]').forEach(b => { b.onclick = () => { if (b.dataset.tab !== 'places') clearCircle(); tab(b.dataset.tab); }; });
$('#fold').onclick = () => { fold(true); $('#unfold').focus(); };
$('#unfold').onclick = () => { fold(false); $('#fold').focus(); };
$('#kinds').append(...Object.keys(kinds).filter(k => data.loot[k]?.length).map(k => {
  const b = el('button', null, 'kind'), img = new Image(); b.dataset.kind = k; img.alt = ''; img.src = sprite[k].src;
  const g = data.rates?.[k], rate = g && g[1] >= 8 ? Math.round(100 * g[0] / g[1]) : null, name = el('b', kinds[k][0]);
  if (rate != null) name.append(el('small', 'There ' + rate + '% of the time'));
  b.append(img, name, el('span', data.loot[k].length));
  b.onclick = () => { shown[k] = !shown[k]; drawPins(); };
  return b;
}));
$('#source').textContent = data.source === 'tournament' ? 'Spawn chances come from tournament games on v' + data.version + '.'
  : 'Measured in ' + data.matches + ' recorded games on v' + data.version + '. Places nobody visited in those games show less loot.';
$('#places').append(...ranked.map(r => { const li = el('li'); li.append(placeButton(r.p)); return li; }));
$('#all').onclick = () => { for (const k in kinds) shown[k] = true; drawPins(); };
$('#none').onclick = () => { for (const k in kinds) shown[k] = false; drawPins(); };
$('#names').onchange = e => map.getContainer().classList.toggle('no-names', !e.target.checked);
$('#hideFound').onchange = buildPins;
$('#motion').checked = !CALM;
$('#motion').onchange = e => {
  CALM = !e.target.checked; store.set('motion', !CALM); document.body.classList.toggle('calm', CALM);
  if (plan.length > 2) route(true);
};
$('#zin').onclick = () => map.zoomIn(1);
$('#zout').onclick = () => map.zoomOut(1);
$('#home').onclick = () => home();
$('#clear').onclick = clearPlan;
$('#example').onclick = () => {
  clearPlan(); clearCircle();
  const spot = data.places.find(p => p[0] === 'Hungry Heights') || ranked[0].p;
  plan = [{ x: 205, y: 553 }, { x: 1843, y: 1393 }]; fullRoute(); plan.push({ x: spot[1], y: spot[2] });
  drawPlan(); step(); frameFlight();
};
$('#query').oninput = () => {
  const q = $('#query').value.trim().toLowerCase(), list = $('#hits');
  list.hidden = !q;
  if (!q) return;
  const l = data.places.filter(p => p[0].toLowerCase().includes(q)).sort((a, b) => b[3] - a[3]).slice(0, 6);
  list.replaceChildren(...l.map(placeButton));
  if (!l.length) list.append(el('p', 'No place with that name'));
};
$('#search').onsubmit = e => { e.preventDefault(); $('#hits button')?.click(); $('#query').blur(); };
addEventListener('keydown', e => {
  if (e.key === '/' && document.activeElement !== $('#query')) { e.preventDefault(); fold(false); $('#query').focus(); }
  if (e.key === 'Escape') { $('#query').value = ''; $('#hits').hidden = true; map.closePopup(); if (ring) clearCircle(); }
});
function address() { const c = px(map.getCenter()); return '#' + [Math.round(c.x), Math.round(c.y), map.getZoom().toFixed(2)].join('/'); }
$('#share').onclick = () => navigator.clipboard?.writeText(location.href.split('#')[0] + address()).then(() => toast('Link copied'), () => toast('Could not copy the link'));

// ---------------------------------------------------------------- start
document.documentElement.style.setProperty('--sea', '#0b2c5c');
if (innerWidth <= 720) fold(true);
const link = location.hash.slice(1).split('/').filter(v => v !== 'br').map(Number);
map.setMinZoom(-2);
if (link.length === 3 && link.every(Number.isFinite)) map.setView(ll(link[0], link[1]), link[2], { animate: false }); else home(false);
map.setMinZoom(Math.min(map.getBoundsZoom(bounds, false, L.point(20, 20)), map.getZoom()) - .25);
map.setMaxBounds(bounds.pad(innerWidth > 720 ? .45 : 1.1));
const tiles = L.tileLayer('tiles/br/{z}/{x}/{y}.webp', { bounds, noWrap: true, tileSize: dense ? 128 : 256, zoomOffset: dense ? 1 : 0, minNativeZoom: 0, maxNativeZoom: dense ? 4 : 5, minZoom: -2, maxZoom: 8, keepBuffer: 5, updateInterval: 60 }).addTo(map);
// A blurred copy of the coast continues past the picture, so the island has no hard border.
L.imageOverlay('tiles/br/edge.webp', L.latLngBounds(ll(-2048, 4096), ll(4096, -2048)), { interactive: false }).addTo(map);
buildPins(); zoomLook(); declutter(); step();
map.on('moveend', () => { try { history.replaceState(null, '', address()); } catch { /* opened from disk */ } });
