'use strict';
// Glidehop Map: one island, drawn with Leaflet in plain square coordinates (L.CRS.Simple).
// 2048 map pixels = 256 Leaflet units. Distances for the flight model are metres.
// Flight model and its sources: lib/drop.js. Loot, spawn rates and heights: tools/site/build-data.cjs.
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)], E = window.Engine, D = window.Drop, data = GLIDEHOP_MAP;
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('glidehop-map-' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('glidehop-map-' + k, JSON.stringify(v)); } catch { /* private window */ } },
};
// Animations follow the switch in the panel (on by default), like in the Glidehop app.
let CALM = store.get('motion', true) === false;
document.body.classList.toggle('calm', CALM);
const ll = (x, y) => L.latLng(-y / 8, x / 8), px = p => ({ x: p.lng * 8, y: -p.lat * 8 }), mpp = data.metersPerPixel;
const M = p => ({ x: p.x * mpp, y: p.y * mpp }), U = p => ll(p.x / mpp, p.y / mpp);
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const secs = v => v.toFixed(1) + ' s', metres = m => m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m';
let toastTimer;
function toast(text) {
  $('#toast').textContent = text; $('#toast').classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('on'), 2200);
}

// ---------------------------------------------------------------- the island: heights, places, loot art
const I = window.Island, isle = I.create(data, GLIDEHOP_TERRAIN, D), relief = isle, ground = isle.ground, kinds = I.KINDS, sprite = {};
for (const k in kinds) { sprite[k] = new Image(); sprite[k].src = I.picture(k); }

