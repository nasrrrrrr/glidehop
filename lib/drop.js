// Glidehop flight model for the Battle Royale island. Pure functions: works in the browser and in Node.
// Distances in metres on the map plane, heights in metres above sea level, times in seconds.
//
// Where the numbers come from
//   75 m/s bus at 800 m, doors after 7 s   written by the game into v44.10 replays (FlightSpeed 7500, z 80000)
//   opening 100 m above ground             the game's DefaultParachuteDeployTraceForGroundDistance, and a 100.3 m median in our replays
//   re-opening 15.24 m above ground        Fortiq Drop Physics Study (23,930 drops), and a 15.24 m median in 52 v44.10 drops of our own
//   dive curve, braking and cut phases     Fortiq Drop Physics Study, https://fortiq.app/research/fortnite-drop-physics-glider-cut/
// The study lists 54 m/s for the bus. That was the previous island. This island uses 75.
(function (root) {
  'use strict';
  const RULES = {
    busSpeed: 75, busHeight: 800, doors: 7,
    open: 100, reopen: 15.24, forward: 18, glide: 5, redive: 40,
    exitTime: 1.75, exitDrop: 35.26,      // leaving the bus
    brakeTime: .75, brakeDrop: 15,        // glider opens
    minOpen: 2.1,                         // glider has to stay open this long before a cut
    cutTime: 1.25, cutDrop: 29.64,        // glider closes and the fall speeds up to 40 m/s
    catchTime: .8, catchDrop: 11.97,      // last forced opening: 0.8 s to 5 m/s
    dt: .05,                              // seconds per step; .015 keeps every height step under 1 m
    land: .52,                            // touchdown to walking: the game plays a landing step (median of 52 real drops)
    pickUp: 23,                           // m/s² while the dive builds speed after leaving the bus
    turn: .8,                             // s until full forward speed
    // Fastest fall for each forward speed: straight down is 60 m/s, full forward still falls at 41.8 m/s.
    dive: [[0, 60], [3.8, 59.38], [6.84, 57.99], [9.69, 55.89], [12.58, 52.85], [15.04, 49.38], [16.77, 46.32], [18, 41.76]],
  };
  function fallSpeed(forward, R = RULES) {
    const t = R.dive;
    for (let i = 1; i < t.length; i++) if (forward <= t[i][0]) { const u = (forward - t[i - 1][0]) / (t[i][0] - t[i - 1][0]); return t[i - 1][1] + (t[i][1] - t[i - 1][1]) * u; }
    return t[t.length - 1][1];
  }

  // Heights from a square grid: n × n values in decimetres, side in metres. Smooth between grid points.
  function terrain(values, n, side) {
    const at = (i, j) => values[Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i))] / 10;
    return (x, y) => {
      const u = x / side * n - .5, v = y / side * n - .5, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
      return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
    };
  }

  // Flies one straight line from `from` to `to`. forward = dive speed across the map, hold = seconds on the glider
  // before the cut (Infinity keeps it open). Ground height is checked below the player the whole way.
  function fly(from, to, ground, forward, hold, R = RULES, trace = null) {
    const dx = to.x - from.x, dy = to.y - from.y, D = Math.hypot(dx, dy), ux = D ? dx / D : 0, uy = D ? dy / D : 0, dt = R.dt || .05;
    const end = ground(to.x, to.y), down = fallSpeed(forward, R), ev = {};
    let s = 0, z = from.z, t = 0, v = 0, state = 'dive', since = 0, z0 = z;
    const under = () => ground(from.x + ux * s, from.y + uy * s), mark = k => { ev[k] = { t, s, x: from.x + ux * s, y: from.y + uy * s, z, above: z - under() }; };
    mark('jump');
    while (t < 120) {
      const g = under();
      if (trace) trace.push({ t, s, z, ground: g, state });
      if (z <= g + .01) break;
      t += dt; since += dt;
      if (state === 'dive') {
        if (t <= R.exitTime) { z = from.z - R.exitDrop * (t / R.exitTime) ** 2; v = 2 * R.exitDrop / R.exitTime * t / R.exitTime; }
        else { v = Math.min(down, v + R.pickUp * dt); z -= v * dt; }
        s = Math.min(D, s + forward * Math.min(1, t / R.turn) * dt);
        if (z - under() <= R.open) { state = 'open'; since = 0; z0 = z; mark('open'); }
        continue;
      }
      s = Math.min(D, s + R.forward * dt);
      if (state === 'open') {
        if (since <= R.brakeTime) z = z0 - R.brakeDrop * (1 - (1 - since / R.brakeTime) ** 2); else z -= R.glide * dt;
        // A cut only helps while there is enough height left for the glider to open again.
        if (since >= Math.max(R.minOpen, hold) && z - under() > R.reopen + 4) { state = 'cut'; since = 0; z0 = z; mark('cut'); }
      } else if (state === 'cut') {
        if (since <= R.cutTime) { const u = since / R.cutTime; z = z0 - R.cutDrop * (.17 * u + .83 * u * u); } else z -= R.redive * dt;
        if (z - under() <= R.reopen) { state = 'catch'; since = 0; z0 = z; mark('catch'); }
      } else {
        z = since <= R.catchTime ? z0 - R.catchDrop * (1 - (1 - since / R.catchTime) ** 2) : z - R.glide * dt;
      }
    }
    z = Math.max(z, under()); mark('touch');
    t += R.land || 0; mark('land');
    return { time: t, miss: D - s, distance: D, forward, hold, down, ev, height: end };
  }

  // Quickest way along one line: steep dives land sooner but carry less far, so the glider has to make up the rest.
  function quickest(from, to, ground, R = RULES, speeds = [0, 6, 10, 13, 15, 16.5, 17.5, 18], beside = null) {
    let best = null; const all = [];
    const near = r => r.miss < .6;
    for (const forward of speeds) {
      let r = fly(from, to, ground, forward, R.minOpen, R);
      if (!near(r)) {
        let lo = R.minOpen, hi = 21, far = fly(from, to, ground, forward, Infinity, R);
        if (!near(far)) continue;                       // even a full glide falls short
        r = far;
        for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2, m = fly(from, to, ground, forward, mid, R); if (near(m)) { hi = mid; r = m.time <= r.time ? m : r; } else lo = mid; }
      }
      all.push(r);
      if (!best || r.time < best.time - 1e-9) best = r;
    }
    // Solutions within 0.15 s are equal for a player. Staying close to the neighbouring direction keeps the picture steady.
    if (best && beside != null) for (const r of all) if (r.time <= best.time + .15 && Math.abs(r.ev.open.s - beside) < Math.abs(best.ev.open.s - beside) - 3) best = { ...r, time: r.time };
    return best;
  }
  const angleOf = r => Math.atan2(r.down, Math.max(r.forward, 1e-6)) * 180 / Math.PI;

  // All the way around one landing spot. Bearing 0 = coming from the north (top of the map), 90 = from the east.
  // distance = how far away, across the map, the player leaves the bus.
  function around(to, ground, distance, step = 1, R = RULES) {
    const list = []; let beside = null;
    for (let a = 0; a < 360; a += step) {
      const rad = a * Math.PI / 180, from = { x: to.x + Math.sin(rad) * distance, y: to.y - Math.cos(rad) * distance, z: R.busHeight };
      const r = quickest(from, to, ground, R, undefined, beside);
      if (r) beside = r.ev.open.s;
      list.push(r ? { angle: a, from, dive: angleOf(r), ...r } : { angle: a, from, time: Infinity });
    }
    const ok = list.filter(r => Number.isFinite(r.time)), best = ok.reduce((b, r) => !b || r.time < b.time ? r : b, null), worst = ok.reduce((b, r) => !b || r.time > b.time ? r : b, null);
    return { list, best, worst };
  }

  // Best moment to leave a bus flying from a to b. Counts from the start of the line on the map.
  function plan(a, b, to, ground, R = RULES) {
    const L = Math.hypot(b.x - a.x, b.y - a.y), first = Math.min(L, R.busSpeed * R.doors);
    const at = s => ({ x: a.x + (b.x - a.x) * s / L, y: a.y + (b.y - a.y) * s / L, z: R.busHeight });
    const score = (s, speeds) => { const r = quickest(at(s), to, ground, R, speeds); return r && { ...r, along: s, total: s / R.busSpeed + r.time }; };
    const across = Math.max(0, Math.min(L, ((to.x - a.x) * (b.x - a.x) + (to.y - a.y) * (b.y - a.y)) / L));
    let best = null;
    const look = (lo, hi, step, speeds) => { for (let s = Math.max(first, lo); s <= Math.min(L, hi); s += step) { const r = score(s, speeds); if (r && (!best || r.total < best.total)) best = r; } };
    look(across - 900, across + 200, 25, [0, 10, 15, 18]);
    if (!best) return { reachable: false, nearest: { ...at(Math.max(first, across)) }, away: Math.hypot(to.x - at(across).x, to.y - at(across).y) };
    look(best.along - 25, best.along + 25, 5); look(best.along - 4, best.along + 4, 1);
    const trace = []; fly(at(best.along), to, ground, best.forward, best.hold, R, trace);
    return { reachable: true, ...best, busTime: best.along / R.busSpeed, dive: angleOf(best), jump: at(best.along), busDir: { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, trace };
  }

  // Slow-motion replay. Every phase has its own pace: the bus cruises, the dive rushes, the glider floats.
  const PACE = { dive: .42, open: .78, cut: .6, catch: .95 };
  function playback(p, R = RULES) {
    const lead = Math.min(8, p.along / R.busSpeed), jumpAt = lead * .5, k = [{ at: jumpAt, i: 0 }];
    let at = jumpAt;
    for (let i = 1; i < p.trace.length; i++) { at += (p.trace[i].t - p.trace[i - 1].t) * PACE[p.trace[i - 1].state]; k.push({ at, i }); }
    const landAt = at, total = at + 1.6;
    function state(t) {
      const bus = p.along + (t - jumpAt) / .5 * R.busSpeed;
      if (t < jumpAt) return { kind: 'bus', bus, s: 0, z: R.busHeight, above: R.busHeight, open: 0 };
      let lo = 0, hi = k.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (k[m].at <= t) lo = m; else hi = m; }
      const A = p.trace[lo], B = p.trace[hi], u = Math.max(0, Math.min(1, (t - k[lo].at) / Math.max(1e-6, k[hi].at - k[lo].at)));
      const s = A.s + (B.s - A.s) * u, z = A.z + (B.z - A.z) * u, g = A.ground + (B.ground - A.ground) * u, gliding = A.state === 'open' || A.state === 'catch';
      const changed = p.ev[A.state === 'open' ? 'open' : A.state === 'catch' ? 'catch' : A.state === 'cut' ? 'cut' : 'jump'].t, since = A.t - changed;
      return { kind: t >= landAt ? 'landed' : A.state, bus, s, z, above: Math.max(0, z - g), open: t >= landAt ? 0 : gliding ? Math.min(1, since / .35) : A.state === 'cut' ? Math.max(0, 1 - since / .2) : 0 };
    }
    return { jumpAt, landAt, total, state };
  }
  const api = { RULES, fallSpeed, terrain, fly, quickest, around, plan, playback, angleOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Drop = api;
})(typeof self !== 'undefined' ? self : globalThis);
