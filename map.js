'use strict';
// Dropline Map. Leaflet with plain square coordinates: 2048 map pixels = 256 Leaflet units.
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)], E = window.Engine;
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('dropline-map-' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('dropline-map-' + k, JSON.stringify(v)); } catch { /* private window */ } },
};
// Animations follow the switch in the panel (on by default), like in the Dropline app.
let CALM = store.get('motion', true) === false;
document.body.classList.toggle('calm', CALM);
const ll = (x, y) => L.latLng(-y / 8, x / 8), px = p => ({ x: p.lng * 8, y: -p.lat * 8 });
let toastTimer;
function toast(text) {
  $('#toast').textContent = text; $('#toast').classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('on'), 2200);
}

// ---------------------------------------------------------------- loot art, drawn once and shared
const K = '#101a30', box = 'M4 18q0-11 10-11h20q10 0 10 11v21q0 3-3 3H7q-3 0-3-3z', lid = 'M4 21v-3Q4 7 14 7h20q10 0 10 11v3z', straps = 'M10 8h7v34h-7zM31 8h7v34h-7z';
const art = {
  chest: `<path d="${box}" fill="#d9822b"/><path d="${lid}" fill="#ffc33d"/><path d="${straps}" fill="#ffe27a"/><path d="M4 21h40" stroke="${K}" stroke-width="3"/><rect x="18.5" y="16" width="11" height="12" rx="2.5" fill="#fff3b8" stroke="${K}" stroke-width="2.6"/><path d="${box}" fill="none" stroke="${K}" stroke-width="3"/>`,
  rare: `<path d="${box}" fill="#7d3ff0"/><path d="${lid}" fill="#b98bff"/><path d="${straps}" fill="#e2ceff"/><path d="M4 21h40" stroke="${K}" stroke-width="3"/><path d="m24 13 3 6 6 1-4.500 4.500 1 6.500-5.500-3-5.500 3 1-6.500L15 20l6-1z" fill="#fff" stroke="${K}" stroke-width="2"/><path d="${box}" fill="none" stroke="${K}" stroke-width="3"/>`,
  ammo: `<path d="M16 15V8h16v7" fill="none" stroke="${K}" stroke-width="7"/><path d="M16 15V8h16v7" fill="none" stroke="#b9f0a8" stroke-width="2.6"/><rect x="5" y="14" width="38" height="27" rx="3" fill="#3f9a5c" stroke="${K}" stroke-width="3"/><path d="M5 21h38" stroke="${K}" stroke-width="2.6"/><path d="M15 36v-7q0-3 2.500-3t2.500 3v7zM22 36v-7q0-3 2.500-3t2.500 3v7zM29 36v-7q0-3 2.500-3t2.500 3v7z" fill="#ffe08a" stroke="${K}" stroke-width="1.8"/>`,
  floor: `<circle cx="24" cy="24" r="19" fill="#2f8df5" stroke="${K}" stroke-width="3"/><path d="M11 20h24l3 3v4H25l-2 3h-4l-1 7h-6l1.500-10H11z" fill="#fff" stroke="${K}" stroke-width="2.2"/>`,
  produce: `<circle cx="17" cy="16" r="8" fill="#ff6653" stroke="${K}" stroke-width="2.6"/><path d="M25 21q-1-14 14-13-1 13-14 13z" fill="#7ed76a" stroke="${K}" stroke-width="2.6"/><path d="M4 21h40l-3 20H7z" fill="#e6964a" stroke="${K}" stroke-width="3"/><path d="M6 30h36M16 22v18M32 22v18" stroke="#8a4b1c" stroke-width="2.4"/>`,
  supply: `<path d="M8 19q0-15 16-15t16 15q-4-3-8 0-4-3-8 0-4-3-8 0-4-3-8 0z" fill="#ff5c7c" stroke="${K}" stroke-width="2.8"/><path d="m8 19 9 10m23-10-9 10M24 19v10" stroke="#fff" stroke-width="1.8"/><rect x="14" y="28" width="20" height="16" rx="2" fill="#4aa8ff" stroke="${K}" stroke-width="2.8"/><path d="M14 34h20M24 28v16" stroke="#fff" stroke-width="2.4"/>`,
  llama: `<path d="M13 43V24l-3-14 6 5h9l5-6 1 16 8 3v7l-7 2v6z" fill="#b25cff" stroke="${K}" stroke-width="3"/><path d="M13 27h18M13 34h19" stroke="#5fe3ff" stroke-width="3.4"/><path d="M14 41h17" stroke="#ff7bd0" stroke-width="3"/><circle cx="26" cy="22" r="2" fill="${K}"/>`,
};
const kinds = {
  chest: ['Chests', 'Chest', '#ffc33d'], rare: ['Rare chests', 'Rare chest', '#b98bff'], floor: ['Floor loot', 'Floor loot', '#4aa8ff'],
  ammo: ['Ammo boxes', 'Ammo box', '#62d77f'], produce: ['Food boxes', 'Food box', '#ff9a4d'], supply: ['Supply drops', 'Supply drop', '#ff5c7c'], llama: ['Llamas', 'Llama', '#c07bff'],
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
map.createPane('actors').style.zIndex = 680;
map.getPane('actors').style.pointerEvents = 'none';
const vector = L.svg({ pane: 'flight', padding: .6 });
const bounds = L.latLngBounds(ll(0, 2048), ll(2048, 0));

// A scale bar in game metres.
const Scale = L.Control.Scale.extend({ _updateMetric() {
  const real = this.metresFor(this.options.maxWidth), m = this._getRoundNum(real);
  this._updateScale(this._mScale, m < 1000 ? m + ' m' : m / 1000 + ' km', m / real);
}, metresFor: w => w / (256 * 2 ** map.getZoom()) * 2048 * (data?.metersPerPixel || 1) });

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

// Loot pins share one canvas, so thousands of them stay smooth.
const Pin = L.CircleMarker.extend({ _updatePath() {
  const r = this._renderer, c = r._ctx, p = this._point, o = this.options;
  if (!r._drawing || this._empty()) return;
  const z = map.getZoom();
  c.save(); c.globalAlpha = found.has(o.id) ? .32 : 1;
  if (z < 2.7) {
    c.beginPath(); c.arc(p.x, p.y, 4.2, 0, 7); c.fillStyle = kinds[o.kind][2]; c.fill(); c.lineWidth = 1.6; c.strokeStyle = '#071026'; c.stroke();
  } else {
    const s = Math.min(38, 15 + z * 4.6) * (o.kind === 'floor' ? .78 : 1);
    c.imageSmoothingQuality = 'high'; c.shadowColor = '#030a1c99'; c.shadowBlur = 5; c.shadowOffsetY = 2;
    c.drawImage(sprite[o.kind], p.x - s / 2, p.y - s / 2, s, s);
  }
  c.restore();
} });
let data, tiles, frame, layers = {}, found = new Set();
const placeLayer = L.layerGroup().addTo(map);
const shown = store.get('kinds', { chest: true, rare: true, floor: false, ammo: false, produce: false, supply: false, llama: false });
new Scale({ position: 'bottomright', imperial: false, maxWidth: 110 }).addTo(map);
const between = (a, x, y) => Math.hypot(a[0] - x, a[1] - y);
const nearest = (x, y) => data.places.reduce((best, p) => Math.hypot(p[1] - x, p[2] - y) < Math.hypot(best[1] - x, best[2] - y) ? p : best);
const metres = m => m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m';

// The free space beside the panel.
function padding() {
  const open = !document.body.classList.contains('folded');
  return innerWidth > 720 ? { paddingTopLeft: [open ? 368 : 20, 20], paddingBottomRight: [70, 20] }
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
    for (const [x, y, z, games] of list) {
      const id = k + Math.round(x) + '_' + Math.round(y) + '_' + z;
      if (hide && found.has(id)) continue;
      const m = new Pin(ll(x, y), { renderer, radius: 11, kind: k, id });
      m.info = { x, y, z, games, id, k };
      m.on('click', e => { L.DomEvent.stop(e); if (planning()) addPoint({ x, y }); else open(m.info); });
      layers[k].addLayer(m);
    }
  }
  drawPins();
}
function open(i) {
  const p = nearest(i.x, i.y), d = Math.hypot(p[1] - i.x, p[2] - i.y) * data.metersPerPixel, moving = i.k === 'supply' || i.k === 'llama', el = document.createElement('div');
  el.innerHTML = '<div class="pop"><img alt=""><div><b></b><small></small></div></div><div class="acts"><button class="go">Land here</button><button class="got"></button></div>';
  el.querySelector('img').src = sprite[i.k].src;
  el.querySelector('b').textContent = kinds[i.k][1];
  el.querySelector('small').textContent = (d < 90 ? 'In ' + p[0] : metres(d) + ' from ' + p[0]) + (moving ? '. The spot changes every game' : '. Seen in ' + i.games + ' of ' + data.matches + ' games');
  const got = el.querySelector('.got'), word = () => { got.textContent = found.has(i.id) ? 'Not looted' : 'Looted'; };
  word();
  if (moving) got.remove();
  got.onclick = () => {
    if (!found.delete(i.id)) found.add(i.id);
    store.set('found-' + data.id, [...found]); word();
    if ($('#hideFound').checked) map.closePopup();
    buildPins();
  };
  el.querySelector('.go').onclick = () => {
    map.closePopup(); tab('plan');
    if (plan.length > 1) { plan.length = 2; addPoint({ x: i.x, y: i.y }); frameFlight(); }
    else { wish = { x: i.x, y: i.y }; toast('Now click where the bus starts'); step(); }
  };
  L.popup({ offset: [0, -6], maxWidth: 240 }).setLatLng(ll(i.x, i.y)).setContent(el).openOn(map);
}