// ---------------------------------------------------------------- map
const manifest=window.GLIDEHOP_TILES;
if(!manifest || manifest.version!==data.version || manifest.tileSize!==256)throw Error('Missing matching BR tile manifest');
const nativeMax=manifest.maxNativeZoom;
const dense=devicePixelRatio>=1.5, offset=dense?1:0;
const tileRoot='tiles/br/'+manifest.folder+'/';
function tileURL(z,x,y){
  const level=manifest.levels[z];
  return tileRoot+(level.ocean.includes(x+'/'+y)?'ocean':[z,x,y].join('/'))+'.'+manifest.format;
}
// Preserve Leaflet's grid bookkeeping. Only the integer grid selection changes.
// _setZoomTransforms must receive the real fractional zoom, not the selected level.
const SharpTiles=L.TileLayer.extend({
  getTileUrl(c){return tileURL(c.z+offset,c.x,c.y);},
  _setView(center,zoom,noPrune,noUpdate){
    const target=this._clampZoom(Math.ceil(zoom-1e-8));
    if(!noUpdate || this.options.updateWhenZooming && target!==this._tileZoom){
      this._tileZoom=target;
      this._updateLevels();this._resetGrid();this._update(center);
      if(!noPrune)this._pruneTiles();
      this._noPrune=!!noPrune;
    }
    this._setZoomTransforms(center,zoom);
  },
  _pruneTiles(){
    if(!this._map)return;
    // Keep parent and child substitutes during a level transition.
    if(this._loading && Object.keys(this._tiles).length<384)return;
    L.GridLayer.prototype._pruneTiles.call(this);
  }
});
// Leaflet stretches pins and lines while zooming and redraws them afterwards. Redraw every frame, so they keep their size.
L.Renderer.include({ _onZoom() { this._reset(); } });
const renderer = L.canvas({ padding: .4 });
const map = L.map('map', { crs: L.CRS.Simple, zoomControl: false, attributionControl: false, zoomSnap: 0, zoomDelta: 1, scrollWheelZoom: false, maxZoom: nativeMax + 1, minZoom: 0,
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
  return innerWidth > 720 ? { paddingTopLeft: [open ? 456 : 20, 20], paddingBottomRight: [70, 20] }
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
  const hide = $('#hideFound').checked, least = +$('#minChance').value;
  $('#minText').textContent = least ? least + '% of games' : 'any';
  for (const k in kinds) {
    const list = data.loot[k] || [];
    if (!list.length) continue;
    layers[k] = L.layerGroup();
    // spawnProbability (%) and measurementMatchCount travel with every spot.
    for (const [x, y, z, spawnProbability, measurementMatchCount, seen] of list) {
      const id = k + Math.round(x) + '_' + Math.round(y) + '_' + z;
      if (hide && found.has(id)) continue;
      if (least && spawnProbability != null && spawnProbability < least) continue;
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
    q('.chance span').textContent = isle.chance([0, 0, 0, i.spawnProbability, n]);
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
const allChests = isle.chests, placeFacts = p => isle.facts({ x: p[1], y: p[2] });
const ranked = data.places.filter(p => p[3]).map(p => ({ p, ...placeFacts(p) })).sort((a, b) => b.expected - a.expected || b.wide - a.wide);
let placeNow = null;
function showPlace(p, move = true) {
  const f = placeFacts(p), box = $('#place');
  placeNow = p; clearCircle(false); tab('places');
  $('#placeList').hidden = true; box.hidden = false;
  const back = el('button', 'All places', 'back'), facts = el('dl');
  for (const [name, value, note] of isle.table(f)) { const d = el('div'); d.append(el('dt', name), el('dd', value), el('small', note)); facts.append(d); }
  back.onclick = () => { placeNow = null; clearCircle(); box.hidden = true; $('#placeList').hidden = false; };
  const acts = el('div', null, 'row'), land = el('button', 'Plan a drop here'), view = el('button', '360° view');
  view.className = 'main'; view.onclick = () => circle({ x: p[1], y: p[2] }, p[0]); land.onclick = () => landAt({ x: p[1], y: p[2] });
  acts.append(view, land);
  box.replaceChildren(back, el('h2', p[0]), facts, miniHeat(p), acts, el('p', isle.words(f), 'note'));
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
const DARK = I.DARK, state = { dive: ['Dive', I.COLORS.dive], open: ['Glide', I.COLORS.open], cut: ['Glider cut', I.COLORS.cut], catch: ['Landing', I.COLORS.catch] };
// Draws a traced flight on the map, one colour per state.
function drawTrace(trace, from, to, put) {
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1, at = s => U({ x: from.x + (to.x - from.x) * s / len, y: from.y + (to.y - from.y) * s / len });
  put(at(0), at(len), { color: DARK, weight: 10, opacity: .65 });
  for (const r of I.stretches(trace)) put(at(r.a), at(r.b), { color: state[r.state][1], weight: 5, ...(r.state === 'cut' ? { dashArray: '2 8' } : {}) });
}
function sideView(trace) { const f = el('figure'); f.innerHTML = I.sideView(trace); f.append(el('figcaption', 'Side view. Heights near the ground are stretched')); return f; }
function legend() {
  const l = el('div', null, 'legend');
  for (const k of ['dive', 'open', 'cut', 'catch']) { const s = el('span', state[k][0]); s.style.setProperty('--c', state[k][1]); l.append(s); }
  return l;
}
// Where to be at each moment that matters.
function moments(r) {
  const ol = el('ol', null, 'cues');
  for (const m of I.moments(r)) { const li = el('li', m.title); li.style.setProperty('--c', m.color); li.append(el('small', m.text)); ol.append(li); }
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
const flightFrom = angle => isle.from(ring.spot, angle, ring.distance, ring.all);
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
    for (const k of ['open', 'cut', 'catch']) { const color = I.mark(k), l = loop(k); put(l, null, { color: DARK, weight: 7, opacity: .55 }); put(l, null, { color, weight: 3.5, ...(k === 'cut' ? { dashArray: '2 8' } : {}) }); }
    const tagAt = (at, text, color) => { const s = el('span', text); s.style.setProperty('--c', color); ringTags.push(L.marker(at, { pane: 'labels', interactive: false, keyboard: false, icon: L.divIcon({ className: 'tag', html: s }) }).addTo(map)); };
    tagAt(U(best.from), 'Fastest ' + secs(best.time), state.dive[1]);
  }
  const f = flightFrom(ring.angle); ring.flight = f;
  if (f.trace) { drawTrace(f.trace, f.from, ring.to, put); for (const k of ['open', 'cut', 'catch']) if (f.ev[k]) ringLines.push(L.circleMarker(U(f.ev[k]), { renderer: vector, interactive: false, radius: 6, color: '#fff', weight: 2.5, fillColor: I.mark(k), fillOpacity: 1 }).addTo(map)); }
  else put(U(f.from), U(ring.to), { color: '#c9c9d1', weight: 4, dashArray: '4 10' });
  ringLines.push(L.circleMarker(ll(ring.spot.x, ring.spot.y), { renderer: vector, interactive: false, radius: 9, color: '#fff', weight: 4, fillColor: '#2f6bff', fillOpacity: 1 }).addTo(map));
  if (movePin) handle.setLatLng(U(f.from));
  circlePanel(f);
}
function circlePanel(f) {
  const { best, worst } = ring.all;
  $('#circleName').textContent = ring.name;
  $('#angle').value = ring.angle; $('#distance').value = ring.distance;
  $('#angleText').textContent = ring.angle + '°, from the ' + I.compass(ring.angle); $('#distanceText').textContent = ring.distance + ' m away';
  const out = $('#circleResult');
  if (!f.trace) { out.replaceChildren(el('p', 'Too far away. Bring the bus closer to the spot.')); $('#bestWay').hidden = !best; return; }
  const times = el('div', null, 'times'), a = el('div', 'Time to land'), b = el('div', 'Dive angle'), slower = f.time - best.time;
  a.append(el('b', secs(f.time))); b.append(el('b', Math.round(f.dive) + '°')); times.append(a, b);
  out.replaceChildren(times, el('p', slower < .05 ? 'This is the fastest direction.' : secs(slower) + ' slower than the fastest direction.', 'lead'), sideView(f.trace), legend(), moments(f),
    el('p', isle.points(f), 'note'),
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
function clearPlan() { clearLines(); plan = []; wish = null; $('#keep').disabled = $('#lines').disabled = true; for (const p of pins) map.removeLayer(p); pins = []; clearFlight(); step(); }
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
  $('#lines').disabled = false;
  drop = D.plan(M(a), M(b), M(t), ground, rules());
  const R = $('#result'), head = el('h2', nearest(t.x, t.y)[0]);
  R.hidden = false; R.replaceChildren(head);
  if (!drop.reachable) { const b = el('button', 'Try all 12 bus lines'), row = el('div', null, 'row'); b.className = 'main'; b.onclick = () => allLines(t); row.append(b); R.append(el('p', 'Too far from this bus. Pick a spot closer to the line, or see which bus lines reach it.'), row); return; }
  drawTrace(drop.trace, drop.jump, M(t), line);
  tag(U(drop.jump), 'Jump', '#ffffff');
  if (map.latLngToLayerPoint(U(drop.jump)).distanceTo(map.latLngToLayerPoint(U(drop.ev.open))) > 60) tag(U(drop.ev.open), 'Glider opens', state.open[1]);
  const times = el('div', null, 'times'), one = el('div', 'Jump after'), two = el('div', 'Time in the air'), ol = moments(drop);
  one.append(el('b', secs(drop.busTime))); two.append(el('b', secs(drop.time))); times.append(one, two);
  const cue = (c, text, sub) => { const li = el('li', text); li.style.setProperty('--c', c); li.append(el('small', sub)); return li; };
  ol.prepend(cue('#ffffff', 'Jump', secs(drop.busTime) + ' after the bus starts, ' + secs(Math.max(0, drop.busTime - D.RULES.doors)) + ' after the doors open'),
    cue(state.dive[1], 'Dive at ' + Math.round(drop.dive) + '°', drop.forward < 1 ? 'Straight down for ' + secs(drop.ev.open.t) : 'Lean forward for ' + secs(drop.ev.open.t)));
  ol.append(cue(state.catch[1], 'Land', secs(drop.total) + ' after the bus starts'));
  const e = relief.error(M(t).x, M(t).y), view = el('button', 'See every direction');
  const row = el('div', null, 'row'); view.onclick = () => circle({ x: t.x, y: t.y }, nearest(t.x, t.y)[0]); row.append(view);
  R.append(times, calculator(drop), sideView(drop.trace), legend(), ol, squadNote(drop, M(t)), row, precisionNote(e));
  $('#keep').disabled = false;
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

// ---------------------------------------------------------------- calculator details and honest precision
const Ly = window.Layers, acc = data.accuracy, P = acc.precision;
const rules = () => +$('#precision').value === 1 ? { ...D.RULES, dt: .015 } : D.RULES;
const step1 = () => +$('#precision').value || 3, hm = v => (Math.round(v / step1()) * step1()) + ' m';
function calculator(r) {
  const o = r.ev.open, at = U(o), q = px(at), dl = el('dl', null, 'calc');
  const row = (name, value, note) => { const d = el('div'); d.append(el('dt', name), el('dd', value)); if (note) d.append(el('small', note)); dl.append(d); };
  row('Glider opens', hm(o.above) + ' above ground', `at ${Math.round(q.x)}, ${Math.round(q.y)} on the map, ${hm(o.z)} above sea`);
  row('Dive angle', Math.round(r.dive) + '°', r.forward < 1 ? 'straight down' : 'leaning forward at ' + r.forward.toFixed(1) + ' m/s');
  row('You can move after', secs(r.total), secs(r.time) + ' in the air, including ' + D.RULES.land.toFixed(2) + ' s landing');
  return dl;
}
function precisionNote(heightError) {
  const p = el('p', null, P && !P.met ? 'warn' : 'note');
  p.textContent = P ? `Checked against ${P.drops} real drops: times are off by ${P.medianError.toFixed(2)} s in the middle case` +
    (P.met ? '.' : `, so read them as ±${P.medianError.toFixed(1)} s. The goal is ${P.goal} s; more recorded games will get it there.`) +
    ` Ground height here is good to about ${Math.max(1, Math.round(heightError))} m.` : 'No real drops to check against yet.';
  return p;
}
function squadNote(r, to) {
  const s = Ly.squad(D, ground, r, to, { size: 4, gap: .3 }), p = el('p', null, 'note');
  if (!s) return p;
  p.textContent = `Squad of 4, jumping 0.3 s apart: flying the same way they land ${s.sameFlightMetres} m apart. Aiming for the same spot, they land within ${secs(s.aimSpread)} of each other.`;
  return p;
}

// ---------------------------------------------------------------- layers: heatmaps and heights
let heatLayer = null, reliefLayer = null;
const heatCache = {}, imageOf = (rgba, n) => { const c = document.createElement('canvas'); c.width = c.height = n; c.getContext('2d').putImageData(new ImageData(rgba, n, n), 0, 0); return c.toDataURL(); };
function scale(box, lo, hi, unit, note, stops) {
  box.hidden = false; box.replaceChildren();
  const bar = el('i'); bar.style.background = 'linear-gradient(90deg,' + stops.join(',') + ')';
  const nums = el('div', null, 'nums'); nums.append(el('span', lo), el('span', hi));
  box.append(bar, nums, el('small', unit + (note ? '. ' + note : '')));
}
function setHeat(type) {
  if (heatLayer) { map.removeLayer(heatLayer); heatLayer = null; }
  $$('#heatKind [role=radio]').forEach(b => b.setAttribute('aria-checked', b.dataset.heat === (type || '')));
  store.set('heat', type || '');
  if (!type) { $('#heatLegend').hidden = true; return; }
  const h = heatCache[type] ||= Ly.heat(data, type);
  heatLayer = L.imageOverlay(imageOf(Ly.paint(h), h.n), bounds, { interactive: false, className: 'heat' }).addTo(map);
  const fmt = v => type === 'storm' ? Math.round(v) + '%' : v < 10 ? v.toFixed(1) : String(Math.round(v));
  scale($('#heatLegend'), fmt(h.min), fmt(h.max), h.name + ': ' + h.unit, 'From ' + h.from + '.', Ly.VIRIDIS.map(c => `rgb(${c})`));
}
function setRelief(on) {
  if (reliefLayer) { map.removeLayer(reliefLayer); reliefLayer = null; }
  $('#relief').checked = on; store.set('relief', on);
  if (!on) { $('#reliefLegend').hidden = true; return; }
  const r = heatCache.relief ||= Ly.relief(ground, { size: data.size, mpp, known: (x, y) => relief.error(x, y) <= 6 });
  reliefLayer = L.imageOverlay(imageOf(r.px, r.n), bounds, { interactive: false, className: 'relief' }).addTo(map).bringToBack();
  tiles.bringToBack();
  scale($('#reliefLegend'), r.min + ' m', r.max + ' m', 'Height above sea, a white line every ' + r.step + ' m', 'Only ground measured to about 6 m is shaded: where players walked and opened their glider in parsed replays.', ['#46526a', '#9aa3b4', '#f2ece0']);
}
$$('#heatKind [role=radio]').forEach(b => { b.onclick = () => setHeat(b.dataset.heat); });
$('#relief').onchange = e => setRelief(e.target.checked);

// A small chest heatmap of one place, for its panel.
function miniHeat(p) {
  const h = heatCache.chest ||= Ly.heat(data, 'chest'), size = 168, span = 360 / mpp, c = document.createElement('canvas');
  c.width = c.height = size; c.className = 'mini'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'Chest heatmap of ' + p[0]);
  const g = c.getContext('2d'), img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const mx = p[1] - span / 2 + span * x / size, my = p[2] - span / 2 + span * y / size, ci = Math.floor(mx / h.cell), ri = Math.floor(my / h.cell);
    const v = ci >= 0 && ri >= 0 && ci < h.n && ri < h.n ? h.grid[ri * h.n + ci] / h.max : 0, [r, gg, b] = Ly.viridis(v);
    img.data.set([r, gg, b, 255], (y * size + x) * 4);
  }
  g.putImageData(img, 0, 0);
  for (const ch of allChests) { const x = (ch[0] - p[1] + span / 2) / span * size, y = (ch[1] - p[2] + span / 2) / span * size; if (x < 0 || y < 0 || x > size || y > size) continue; g.beginPath(); g.arc(x, y, 2.6, 0, 7); g.fillStyle = '#fff'; g.fill(); }
  g.strokeStyle = '#ffffffaa'; g.setLineDash([3, 4]); g.beginPath(); g.arc(size / 2, size / 2, 150 / mpp / span * size, 0, 7); g.stroke();
  const f = el('figure', null, 'minimap'); f.append(c, el('figcaption', 'Chests around ' + p[0] + '. The ring is 150 m; brighter means more chests per game.'));
  return f;
}

// ---------------------------------------------------------------- plans side by side
const kept = [];
function drawKept(k) {
  for (const l of k.layers || []) map.removeLayer(l);
  k.layers = [];
  const put = l => { k.layers.push(l.addTo(map)); return l; }, c = k.color, A = ll(k.a.x, k.a.y), B = ll(k.b.x, k.b.y), T = ll(k.to.x, k.to.y);
  put(L.polyline([A, B], { renderer: vector, interactive: false, color: c, weight: 2.5, opacity: .7, dashArray: '6 8' }));
  put(L.circleMarker(A, { renderer: vector, interactive: false, radius: 6, color: '#fff', weight: 2, fillColor: Ly.MARKS.busStart, fillOpacity: 1 }));
  if (k.plan.reachable) {
    const J = U(k.plan.jump), O = U(k.plan.ev.open);
    put(L.polyline([J, O, T], { renderer: vector, interactive: false, color: DARK, weight: 8, opacity: .55, lineCap: 'round' }));
    put(L.polyline([J, O, T], { renderer: vector, interactive: false, color: c, weight: 4.5, lineCap: 'round' }));
    put(L.circleMarker(J, { renderer: vector, interactive: false, radius: 6.5, color: '#101114', weight: 2, fillColor: Ly.MARKS.drop, fillOpacity: 1 }));
    const s = el('span', (k.name || 'Plan') + ' · ' + secs(k.plan.total)); s.style.setProperty('--c', c);
    put(L.marker(T, { pane: 'labels', interactive: false, keyboard: false, icon: L.divIcon({ className: 'tag', html: s }) }));
  }
  put(L.circleMarker(T, { renderer: vector, interactive: false, radius: 8, color: c, weight: 3, fillColor: Ly.MARKS.landing, fillOpacity: 1 }));
}
function listKept() {
  $('#kept').hidden = !kept.length;
  const best = Math.min(...kept.filter(k => k.plan.reachable).map(k => k.plan.total));
  $('#keptList').replaceChildren(...kept.map((k, i) => {
    const li = el('li'), dot = el('i'), txt = el('div'), del = el('button', 'Remove');
    dot.style.background = k.color; li.append(dot, txt, del);
    txt.append(el('b', k.name), el('small', k.plan.reachable ? `Move after ${secs(k.plan.total)} · ${secs(k.plan.time)} in the air` + (k.plan.total - best > .05 ? ` · ${secs(k.plan.total - best)} slower` : ' · fastest') : 'Too far from its bus'));
    del.onclick = () => { for (const l of k.layers) map.removeLayer(l); kept.splice(i, 1); listKept(); remember(); };
    return li;
  }));
}
function keep(p) {
  if (kept.length >= Ly.PLAN_COLORS.length) return toast('Six plans at most. Remove one first');
  const used = new Set(kept.map(k => k.color)), color = Ly.PLAN_COLORS.find(c => !used.has(c));
  const k = { ...p, color, name: p.name || nearest(p.to.x, p.to.y)[0], plan: D.plan(M(p.a), M(p.b), M(p.to), ground, rules()) };
  kept.push(k); drawKept(k); listKept(); remember();
  return k;
}
$('#keep').onclick = () => {
  if (plan.length < 3) return toast('Finish a plan first');
  keep({ a: plan[0], b: plan[1], to: plan[2] });
  // Same bus, new landing spot: the next click picks it.
  plan.length = 2; clearFlight(); drawPlan(); step(); $('#keep').disabled = $('#lines').disabled = true;
  toast('Kept. Click another landing spot to compare');
};
$('#newPlan').onclick = () => { clearCircle(); clearPlan(); tab('plan'); fold(false); };
$('#precision').value = String(store.get('precision', 3));
$('#precision').onchange = e => { store.set('precision', +e.target.value); if (plan.length > 2) route(false); for (const k of kept) { k.plan = D.plan(M(k.a), M(k.b), M(k.to), ground, rules()); drawKept(k); } listKept(); };

// ---------------------------------------------------------------- 12 bus lines
let lineLayers = [];
function clearLines() { for (const l of lineLayers) map.removeLayer(l); lineLayers = []; $('#lineList').hidden = true; }
function allLines(spot) {
  clearLines();
  const rows = Ly.bestPerLine(D, ground, spot, Ly.busLines(data.size), M, rules()), best = rows[0];
  const put = l => { lineLayers.push(l.addTo(map)); return l; };
  rows.forEach((r, i) => {
    const l = r.line, e = E.extendToBounds(l.a, l.b, data.size), top = i === 0, ok = r.plan.reachable;
    put(L.polyline([ll(e.a.x, e.a.y), ll(e.b.x, e.b.y)], { renderer: vector, interactive: false, color: top ? Ly.MARKS.best : '#ffffff', weight: top ? 3.5 : 1.5, opacity: top ? .95 : .35, dashArray: top ? null : '4 8' }));
    if (top) put(L.circleMarker(ll(e.a.x, e.a.y), { renderer: vector, interactive: false, radius: 8, color: '#fff', weight: 2.5, fillColor: Ly.MARKS.busStart, fillOpacity: 1 }));
    if (ok) put(L.circleMarker(U(r.plan.jump), { renderer: vector, interactive: false, radius: top ? 8 : 5, color: '#101114', weight: 2, fillColor: top ? Ly.MARKS.best : Ly.MARKS.drop, fillOpacity: 1 }));
  });
  put(L.circleMarker(ll(spot.x, spot.y), { renderer: vector, interactive: false, radius: 9, color: '#fff', weight: 3, fillColor: Ly.MARKS.landing, fillOpacity: 1 }));
  const box = $('#lineList'), ol = el('ol', null, 'lines'), marks = el('div', null, 'marks');
  for (const [k, w] of [['landing', 'Landing'], ['drop', 'Jump spots'], ['best', 'Best'], ['busStart', 'Best bus start']]) { const s = el('span', w); s.style.setProperty('--c', Ly.MARKS[k]); marks.append(s); }
  for (const r of rows) {
    const li = el('li'), b = el('button'), l = r.line;
    b.append(el('b', `Quadrant ${l.quadrant}, part ${l.part}`), el('span', `bus flies ${l.heading}° (${I.compass(l.heading)})`), el('small', r.plan.reachable ? `move after ${secs(r.total)} · ${secs(r.air)} in the air` + (r === best ? ' · best' : ` · ${secs(r.total - best.total)} slower`) : 'too far from this line'));
    b.disabled = !r.plan.reachable;
    b.onclick = () => { clearLines(); clearPlan(); plan = [{ ...l.a }, { ...l.b }]; fullRoute(); plan.push({ x: spot.x, y: spot.y }); drawPlan(); step(); frameFlight(); };
    li.append(b); ol.append(li);
  }
  box.hidden = false; box.replaceChildren(el('h3', 'Best drop for each bus line'), marks, ol);
  frame([ll(0, 0), ll(data.size, data.size)], 0, 3);
}
$('#lines').onclick = () => { if (plan.length > 2) allLines(plan[2]); };

// ---------------------------------------------------------------- export and share
function remember() { try { history.replaceState(null, '', address()); } catch { /* opened from disk */ } }
$('#exportJson').onclick = () => {
  const list = [...kept]; if (plan.length > 2 && drop?.reachable) list.push({ a: plan[0], b: plan[1], to: plan[2], name: nearest(plan[2].x, plan[2].y)[0], color: 'flight', plan: drop });
  if (!list.length) return toast('Make a plan first');
  const json = Ly.toJSON(list.map(k => ({ ...k, deploy: k.plan.reachable ? (q => ({ x: Math.round(q.x), y: Math.round(q.y) }))(px(U(k.plan.ev.open))) : null })), { version: data.version, precision: step1(), accuracy: P });
  save(new Blob([JSON.stringify(json, null, 1)], { type: 'application/json' }), 'glidehop-plans.json');
};
function save(blob, name) { const a = el('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast('Saved ' + name); }
// The picture is drawn from what is on screen: map tiles, layers, pins and lines. Place names are added as text.
$('#exportPng').onclick = async () => {
  const box = map.getContainer().getBoundingClientRect(), c = document.createElement('canvas'), k = devicePixelRatio || 1;
  c.width = box.width * k; c.height = box.height * k;
  const g = c.getContext('2d'); g.scale(k, k); g.fillStyle = getComputedStyle(map.getContainer()).backgroundColor; g.fillRect(0, 0, box.width, box.height);
  const place = (node, draw) => { const r = node.getBoundingClientRect(); if (r.width && r.height) draw(r.left - box.left, r.top - box.top, r.width, r.height); };
  for (const img of map.getContainer().querySelectorAll('.leaflet-tile-pane img, .leaflet-overlay-pane img')) if (img.complete && img.naturalWidth) {
    g.save(); g.globalAlpha = +getComputedStyle(img).opacity || 1; place(img, (x, y, w, h) => g.drawImage(img, x, y, w, h)); g.restore();
  }
  for (const cv of map.getContainer().querySelectorAll('canvas')) place(cv, (x, y, w, h) => g.drawImage(cv, x, y, w, h));
  for (const svg of map.getContainer().querySelectorAll('svg.leaflet-zoom-animated')) {
    const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    await img.decode().catch(() => {}); place(svg, (x, y, w, h) => g.drawImage(img, x, y, w, h));
  }
  g.font = '600 13px Onest, sans-serif'; g.textAlign = 'center'; g.lineWidth = 4; g.strokeStyle = '#0b0c0fcc'; g.fillStyle = '#fff';
  for (const t of map.getContainer().querySelectorAll('.place:not(.crowd) span, .tag span')) place(t, (x, y, w, h) => { g.strokeText(t.textContent, x + w / 2, y + h / 2 + 4); g.fillText(t.textContent, x + w / 2, y + h / 2 + 4); });
  g.textAlign = 'left'; g.font = '700 15px Onest, sans-serif'; g.fillStyle = '#ffffffee'; g.strokeText('Glidehop · glidehop.com', 16, box.height - 18); g.fillText('Glidehop · glidehop.com', 16, box.height - 18);
  c.toBlob(b => b ? save(b, 'glidehop-plan.png') : toast('Could not make the picture'), 'image/png');
};

// ---------------------------------------------------------------- light and dark
function theme(light) {
  document.documentElement.classList.toggle('light', light); store.set('theme', light ? 'light' : 'dark');
  $('#theme').setAttribute('aria-label', light ? 'Switch to dark look' : 'Switch to light look');
  document.querySelector('meta[name=theme-color]').content = light ? '#f4f5f7' : '#141416';
}
$('#theme').onclick = () => theme(!document.documentElement.classList.contains('light'));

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
  map.options.fadeAnimation=map._fadeAnimated=!CALM && L.Browser.any3d;
  map.getContainer().classList.toggle('leaflet-fade-anim',map._fadeAnimated);
  map.options.zoomAnimation=!CALM;
  if (plan.length > 2) route(true);
};
$('#zin').onclick = () => map.zoomIn(1,{animate:!CALM});
$('#zout').onclick = () => map.zoomOut(1,{animate:!CALM});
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
function address() {
  const c = px(map.getCenter()), list = kept.map(k => ({ a: k.a, b: k.b, to: k.to, name: k.name }));
  if (plan.length > 2) list.push({ a: plan[0], b: plan[1], to: plan[2] });
  return '#' + [Math.round(c.x), Math.round(c.y), map.getZoom().toFixed(2)].join('/') + (list.length ? '&p=' + Ly.encode(list) : '');
}
$('#share').onclick = () => navigator.clipboard?.writeText(location.href.split('#')[0] + address()).then(() => toast(kept.length || plan.length > 2 ? 'Link with your plans copied' : 'Link copied'), () => toast('Could not copy the link'));

// ---------------------------------------------------------------- start
document.documentElement.style.setProperty('--sea', '#0b2c5c');
if (innerWidth <= 720) fold(true);
const [view, shared] = location.hash.slice(1).split('&p='), link = view.split('/').filter(v => v !== 'br').map(Number);
map.setMinZoom(-2);
if (link.length === 3 && link.every(Number.isFinite)) map.setView(ll(link[0], link[1]), link[2], { animate: false }); else home(false);
map.setMinZoom(Math.min(map.getBoundsZoom(bounds, false, L.point(20, 20)), map.getZoom()) - .25);
map.setMaxBounds(bounds.pad(1.1)); // wide enough to centre the island beside the panel
const basePane=map.createPane('baseMap');basePane.style.zIndex=180;basePane.style.pointerEvents='none';
const overview=L.imageOverlay(tileURL(0,0,0),bounds,{pane:'baseMap',interactive:false}).addTo(map);
const tiles=new SharpTiles('',{bounds,noWrap:true,tileSize:dense?128:256,zoomOffset:offset,
  minNativeZoom:-offset,maxNativeZoom:nativeMax-offset,minZoom:-2,maxZoom:nativeMax+1,
  keepBuffer:6,updateInterval:50,updateWhenZooming:true}).addTo(map);
const warmed=new Map();
function warmTiles(){
  const zoom=map.getZoom()+offset, z=Math.ceil(zoom-1e-8)+1;
  if(z>nativeMax || z<1 || z-zoom>1.3)return;
  const n=2**z,box=map.getBounds(),nw=map.project(box.getNorthWest(),z).divideBy(256).floor(),
    se=map.project(box.getSouthEast(),z).divideBy(256).floor();
  const candidates=[],c=map.project(map.getCenter(),z).divideBy(256);
  for(let x=Math.max(0,nw.x);x<=Math.min(n-1,se.x);x++)
    for(let y=Math.max(0,nw.y);y<=Math.min(n-1,se.y);y++)
      candidates.push([Math.hypot(x+.5-c.x,y+.5-c.y),x,y]);
  for(const [,x,y] of candidates.sort((a,b)=>a[0]-b[0]).slice(0,24)){
    const url=tileURL(z,x,y);if(warmed.has(url))continue;
    const im=new Image();im.fetchPriority='low';im.decoding='async';im.src=url;warmed.set(url,im);
    if(warmed.size>64)warmed.delete(warmed.keys().next().value);
  }
}
map.on('moveend',warmTiles);
tiles.on('load',()=>{if(!tiles._noPrune)tiles._pruneTiles();warmTiles();});
// A thin moving line while sharper pictures load. It waits a moment, so quick loads do not flicker.
let busyTimer;
const busy=on=>{clearTimeout(busyTimer);if(on)busyTimer=setTimeout(()=>$('#busy').hidden=false,250);else $('#busy').hidden=true;};
tiles.on('loading',()=>busy(true)).on('load',()=>busy(false));if(tiles.isLoading())busy(true);
// Zoom and tile under the pointer, or in the middle of the screen on a phone. Off until it is switched on, also with T.
let pointer=null;
function tileInfo(){
  if($('#tileInfo').hidden)return;
  const z=Math.max(0,Math.min(nativeMax,Math.ceil(map.getZoom()+offset-1e-8))),at=pointer?map.containerPointToLatLng(pointer):map.getCenter(),
    t=map.project(at,z).divideBy(256).floor(),inside=[t.x,t.y].every(v=>v>=0&&v<2**z);
  $('#tileInfo').replaceChildren(el('b','Zoom '+map.getZoom().toFixed(1)),el('span',inside?'Tile '+[z,t.x,t.y].join('/'):'Outside the map'),el('span','Detail '+z+' of '+nativeMax));
}
function showInfo(on){$('#info').checked=on;$('#tileInfo').hidden=!on;store.set('info',on);tileInfo();}
$('#info').onchange=e=>showInfo(e.target.checked);
addEventListener('keydown',e=>{if(e.key.toLowerCase()==='t'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.target.closest('input:not([type=checkbox]),select'))showInfo($('#tileInfo').hidden);});
map.on('move zoom',tileInfo).on('mousemove',e=>{pointer=e.containerPoint;tileInfo();}).on('mouseout',()=>{pointer=null;tileInfo();});
showInfo(store.get('info',false));
// A blurred copy of the coast continues past the picture, so the island has no hard border.
L.imageOverlay('tiles/br/edge.webp', L.latLngBounds(ll(-2048, 4096), ll(4096, -2048)), { interactive: false }).addTo(map);
buildPins(); zoomLook(); declutter(); step();
$('#minChance').oninput = buildPins;
theme(store.get('theme', 'dark') === 'light');
setHeat(store.get('heat', '')); setRelief(!!store.get('relief', false));
// Plans from a shared link: all but the last are kept side by side, the last one is the open plan.
if (shared) { const list = Ly.decode(shared); list.slice(0, -1).forEach(keep); const last = list.at(-1); if (last) { tab('plan'); plan = [last.a, last.b, last.to]; drawPlan(); step(); } }
map.on('moveend', () => { try { history.replaceState(null, '', address()); } catch { /* opened from disk */ } });
