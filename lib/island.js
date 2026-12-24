// What we know about the Battle Royale island: places, chests, ground heights and the way in from every side.
// Shared by the desktop app and the website (website/lib/island.js is a copy). No drawing on the page in here.
// Map points are pixels on the 2048 px map. The flight model works in metres (pixel × metersPerPixel).
(function (root) {
  'use strict';
  const COLORS = { dive: '#FF9500', open: '#34C759', cut: '#FF6FAD', catch: '#AF52DE', reopen: '#FFC15C' }, DARK = '#101114';
  const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  const bytes = s => { const b = typeof atob === 'function' ? atob(s) : Buffer.from(s, 'base64').toString('binary'); return Uint8Array.from(b, c => c.charCodeAt(0)); };
  const compass = a => COMPASS[Math.round(a / 45) % 8];

  function create(data, t, D) {
    const mpp = data.metersPerPixel, far = bytes(t.far), ground = D.terrain(new Int16Array(bytes(t.z).buffer), t.n, t.side);
    const metres = p => ({ x: p.x * mpp, y: p.y * mpp }), pixels = p => ({ x: p.x / mpp, y: p.y / mpp });
    // Distance to the nearest real measurement, and how far off a height there usually is.
    const cell = v => Math.max(0, Math.min(t.m - 1, Math.floor(v / t.side * t.m)));
    const gap = (x, y) => far[cell(y) * t.m + cell(x)];
    const error = (x, y) => { const g = gap(x, y), i = t.errorEdges.findIndex(e => g < e); return t.typicalError[i < 0 ? t.typicalError.length - 1 : i]; };
    const chests = [...(data.loot.chest || []), ...(data.loot.rare || [])];
    const away = (a, p) => Math.hypot(a[0] - p.x, a[1] - p.y) * mpp;

    // Everything the place panel shows.
    function facts(p) {
      const near = r => chests.filter(c => away(c, p) <= r), list = near(150), c = metres(p), z = [];
      let known = 0;
      for (let a = -150; a <= 150; a += 10) for (let b = -150; b <= 150; b += 10) if (Math.hypot(a, b) <= 150) { z.push(ground(c.x + a, c.y + b)); if (gap(c.x + a, c.y + b) <= 30) known++; }
      z.sort((a, b) => a - b);
      const sum = list.reduce((s, q) => s + q[3], 0) / 100, games = list.map(q => q[4]);
      return { chests: list.length, wide: near(250).length, expected: sum, rate: list.length ? Math.round(100 * sum / list.length) : null,
        games: games.length ? [Math.min(...games), Math.max(...games)] : null, height: ground(c.x, c.y), low: z[0], high: z[z.length - 1], error: error(c.x, c.y), known: known / z.length };
    }
    const places = data.places.map(([name, x, y, main]) => ({ name, x, y, main: !!main }));
    const ranked = places.filter(p => p.main).map(p => ({ place: p, ...facts(p) })).sort((a, b) => b.expected - a.expected || b.wide - a.wide);
    const nearest = p => places.reduce((best, q) => Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(best.x - p.x, best.y - p.y) ? q : best);
    const whose = data.source === 'tournament' ? 'tournament' : 'recorded';
    // The sentences under a place, in plain words.
    function words(f) {
      const part = Math.round(f.known * 100);
      return (f.games ? 'Chest chances come from ' + (f.games[0] === f.games[1] ? f.games[0] : f.games[0] + ' to ' + f.games[1]) + ' ' + whose + (f.games[1] === 1 ? ' game. ' : ' games. ')
        : 'None of the ' + whose + ' games looted this place, so real chests are missing here. ') +
        (part >= 60 ? 'Heights here are measured.' : part >= 15 ? 'Heights here are partly measured.' : 'Heights here are estimated from the land around it.');
    }
    const table = f => [
      ['Chest spots', String(f.chests), f.wide + ' within 250 m'],
      ['Chests per game', f.chests ? 'about ' + (f.expected < 10 ? f.expected.toFixed(1) : Math.round(f.expected)) : 'unknown', f.rate == null ? 'No chest opened here yet' : 'Each one is there ' + f.rate + '% of the time'],
      ['Ground height', Math.round(f.height) + ' m', 'give or take ' + Math.max(1, Math.round(f.error)) + ' m'],
      ['Heights nearby', Math.round(f.low) + ' to ' + Math.round(f.high) + ' m', 'within 150 m'],
    ];
    const chance = spot => 'There in about ' + spot[3] + '% of games. ' + (data.source === 'tournament' ? 'Measured in ' + spot[4] + ' tournament games' : 'Checked in ' + spot[4] + (spot[4] === 1 ? ' game' : ' games'));

    // Every way into one spot. rules = the flight rules of the chosen match type.
    const around = (spot, distance, step, rules) => D.around(metres(spot), ground, distance, step, rules);
    function from(spot, angle, distance, all, rules = D.RULES) {
      const to = metres(spot), rad = angle * Math.PI / 180, start = { x: to.x + Math.sin(rad) * distance, y: to.y - Math.cos(rad) * distance, z: rules.busHeight };
      const near = all.list.reduce((b, q) => !q.ev ? b : !b || Math.abs(q.angle - angle) < Math.abs(b.angle - angle) ? q : b, null);
      const r = D.quickest(start, to, ground, rules, undefined, near?.ev.open.s);
      if (!r) return { from: start, to, angle };
      const trace = []; D.fly(start, to, ground, r.forward, r.hold, rules, trace);
      return { ...r, from: start, to, angle, dive: D.angleOf(r), trace };
    }
    // x, y and z in metres in the game's own coordinates, so they match other Fortnite tools.
    const game = e => { const T = data.world, u = (e.x / mpp - T.bx) / 100, v = (e.y / mpp - T.by) / 100, n = T.ar * T.ar + T.ai * T.ai; return [(T.ar * u + T.ai * v) / n, (T.ar * v - T.ai * u) / n, e.z].map(Math.round); };
    const points = f => { const o = game(f.ev.open), c = f.ev.cut && game(f.ev.cut), s = p => 'x ' + p[0] + ', y ' + p[1] + ', z ' + p[2]; return 'Opening point: ' + s(o) + '. ' + (c ? 'Cut point: ' + s(c) + '.' : 'No cut: the glider is needed the whole way.'); };
    return { data, mpp, ground, gap, error, metres, pixels, chests, places, ranked, nearest, facts, table, words, chance, around, from, points };
  }

  // Splits a traced flight into stretches of one state: [{state, a, b}] in metres along the ground.
  function stretches(trace) {
    const runs = [];
    for (const t of trace) { const r = runs[runs.length - 1]; if (r && r.state === t.state) r.b = t.s; else { if (r) r.b = t.s; runs.push({ state: t.state, a: t.s, b: t.s }); } }
    return runs;
  }
  // Side view as SVG: the flight against the ground. Height is stretched near the ground, where the last 160 m happen.
  function sideView(trace) {
    const W = 300, H = 132, total = Math.max(1, trace[trace.length - 1].s), top = Math.max(...trace.map(t => t.z)), low = Math.min(0, ...trace.map(t => t.ground));
    const X = s => (8 + (W - 16) * s / total).toFixed(1), Y = z => (H - 8 - (H - 18) * Math.sqrt(Math.max(0, (z - low) / (top - low)))).toFixed(1);
    const pts = trace.filter((t, i) => i % 3 === 0 || i === trace.length - 1 || trace[i - 1].state !== t.state), runs = [];
    for (const t of pts) { const at = X(t.s) + ' ' + Y(t.z), r = runs[runs.length - 1]; if (r) r.d += 'L' + at; if (!r || r.state !== t.state) runs.push({ state: t.state, d: 'M' + at }); }
    const land = 'M8 ' + H + pts.map(t => 'L' + X(t.s) + ' ' + Y(t.ground)).join('') + 'L' + (W - 8) + ' ' + H + 'z';
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Side view of the flight" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${land}" fill="#4a4a51" stroke="none"/>` +
      runs.map(r => `<path d="${r.d}" stroke="${COLORS[r.state]}" stroke-width="3"${r.state === 'cut' ? ' stroke-dasharray="2 6"' : ''}/>`).join('') +
      pts.filter((t, i) => i && pts[i - 1].state !== t.state).map(t => `<circle cx="${X(t.s)}" cy="${Y(t.z)}" r="4" fill="#fff" stroke="${DARK}" stroke-width="1.5"/>`).join('') + '</svg>';
  }
  // A moment has its own colour: opening again is gold, the way down after it is the landing colour.
  const mark = k => COLORS[k === 'catch' ? 'reopen' : k];
  // What to do and where: [{color, title, text}]
  function moments(r) {
    const list = [], add = (k, title, e, extra) => { if (e) list.push({ color: mark(k), title, text: Math.round(e.z) + ' m high, ' + Math.round(Math.max(0, e.above)) + ' m above the ground' + (extra ? '. ' + extra : '') }); };
    add('open', 'Glider opens by itself', r.ev.open);
    if (r.ev.cut) add('cut', 'Cut the glider', r.ev.cut, 'After ' + (r.ev.cut.t - r.ev.open.t).toFixed(1) + ' s of gliding');
    add('catch', 'Glider opens again', r.ev.catch);
    return list;
  }

  // Loot art, our own drawings. One set for the map pins and the lists.
  const K = DARK, box = 'M4 18q0-11 10-11h20q10 0 10 11v21q0 3-3 3H7q-3 0-3-3z', lid = 'M4 21v-3Q4 7 14 7h20q10 0 10 11v3z', straps = 'M10 8h7v34h-7zM31 8h7v34h-7z';
  const ART = {
    chest: `<path d="${box}" fill="#d9822b"/><path d="${lid}" fill="#ffc33d"/><path d="${straps}" fill="#ffe27a"/><path d="M4 21h40" stroke="${K}" stroke-width="3"/><rect x="18.5" y="16" width="11" height="12" rx="2.5" fill="#fff3b8" stroke="${K}" stroke-width="2.6"/><path d="${box}" fill="none" stroke="${K}" stroke-width="3"/>`,
    rare: `<path d="${box}" fill="#7d3ff0"/><path d="${lid}" fill="#b98bff"/><path d="${straps}" fill="#e2ceff"/><path d="M4 21h40" stroke="${K}" stroke-width="3"/><path d="m24 13 3 6 6 1-4.500 4.500 1 6.500-5.500-3-5.500 3 1-6.500L15 20l6-1z" fill="#fff" stroke="${K}" stroke-width="2"/><path d="${box}" fill="none" stroke="${K}" stroke-width="3"/>`,
    ammo: `<path d="M16 15V8h16v7" fill="none" stroke="${K}" stroke-width="7"/><path d="M16 15V8h16v7" fill="none" stroke="#b9f0a8" stroke-width="2.6"/><rect x="5" y="14" width="38" height="27" rx="3" fill="#3f9a5c" stroke="${K}" stroke-width="3"/><path d="M5 21h38" stroke="${K}" stroke-width="2.6"/><path d="M15 36v-7q0-3 2.500-3t2.500 3v7zM22 36v-7q0-3 2.500-3t2.500 3v7zM29 36v-7q0-3 2.500-3t2.500 3v7z" fill="#ffe08a" stroke="${K}" stroke-width="1.8"/>`,
    floor: `<circle cx="24" cy="24" r="19" fill="#2f8df5" stroke="${K}" stroke-width="3"/><path d="M11 20h24l3 3v4H25l-2 3h-4l-1 7h-6l1.500-10H11z" fill="#fff" stroke="${K}" stroke-width="2.2"/>`,
    produce: `<circle cx="17" cy="16" r="8" fill="#ff6653" stroke="${K}" stroke-width="2.6"/><path d="M25 21q-1-14 14-13-1 13-14 13z" fill="#7ed76a" stroke="${K}" stroke-width="2.6"/><path d="M4 21h40l-3 20H7z" fill="#e6964a" stroke="${K}" stroke-width="3"/><path d="M6 30h36M16 22v18M32 22v18" stroke="#8a4b1c" stroke-width="2.4"/>`,
    supply: `<path d="M8 19q0-15 16-15t16 15q-4-3-8 0-4-3-8 0-4-3-8 0-4-3-8 0z" fill="#ff5c7c" stroke="${K}" stroke-width="2.8"/><path d="m8 19 9 10m23-10-9 10M24 19v10" stroke="#fff" stroke-width="1.8"/><rect x="14" y="28" width="20" height="16" rx="2" fill="#4aa8ff" stroke="${K}" stroke-width="2.8"/><path d="M14 34h20M24 28v16" stroke="#fff" stroke-width="2.4"/>`,
  };
  const KINDS = {
    chest: ['Chests', 'Chest', '#ffc33d'], rare: ['Rare chests', 'Rare chest', '#b98bff'], floor: ['Floor loot', 'Floor loot', '#4a8cff'],
    ammo: ['Ammo boxes', 'Ammo box', '#62d77f'], produce: ['Food boxes', 'Food box', '#ff9a4d'], supply: ['Supply drops', 'Supply drop', '#ff5c7c'],
  };
  const picture = k => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 48 48" stroke-linejoin="round" stroke-linecap="round">${ART[k]}</svg>`);

  const api = { create, stretches, sideView, moments, compass, mark, COLORS, DARK, KINDS, picture };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Island = api;
})(typeof self !== 'undefined' ? self : globalThis);