const sea = { br: '#0b2c5c', doomsday: '#0c2340' };
function load(id, view) {
  data = DROPLINE_MAPS.find(m => m.id === id) || DROPLINE_MAPS[0];
  clearPlan(); map.closePopup();
  const c = sea[data.id];
  document.documentElement.style.setProperty('--sea', c);
  for (const l of [tiles, frame]) if (l) map.removeLayer(l);
  map.setMinZoom(-2); map.setMaxBounds(null);
  if (view) map.setView(ll(view.x, view.y), view.z, { animate: false }); else home(false);
  map.setMinZoom(Math.min(map.getBoundsZoom(bounds, false, L.point(20, 20)), map.getZoom()) - .25);
  map.setMaxBounds(bounds.pad(innerWidth > 720 ? .45 : 1.1));
  tiles = L.tileLayer('tiles/' + data.id + '/{z}/{x}/{y}.webp', { bounds, noWrap: true, tileSize: dense ? 128 : 256, zoomOffset: dense ? 1 : 0, minNativeZoom: 0, maxNativeZoom: dense ? 4 : 5, minZoom: -2, maxZoom: 8, keepBuffer: 5, updateInterval: 60 }).addTo(map);
  // A blurred copy of the coast continues past the picture, so the island has no hard border.
  frame = L.imageOverlay('tiles/' + data.id + '/edge.webp', L.latLngBounds(ll(-2048, 4096), ll(4096, -2048)), { interactive: false }).addTo(map);
  placeLayer.clearLayers();
  for (const [name, x, y, main] of data.places) {
    const e = document.createElement('span'); e.textContent = name;
    const m = L.marker(ll(x, y), { pane: 'labels', interactive: false, keyboard: false, icon: L.divIcon({ className: 'place' + (main ? '' : ' minor'), html: e }) }).addTo(placeLayer);
    m.spot = [x, y]; m.name = name; m.main = !!main;
  }
  found = new Set(store.get('found-' + data.id, []));
  $('#kinds').replaceChildren(...Object.keys(kinds).filter(k => data.loot[k]?.length).map(k => {
    const b = document.createElement('button'); b.className = 'kind'; b.dataset.kind = k; b.style.setProperty('--c', kinds[k][2]);
    b.innerHTML = '<img alt=""><b></b><span></span>';
    b.children[0].src = sprite[k].src; b.children[1].textContent = kinds[k][0]; b.children[2].textContent = data.loot[k].length;
    b.onclick = () => { shown[k] = !shown[k]; drawPins(); };
    return b;
  }));
  $('#source').textContent = 'Found in ' + data.matches + ' recorded games on v' + data.version + '. Places nobody visited in those games show less loot.';
  const reach = 170 / data.metersPerPixel, count = (p, l) => l.filter(q => between(q, p[1], p[2]) < reach).length;
  const chests = [...(data.loot.chest || []), ...(data.loot.rare || [])], solid = [...chests, ...(data.loot.floor || []), ...(data.loot.ammo || [])];
  data.rank = data.places.filter(p => p[3]).map(p => ({ p, chests: count(p, chests), all: count(p, solid) })).sort((a, b) => b.chests - a.chests || b.all - a.all);
  $('#places').replaceChildren(...data.rank.map(r => { const li = document.createElement('li'); li.append(placeButton(r.p, r)); return li; }));
  $$('#islands button').forEach(b => b.setAttribute('aria-pressed', b.dataset.id === data.id));
  $('#ranked').hidden = data.id !== 'br';
  store.set('island', data.id);
  buildPins(); zoomLook(); declutter();
}
function placeButton(p, r) {
  const b = document.createElement('button'), s = document.createElement('span'), c = document.createElement('small');
  s.textContent = p[0]; c.textContent = r ? r.chests + (r.chests === 1 ? ' chest' : ' chests') : ''; b.append(s, c);
  b.onclick = () => { $('#query').value = ''; $('#hits').hidden = true; if (innerWidth <= 720) fold(true); fly(p[1], p[2], p[3] ? 4.3 : 5); };
  return b;
}
function zoomLook() { const z = map.getZoom(), c = map.getContainer().classList; c.toggle('far', z < 3.1); c.toggle('close', z > 3.8); }
map.on('zoom zoomend', zoomLook);
// When names would overlap, the place with more loot keeps its name.
function declutter() {
  const z = map.getZoom(), size = z > 3.8 ? 19 : 15.5, kept = [], labels = [];
  placeLayer.eachLayer(m => labels.push(m));
  const weight = m => m.main ? 1000 + (data.rank.find(r => r.p[1] === m.spot[0] && r.p[2] === m.spot[1])?.all || 0) : 0;
  labels.sort((a, b) => weight(b) - weight(a));
  for (const m of labels) {
    const p = map.project(m.getLatLng(), z), w = m.name.length * size * (m.main ? .27 : .22) + 4, seen = m.main || z >= 3.1;
    const hit = seen && kept.some(k => Math.abs(k.x - p.x) < k.w + w && Math.abs(k.y - p.y) < size + 3);
    m.getElement()?.classList.toggle('crowd', hit);
    if (seen && !hit) kept.push({ x: p.x, y: p.y, w });
  }
}
map.on('zoomend', () => { if (data?.rank) declutter(); });

// ---------------------------------------------------------------- drop planner
let plan = [], wish = null, pins = [], lines = [], tags = [], actors = null, drop = null, show = null, began = 0, raf = 0, ranked = false, P = null;
const planning = () => document.body.classList.contains('planning');
const M = p => ({ x: p.x * data.metersPerPixel, y: p.y * data.metersPerPixel }), U = p => ll(p.x / data.metersPerPixel, p.y / data.metersPerPixel);
// Landing height comes from loot recorded close by.
function ground(p) {
  const near = Object.values(data.loot).flat().filter(l => l[2] && between(l, p.x, p.y) * data.metersPerPixel < 45).map(l => l[2]).sort((a, b) => a - b);
  return Math.max(0, near.length ? near[near.length >> 1] : 15);
}
function clearFlight() {
  cancelAnimationFrame(raf); raf = 0;
  for (const l of [...lines, ...tags]) map.removeLayer(l);
  lines = []; tags = [];
  if (actors) { map.removeLayer(actors.bus); map.removeLayer(actors.man); actors = null; }
  placeLayer.eachLayer(m => m.getElement()?.classList.remove('under'));
  $('#hud').hidden = true; $('#result').hidden = true; drop = show = null;
}
function clearPlan() { plan = []; wish = null; for (const p of pins) map.removeLayer(p); pins = []; clearFlight(); step(); }
function step() {
  const n = plan.length;
  $$('#steps li').forEach((l, i) => { l.className = i < n ? 'done' : i === n ? 'now' : ''; });
  document.body.classList.toggle('planning', n < 3 && !$('[data-pane=plan]').hidden);
}
function fullRoute() { const e = E.extendToBounds(plan[0], plan[1], 2048); plan[0] = e.a; plan[1] = e.b; }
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
    const m = L.marker(ll(p.x, p.y), { draggable: true, autoPan: true, pane: 'flight', title: ['Bus start', 'Bus end', 'Landing spot'][i] + '. Drag to move', icon: L.divIcon({ className: 'pin ' + ['a', 'b', 'land'][i], iconSize: i === 2 ? [24, 24] : [22, 22] }) }).addTo(map);
    m.on('drag', e => { const q = px(e.target.getLatLng()); plan[i] = { x: E.clamp(q.x, 0, 2048), y: E.clamp(q.y, 0, 2048) }; if (plan.length > 1) route(false); });
    m.on('dragend', () => { if (i < 2 && plan.length > 1) { fullRoute(); drawPlan(); } else if (plan.length > 1) route(true); });
    return m;
  });
  if (plan.length > 1) route(true);
}
function line(a, b, o) { const l = L.polyline([a, b], { interactive: false, renderer: vector, lineCap: 'round', ...o }).addTo(map); lines.push(l); return l; }
function tag(at, text, color) {
  const s = document.createElement('span'); s.textContent = text; s.style.setProperty('--c', color);
  tags.push(L.marker(at, { pane: 'labels', interactive: false, keyboard: false, icon: L.divIcon({ className: 'tag', html: s }) }).addTo(map));
}
function route(animate) {
  clearFlight();
  const [a, b, t] = plan, A = ll(a.x, a.y), B = ll(b.x, b.y), dark = '#061026';
  line(A, B, { color: dark, weight: 9, opacity: .6 }); line(A, B, { color: '#f2f7ff', weight: 4 });
  if (!t) return;
  // The landing pin replaces the name it covers. The panel still shows it.
  placeLayer.eachLayer(m => m.getElement()?.classList.toggle('under', between(m.spot, t.x, t.y) * data.metersPerPixel < 40));
  P = E.profileFor(data.id === 'br' ? 'br' : 'reload-omegaentrust', ranked).phys;
  drop = E.computeDrop({ a: M(a), b: M(b) }, M(t), ground(t), P, 'cancel');
  const R = $('#result'), title = document.createElement('h2');
  R.hidden = false; title.textContent = nearest(t.x, t.y)[0]; R.replaceChildren(title);
  if (!drop.reachable) { const p = document.createElement('p'); p.textContent = 'Too far from this bus. Pick a spot closer to the line.'; R.append(p); return; }
  const J = U(drop.jump), D = U(drop.deployPoint), T = ll(t.x, t.y), F = f => L.latLng(D.lat + (T.lat - D.lat) * f, D.lng + (T.lng - D.lng) * f);
  line(J, D, { color: dark, weight: 10, opacity: .65 }); line(D, T, { color: dark, weight: 10, opacity: .65 });
  line(J, D, { color: '#6fb6ff', weight: 5 });
  for (const s of E.flightSegments(drop.air)) line(F(s.start), F(s.end), s.kind === 'cut' ? { color: '#ff6f9c', weight: 5, dashArray: '1 9' } : { color: '#3fe0c5', weight: 5 });
  tag(J, 'Jump', '#ffc94d');
  tag(D, 'Glider opens', '#6fb6ff');
  const s = v => v.toFixed(1) + ' s', times = document.createElement('div');
  times.className = 'times'; times.innerHTML = '<div>Jump after<b></b></div><div>Time in the air<b></b></div>';
  times.querySelectorAll('b')[0].textContent = s(drop.busTime); times.querySelectorAll('b')[1].textContent = s(drop.airborne);
  const ol = document.createElement('ol');
  const cue = (c, head, sub) => { const li = document.createElement('li'), n = document.createElement('small'); li.style.setProperty('--c', c); n.textContent = sub; li.append(head, n); ol.append(li); };
  cue('#ffc94d', 'Jump', s(drop.busTime) + ' after the bus starts');
  cue('#6fb6ff', 'Dive', (drop.air.down > 50 ? 'Nose down for ' : 'Hold forward for ') + s(drop.air.freefall));
  for (const q of E.flightCues(drop.air)) {
    const up = 'About ' + Math.round(q.height) + ' m up';
    if (q.kind === 'deploy') cue('#3fe0c5', 'Glider opens', up);
    if (q.kind === 'cut') cue('#ff6f9c', 'Cut the glider', 'After gliding ' + s(q.seconds));
    if (q.kind === 'reopen') cue('#3fe0c5', 'Glider opens again', up);
    if (q.kind === 'final') cue('#ff6f9c', 'Last cut', up + '. You may take damage');
  }
  const note = document.createElement('p'); note.className = 'note'; note.textContent = 'Times are estimates.';
  R.append(times, ol, note);
  if (animate) play();
}
const busSvg = '<svg width="46" height="62" viewBox="-23 -44 46 62"><g stroke="#eaf4ff" stroke-width="1.700"><ellipse cy="-27" rx="17" ry="15.500" fill="#3f9bff"/><ellipse cy="-27" rx="6.500" ry="15.500" fill="#79bdff"/><path d="m-11-15 2 12M11-15 9-3"/><rect x="-15" y="-3" width="30" height="15" rx="4.500" fill="#2467cf"/></g><path d="M-11 1h6v5h-6zM-3 1h6v5h-6zM5 1h6v5H5z" fill="#eaf4ff" stroke="none"/></svg>';
const manSvg = '<svg width="52" height="64" viewBox="-26 -46 52 64"><g class="glider"><path d="m-20-21 20 19 20-19M-7-24 0-2 7-24" stroke="#eafffb" stroke-width="1.500"/><path d="M-23-20q2-23 23-23t23 23q-7-7-15 0-8-7-16 0-8-7-15 0z" fill="#36dcc3" stroke="#eafffb" stroke-width="2"/></g><g class="body"><g class="dive" stroke="#fff" stroke-width="4.400"><path d="M0-3v8M-8 2l8-4 8 4M-4 13l4-8 4 8"/></g><g class="hang" stroke="#fff" stroke-width="4.400"><path d="M0-1v8M-6-7l6 6 6-6M-3.500 15 0 7l3.500 8"/></g><circle cy="-8" r="4.400" fill="#ffd48a" stroke="none"/></g></svg>';
const words = { bus: ['On the bus', '#ffc94d'], dive: ['Diving', '#6fb6ff'], glide: ['Gliding', '#3fe0c5'], cut: ['Falling', '#ff6f9c'], landed: ['Landed', '#ff6f9c'] };
function play() {
  show = E.playback(drop, P);
  const make = (svg, cls) => L.marker(ll(0, 0), { pane: 'actors', interactive: false, keyboard: false, icon: L.divIcon({ className: 'actor ' + cls, html: svg, iconSize: [0, 0] }) }).addTo(map);
  actors = { bus: make(busSvg, 'bus'), man: make(manSvg, 'man') };
  const b = actors.bus.getElement().firstElementChild, m = actors.man.getElement().firstElementChild, part = s => m.querySelector(s);
  b.style.cssText = 'left:-23px;top:-50px'; m.style.cssText = 'left:-26px;top:-48px';
  const glider = part('.glider'), dive = part('.dive'), hang = part('.hang'), body = part('.body');
  const ghost = Array.from({ length: 12 }, (_, i) => line(ll(0, 0), ll(0, 0), { color: '#fff', weight: 11 - i * .7, opacity: 0 }));
  const J = U(drop.jump), D = U(drop.deployPoint), T = ll(plan[2].x, plan[2].y), A = ll(plan[0].x, plan[0].y), B = ll(plan[1].x, plan[1].y);
  const mix = (a, c, f) => L.latLng(a.lat + (c.lat - a.lat) * f, a.lng + (c.lng - a.lng) * f), where = s => s.leg ? mix(D, T, s.f) : mix(J, D, s.f);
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
      const p = map.latLngToLayerPoint(J), r = map.latLngToLayerPoint(D), turn = Math.atan2(r.y - p.y, r.x - p.x) * 180 / Math.PI + 90, o = s.open, pop = o * (1 + .16 * Math.sin(o * Math.PI));
      glider.style.opacity = Math.min(1, o * 2);
      glider.style.transform = `rotate(${Math.sin(w * 2.2) * 4}deg) scale(${.25 + .75 * pop},${pop})`;
      dive.style.opacity = diving ? 1 : 0; hang.style.opacity = diving ? 0 : 1;
      body.style.transform = `rotate(${diving ? turn + Math.sin(w * 7) * 3 : Math.sin(w * 2.2) * 4}deg)`;
    }
    ghost.forEach((g, i) => {
      const older = t - (i + 1) * .055, on = flying && s.kind !== 'landed' && older > show.jumpAt;
      g.setStyle({ opacity: on ? .5 * (1 - i / 12) : 0, color: diving ? '#cfe6ff' : s.kind === 'cut' ? '#ffd0de' : '#c9fff5' });
      if (on) g.setLatLngs([where(show.state(older + .055)), where(show.state(older))]);
    });
    const [name, color] = words[s.kind];
    if (name !== last) { last = name; $('#hud b').textContent = name; $('#hud').style.setProperty('--c', color); }
    $('#hud span').textContent = s.kind === 'landed' ? '0 m' : Math.round(s.height) + ' m';
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}
function frameFlight() {
  if (drop?.reachable) map.flyToBounds(L.latLngBounds([U(drop.jump), ll(plan[2].x, plan[2].y)]).pad(.45), { ...padding(), animate: !CALM, duration: 1.1, maxZoom: 4.6 });
}
map.on('click', e => {
  if (!planning()) return;
  const p = px(e.latlng);
  if (p.x < 0 || p.y < 0 || p.x > 2048 || p.y > 2048) return;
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
$$('[role=tab]').forEach(b => { b.onclick = () => tab(b.dataset.tab); });
$('#fold').onclick = () => { fold(true); $('#unfold').focus(); };
$('#unfold').onclick = () => { fold(false); $('#fold').focus(); };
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
  clearPlan();
  const br = data.id === 'br', spot = data.places.find(p => p[0] === 'Ripe Retreat') || data.rank[0].p;
  plan = br ? [{ x: 205, y: 553 }, { x: 1843, y: 1393 }] : [{ x: 100, y: 700 }, { x: 1900, y: 1250 }];
  fullRoute(); plan.push({ x: spot[1], y: spot[2] });
  drawPlan(); step(); frameFlight();
};
$$('#ranked button').forEach(b => { b.onclick = () => {
  ranked = b.dataset.ranked === '1';
  $$('#ranked button').forEach(q => q.setAttribute('aria-pressed', q === b));
  if (plan.length > 2) route(true);
}; });
$('#query').oninput = () => {
  const q = $('#query').value.trim().toLowerCase(), list = $('#hits');
  list.hidden = !q;
  if (!q) return;
  const l = data.places.filter(p => p[0].toLowerCase().includes(q)).sort((a, b) => b[3] - a[3]).slice(0, 6);
  list.replaceChildren(...l.map(p => placeButton(p, data.rank.find(r => r.p === p))));
  if (!l.length) { const p = document.createElement('p'); p.textContent = 'No place with that name'; list.append(p); }
};
$('#search').onsubmit = e => { e.preventDefault(); $('#hits button')?.click(); $('#query').blur(); };
addEventListener('keydown', e => {
  if (e.key === '/' && document.activeElement !== $('#query')) { e.preventDefault(); fold(false); $('#query').focus(); }
  if (e.key === 'Escape') { $('#query').value = ''; $('#hits').hidden = true; map.closePopup(); }
});
$('#islands').append(...DROPLINE_MAPS.map(m => {
  const b = document.createElement('button'); b.dataset.id = m.id; b.textContent = m.id === 'doomsday' ? 'Doomsday' : m.name;
  b.onclick = () => { if (m.id !== data.id) load(m.id); };
  return b;
}));
function address() { const c = px(map.getCenter()); return '#' + [data.id, Math.round(c.x), Math.round(c.y), map.getZoom().toFixed(2)].join('/'); }
$('#share').onclick = () => navigator.clipboard?.writeText(location.href.split('#')[0] + address()).then(() => toast('Link copied'), () => toast('Could not copy the link'));
const [id, vx, vy, vz] = location.hash.slice(1).split('/'), linked = [vx, vy, vz].every(v => v && isFinite(v)) ? { x: +vx, y: +vy, z: +vz } : null;
if (innerWidth <= 720) fold(true);
load(DROPLINE_MAPS.some(m => m.id === id) ? id : store.get('island', 'br'), linked);
map.on('moveend', () => { try { history.replaceState(null, '', address()); } catch { /* opened from disk */ } });
