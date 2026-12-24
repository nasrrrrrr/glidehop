// Glidehop engine — pure functions (no DOM). Works in the renderer and in Node tests.
// Units: everything passed to the physics/scoring/routing functions is in METERS
// on the map plane. The UI converts map-image pixels <-> meters with the transform.
(function (root) {
  'use strict';

  // ------------------------------------------------------------------ physics
  // Measured from recorded Fortnite matches (v41–v44 replays: player velocities, glider state and
  // the bus's own settings), not guessed. See README "Where the flight numbers come from".
  //   skydive   down and forward speed sit on an ellipse (60 down × 26.5 forward), forward capped at 18
  //   glider    5 m/s down, 18 m/s forward; forced open at a fixed height above whatever is below you
  //   glider cut  the glider must stay open ~2 s, then cutting it drops you at up to 40 m/s;
  //               the glider is forced open again lower down, and can be cut again just above the ground
  const DEFAULT_PHYS = {
    busSpeed: 54,       // m/s battle-bus ground speed
    busAltitude: 600,   // m, world height you jump from
    doorsDelay: 7,      // s after the bus starts before you can jump
    diveV: 60,          // m/s down, diving straight down
    pitchH: 26.5,       // m/s, forward half-axis of the dive ellipse
    maxH: 18,           // m/s, forward speed cap (skydive, glider and falling)
    slowV: 24,          // m/s down at the flattest skydive
    accel: 27.5,        // m/s² while speeding up after the jump
    turnLag: 0.4,       // s lost getting up to forward speed
    deployAGL: 100,     // m above ground where the glider is forced open
    glideV: 5,          // m/s down with the glider open
    brake: 0.37,        // extra m lost per m/s of fall speed while the glider brakes you
    minOpen: 2,         // s the glider has to stay open before it can be cut
    cutAccel: 25.5,     // m/s² after cutting the glider
    cutMax: 40,         // m/s top fall speed after a cut
    reopenAGL: 35,      // m above ground where the glider is forced open again after a cut
    safeCut: 10,        // m, tentative ceiling for the final cut, not a damage guarantee
    maxForward: 0.95,   // safety margin: plan with at most 95% of the forward speed
  };
  // Reload, v44.10, our own matches (test/data/drops-44.10-more.json): jump at 398.5 m (203 drops) or 410 m (110 drops, Omega Entrust),
  // first forced opening about 33 to 36 m above the landing spot (188), opening again at 15.24 m or lower (51). The 24 m of v43 is gone.
  const RELOAD = { busSpeed: 55, busAltitude: 410, deployAGL: 36, reopenAGL: 15.24 };
  // Other people's flight models, kept whole: speeds from two models are never mixed. Both use fixed speeds and no glider cut.
  // tools/site/compare-models.cjs tests all three on real drops. `accel` this high means "at full speed at once".
  const FIXED = { fixed: true, doorsDelay: DEFAULT_PHYS.doorsDelay, accel: 1e6, turnLag: 0, brake: 0, minOpen: 0, maxForward: 1, safeCut: 10 };
  // Where every flight number comes from. spread is what we saw, null when it was not written down.
  const OWN = 'our v44.10 matches', V43 = 'our v43 matches', SOURCES = {
    busSpeed: { unit: 'm/s', from: 'FlightSpeed in the replay file, ' + OWN, drops: 52, spread: 0 }, busAltitude: { unit: 'm', from: OWN, drops: 365, spread: 1.5 }, doorsDelay: { unit: 's', from: OWN, drops: 52, spread: null },
    diveV: { unit: 'm/s', from: 'Fortiq Drop Physics Study', drops: 23930, spread: null }, pitchH: { unit: 'm/s', from: 'fitted, ' + V43, drops: null, spread: null }, maxH: { unit: 'm/s', from: 'Fortiq Drop Physics Study', drops: 23930, spread: null }, slowV: { unit: 'm/s', from: 'fitted, ' + V43, drops: null, spread: null },
    accel: { unit: 'm/s²', from: 'fitted, ' + V43, drops: null, spread: null }, turnLag: { unit: 's', from: 'fitted, ' + V43, drops: null, spread: null }, deployAGL: { unit: 'm', from: OWN, drops: 188, spread: 7 }, glideV: { unit: 'm/s', from: OWN, drops: 313, spread: .1 }, brake: { unit: 's', from: 'fitted, ' + V43, drops: null, spread: null },
    minOpen: { unit: 's', from: 'Fortiq Drop Physics Study', drops: 23930, spread: null }, cutAccel: { unit: 'm/s²', from: 'cut to reopen, ' + V43, drops: 73, spread: .053 }, cutMax: { unit: 'm/s', from: 'Fortiq Drop Physics Study', drops: 23930, spread: null }, reopenAGL: { unit: 'm', from: OWN, drops: 103, spread: null },
    safeCut: { unit: 'm', from: 'careful guess, not a promise about fall damage', drops: null, spread: null }, maxForward: { unit: 'share', from: 'safety margin, our choice', drops: null, spread: null },
  };
  // Checked against real drops: npm run test:precision, docs/rebuild/ACCURACY.md.
  const CHECKED = { br: { medianSeconds: .88, drops: 41 } };
  const MODELS = {
    measured: { name: 'Glidehop', about: 'Measured in real matches', version: 'glidehop-44.10' },
    dropcalc: { name: 'Classic', about: 'Slow fall, low glider', version: 'dropcalc-1',
      phys: { ...FIXED, busSpeed: 73.3, busAltitude: 832, diveV: 32, fallH: 14.5, glideH: 17, glideV: 7, deployAGL: 30, maxH: 17 } },
    dropmap: { name: 'Fast glide', about: 'Fast bus, fast glider', version: 'dropmap-1',
      phys: { ...FIXED, busSpeed: 100, busAltitude: 810, diveV: 60, fallH: 30, glideH: 32, glideV: 12, deployAGL: 100, maxH: 32 } },
  };
  // Per-map overrides. `measured` is false where no recorded match was available.
  function profileFor(mapId, ranked, model) {
    if (MODELS[model]?.phys) return { phys: { ...MODELS[model].phys }, measured: false, model };
    const id = mapId || 'br';
    // v44.10 replays: FlightSpeed 7500 (75 m/s) at 800 m in ranked games, last forced opening at a median of 15.24 m (52 drops).
    // Normal games have not been recorded on this island yet, so their 600 m is still the v43 value.
    if (id === 'br') return { phys: { ...DEFAULT_PHYS, busSpeed: 75, reopenAGL: 15.24, busAltitude: ranked ? 800 : 600 }, measured: true, season: ranked ? 44 : 43 };
    if (id === 'reload-omegaentrust') return { phys: { ...DEFAULT_PHYS, ...RELOAD }, measured: true };
    if (id === 'reload-timberstake' || id === 'reload' || id === 'reload-oasis') return { phys: { ...DEFAULT_PHYS, ...RELOAD, busAltitude: 398.5 }, measured: true };
    if (/^(reload|forbiddenfruit)/.test(id)) return { phys: { ...DEFAULT_PHYS, ...RELOAD, busAltitude: 398.5 }, measured: false };
    return { phys: { ...DEFAULT_PHYS }, measured: false };
  }

  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerpPt = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

  // Distance h covered while accelerating from v0 to at most vmax: time taken and final speed.
  function fall(h, v0, acc, vmax) {
    if (h <= 0) return { t: 0, v: v0 };
    const dAcc = (vmax * vmax - v0 * v0) / (2 * acc);
    if (h <= dAcc) { const v = Math.sqrt(v0 * v0 + 2 * acc * h); return { t: (v - v0) / acc, v }; }
    return { t: (vmax - v0) / acc + (h - dAcc) / vmax, v: vmax };
  }
  const downAt = (h, P) => P.diveV * Math.sqrt(Math.max(0, 1 - (h / P.pitchH) ** 2));

  // From the moment the glider opens (z metres up, falling at v) to the ground.
  // hold = seconds to keep the glider open before the first cut (Infinity = only the last-moment cut).
  function landing(z, v, P, cut, hold) {
    const ph = [];
    let t = 0;
    const add = (kind, z0, z1, dt) => { ph.push({ kind, z0, z1, t: dt }); t += dt; return z1; };
    // The glider brakes hard first, so part of the height is gone by the time it glides.
    const open = (z0, v0) => Math.max(0, z0 - Math.max(0, v0 - P.glideV) * P.brake);
    const glideTo = (z0, v0, secs, floor) => {
      const zb = open(z0, v0), dt = Math.min(zb / P.glideV, Math.max(P.minOpen, Math.min(secs, (zb - floor) / P.glideV)));
      return add('glide', z0, Math.max(0, zb - dt * P.glideV), dt);
    };
    const last = (z0) => { if (z0 > 0.01) add('cut', z0, 0, fall(z0, P.glideV, P.cutAccel, P.cutMax).t); };
    if (!cut) { add('glide', z, 0, open(z, v) / P.glideV); return { t, phases: ph }; }
    let zc = glideTo(z, v, hold, P.safeCut);
    if (zc > P.safeCut + 0.01 && zc <= P.reopenAGL + 1) {
      // Too high to fall safely, too low to gain from a cut: stay on the glider until it is safe.
      const g = ph[ph.length - 1], extra = (zc - P.safeCut) / P.glideV;
      g.z1 = zc = P.safeCut; g.t += extra; t += extra;
    } else if (zc > P.reopenAGL + 1) {
      const f = fall(zc - P.reopenAGL, P.glideV, P.cutAccel, P.cutMax);
      add('cut', zc, P.reopenAGL, f.t);
      zc = glideTo(P.reopenAGL, f.v, Infinity, P.safeCut);
    }
    last(zc);
    return { t, phases: ph };
  }

  // Distinguish an intermediate cut from the last cut by its outcome, not
  // the number of cuts. Some low reopens glide all the way to touchdown.
  function cutCues(air) {
    let t = air.freefall;
    const cues = [];
    for (const [i, phase] of air.phases.entries()) {
      if (phase.kind === 'cut') {
        const glide = air.phases[i-1];
        cues.push({ afterJump:t, hold:glide.t, height:phase.z0,
          reopen:phase.z1 > 0 ? phase.z1 : null, fall:phase.t });
      }
      t += phase.t;
    }
    return cues;
  }
  // The glide model uses constant horizontal speed between deployment and touchdown.
  function flightSegments(air) {
    if (!(air.glide>0)) return [];
    let elapsed=0;
    return air.phases.map(({kind,t})=>{
      const start=elapsed/air.glide;
      elapsed+=t;
      return {kind,start,end:Math.min(1,elapsed/air.glide)};
    });
  }
  // Seconds are measured from the preceding action, never from the bus start.
  function flightCues(air) {
    const legs=flightSegments(air);
    return legs.map(({start},i)=>{
      const p=air.phases[i],prev=air.phases[i-1];
      const kind=!i?'deploy':p.kind==='glide'?'reopen':p.z1>0?'cut':'final';
      return {kind,fraction:start,seconds:prev?.t??air.freefall,
        afterJump:air.freefall+start*air.glide,height:p.z0};
    });
  }
  // Slow-motion replay of a planned drop. Every phase keeps its own pace, so the bus cruises,
  // the dive rushes, the glider floats and a cut falls fast. Rates are screen seconds per real second.
  const PACE = { bus: .36, dive: .36, glide: .62, cut: .42 };
  function playback(drop, P) {
    const { air } = drop, lead = Math.min(11, drop.jumpS / P.busSpeed), legs = [];
    let at = lead * PACE.bus, real = 0;
    const jumpAt = at;
    const add = (kind, secs, z0, z1) => { legs.push({ kind, at, dur: Math.max(.001, secs * PACE[kind]), secs, real, z0, z1 }); at += secs * PACE[kind]; real += secs; };
    add('dive', air.freefall, air.H, air.phases[0]?.z0 ?? 0);
    const diveEnd = real;
    for (const p of air.phases) add(p.kind, p.t, p.z0, p.z1);
    const landAt = at, total = landAt + 1.6, glide = Math.max(1e-6, real - diveEnd);
    function state(t) {
      t = clamp(t, 0, total);
      // Metres the bus has flown. It starts up to 11 s before the jump and keeps going after it.
      const bus = drop.jumpS - (jumpAt - t) / PACE.bus * P.busSpeed;
      if (t < jumpAt) return { kind: 'bus', bus, leg: 0, f: 0, height: air.H, open: 0 };
      const l = legs.find(q => t < q.at + q.dur) || legs[legs.length - 1], u = clamp((t - l.at) / l.dur, 0, 1), s = u * l.secs;
      let height = l.z0 + (l.z1 - l.z0) * u, open = 0, f;
      if (l.kind === 'dive') {
        const ramp = Math.min(s, (air.down - 1) / P.accel);
        height = Math.max(l.z1, air.H - ramp * (1 + P.accel * ramp / 2) - air.down * (s - ramp));
        // Forward speed builds up over the first moments instead of starting at once.
        const lag = Math.min(P.turnLag * 2, l.secs / 2), run = Math.max(1e-6, l.secs - lag / 2);
        f = (s < lag ? s * s / (2 * lag) : s - lag / 2) / run;
        return { kind: 'dive', bus, leg: 0, f: clamp(f, 0, 1), height, open };
      }
      if (l.kind === 'glide') { height = l.z0 + (l.z1 - l.z0) * (1 - (1 - u) ** 1.6); open = clamp(s / .5, 0, 1); }
      else { height = l.z0 + (l.z1 - l.z0) * u * u; open = 1 - clamp(s / .25, 0, 1); }
      return { kind: t >= landAt ? 'landed' : l.kind, bus, leg: 1, f: clamp((l.real + s - diveEnd) / glide, 0, 1), height: Math.max(0, height), open: t >= landAt ? 0 : open };
    }
    return { jumpAt, landAt, total, state };
  }
  function densestPoint(points,radius) {
    let best=null, max=-1;
    for (const p of points) {
      let n=0;
      for (const q of points) if (dist(p,q)<=radius) n++;
      if (n>max) {best=p;max=n;}
    }
    return best;
  }
  function cutFallSeconds(height, p) {
    return fall(height, p.glideV, p.cutAccel, p.cutMax).t;
  }
  // Skydive from H metres above the landing ground down to the opening height zo.
  function flight(H, zo, h, down, P, cut, hold) {
    const dv = fall(Math.max(0, H - zo), 1, P.accel, down);
    const ld = landing(Math.min(zo, H), dv.v, P, cut, hold);
    const hmax = P.maxH * P.maxForward;
    return { free: dv.t, down, h, ld, total: dv.t + ld.t, zo, freeDist: h * Math.max(0, dv.t - P.turnLag), reach: h * Math.max(0, dv.t - P.turnLag) + hmax * ld.t };
  }
  // 26 bisections resolve a 2 km reach interval to well below one millimetre.
  const solve = (f, d, lo, hi) => { for (let i = 0; i < 26; i++) { const m = (lo + hi) / 2; if (f(m).reach < d) lo = m; else hi = m; } return f(hi); };

  // Two fixed speeds: fall as long as possible, and glide longer only when the distance needs it.
  function airborneFixed(d, H, P) {
    const least = Math.min(P.deployAGL, H) / P.glideV, fallAll = Math.max(0, H - P.deployAGL) / P.diveV;
    let glide = least, freefall = fallAll;
    if (d > P.fallH * fallAll + P.glideH * least) {
      glide = (d * P.diveV - P.fallH * H) / (P.glideH * P.diveV - P.fallH * P.glideV);
      freefall = (H - P.glideV * glide) / P.diveV;
      if (freefall < -1e-9) return null;
      freefall = Math.max(0, freefall);
    }
    // With distance to spare the player falls at a steeper angle, so both parts shrink by the same share.
    const reach = P.fallH * freefall + P.glideH * glide, share = reach ? Math.min(1, d / reach) : 0, deployAlt = P.glideV * glide;
    return { freefall, glide, total: freefall + glide, forward: share, down: P.diveV, plan: glide > least + 1e-9 ? 'early' : 'dive',
      freefallDist: P.fallH * freefall * share, glideDist: P.glideH * glide * share, H, deployAlt, phases: [{ kind: 'glide', z0: deployAlt, z1: 0, t: glide }] };
  }

  // Fastest way to cover horizontal distance d starting H metres above the landing ground.
  // Slower options are only used when the distance needs them: dive → flatter skydive → longer
  // glide before the cut → opening the glider early. strategy: 'cancel' (glider cut) or 'standard'.
  function airborne(d, H, P, strategy) {
    if (P.fixed) return airborneFixed(d, H, P);
    const cut = strategy === 'cancel', hmax = P.maxH * P.maxForward;
    const zo = Math.min(P.deployAGL, Math.max(0, H));
    const dive = (p) => flight(H, zo, hmax * p, downAt(hmax * p, P), P, cut, P.minOpen);
    let r, plan;
    const full = dive(1), vFull = full.down;
    const flat = (q) => flight(H, zo, hmax, vFull + (P.slowV - vFull) * q, P, cut, P.minOpen);
    const longHold = H / P.glideV;
    const late = (q) => flight(H, zo, hmax, P.slowV, P, cut, P.minOpen + q * zo / P.glideV);
    const early = (q) => flight(H, zo + (H - 1 - zo) * q, hmax, P.slowV, P, cut, longHold);
    if (dive(0).reach >= d) { r = dive(0); plan = 'dive'; }
    else if (full.reach >= d) { r = solve(dive, d, 0, 1); plan = 'dive'; }
    else if (flat(1).reach >= d) { r = solve(flat, d, 0, 1); plan = 'flat'; }
    else if (cut && late(1).reach >= d) { r = solve(late, d, 0, 1); plan = 'late'; }
    else if (H - 1 > zo && early(1).reach >= d) { r = solve(early, d, 0, 1); plan = 'early'; }
    else return null;
    const freefallDist = Math.min(d, r.freeDist);
    return {
      freefall: r.free, glide: r.ld.t, total: r.total, forward: r.h / P.maxH, down: r.down, plan,
      freefallDist, glideDist: d - freefallDist, H, deployAlt: r.zo, phases: r.ld.phases,
    };
  }

  // Furthest landing from straight below the bus: `fast` without giving up any speed, `max` at all.
  function reachOf(H, P, strategy) {
    if (P.fixed) return { fast: P.fallH * Math.max(0, H - P.deployAGL) / P.diveV + P.glideH * Math.min(P.deployAGL, H) / P.glideV, max: P.glideH * H / P.glideV };
    const cut = strategy === 'cancel', hmax = P.maxH * P.maxForward, zo = Math.min(P.deployAGL, Math.max(0, H));
    return {
      fast: flight(H, zo, hmax, downAt(hmax, P), P, cut, P.minOpen).reach,
      max: H - 1 > zo ? flight(H, H - 1, hmax, P.slowV, P, cut, H / P.glideV).reach : flight(H, zo, hmax, P.slowV, P, cut, H / P.glideV).reach,
    };
  }
  const maxRange = (H, P, strategy) => reachOf(H, P, strategy).max;

  function projectOnSegment(p, a, b) {
    const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    if (!L2) return { t: 0, point: a, d: dist(p, a) };
    const t = clamp(((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L2, 0, 1);
    const point = lerpPt(a, b, t);
    return { t, point, d: dist(p, point) };
  }

  // Best jump for a target. bus = {a,b} (meters, a = start), target = {x,y}, groundAlt meters.
  // groundFn(x, y) (optional, metres) lets a hill on the approach force the glider open early.
  function computeDrop(bus, target, groundAlt, P0, strategy, groundFn) {
    const first = bestJump(bus, target, groundAlt, P0, strategy);
    if (!groundFn || !first.reachable || first.air.plan === 'early') return first;
    let plan=first,rise=0;
    // Sample the dive every 5 m. A ridge only matters once the diver
    // actually crosses its opening threshold. Recheck after moving the jump.
    for(let pass=0;pass<3;pass++){
      const {air,jump,deployPoint}=plan;
      const count=Math.max(1,Math.ceil(air.freefallDist/5));
      const cap=air.down,acc=P0.accel;
      let required=rise;
      for(let i=0;i<=count;i++){
        const f=i/count,q=lerpPt(jump,deployPoint,f);
        const t=Math.min(air.freefall,P0.turnLag+f*Math.max(0,air.freefall-P0.turnLag));
        const ramp=Math.min(t,(cap-1)/acc);
        const height=air.H-ramp*(1+acc*ramp/2)-cap*(t-ramp);
        const above=groundFn(q.x,q.y)-groundAlt;
        if(Number.isFinite(above)&&height<=P0.deployAGL+above+1e-6)
          required=Math.max(required,above);
      }
      if(required-rise<2)break;
      const next=bestJump(bus,target,groundAlt,{...P0,deployAGL:P0.deployAGL+required},strategy);
      if(!next.reachable)break;
      rise=required;plan={...next,hill:rise};
    }
    return plan;
  }
  // A spot out of reach: the closest place towards it where a drop does land. null when no jump is possible at all.
  function nearestLanding(bus, target, P, strategy, ground) {
    const miss = bestJump(bus, target, ground(target.x, target.y), P, strategy); if (miss.reachable) return { ...target }; if (miss.tooShort || !(miss.H > 0)) return null;
    const from = miss.closest.point, far = dist(from, target); let r = Math.min(far, miss.range * .998);
    for (let i = 0; i < 40 && r > 0; i++, r -= Math.max(2, miss.range * .02)) { const p = lerpPt(from, target, r / far); if (computeDrop(bus, p, ground(p.x, p.y), P, strategy, ground).reachable) return p; }
    return null;
  }
  // Intersect the actual jumpable segment with the target's reach circle.
  // A near-tangent route may be reachable for less than a single search step.
  function jumpWindow(bus, target, P, range) {
    const L = dist(bus.a, bus.b);
    const opens = Math.max(0, P.doorsDelay * P.busSpeed);
    if (!L || opens > L || !(range >= 0)) return null;
    const ux = (bus.b.x - bus.a.x) / L, uy = (bus.b.y - bus.a.y) / L;
    const dx = target.x - bus.a.x, dy = target.y - bus.a.y;
    const along = dx * ux + dy * uy, across = Math.abs(dx * uy - dy * ux);
    if (across > range + 1e-8) return null;
    const half = Math.sqrt(Math.max(0, (range - across) * (range + across)));
    const start = Math.max(opens, along - half), end = Math.min(L, along + half);
    if (end < start) return null;
    return { start, end, nearest: clamp(along, start, end) };
  }
  function bestJump(bus, target, groundAlt, P, strategy) {
    const L = dist(bus.a, bus.b);
    const H = P.busAltitude - groundAlt;
    const range = H > 0 ? maxRange(H, P, strategy) : 0;
    const window = jumpWindow(bus, target, P, range);
    const startS = P.doorsDelay * P.busSpeed;
    const closest = projectOnSegment(target, lerpPt(bus.a, bus.b, L ? clamp(startS / L, 0, 1) : 0), bus.b);
    const miss = { reachable: false, closest, H, range, tooShort: !L || startS > L };
    if (!window || H <= 0) return miss;
    const { start, end, nearest } = window;
    // After the closest pass both time on the bus and distance to fly increase.
    const N = Math.max(1, Math.ceil((nearest - start) / 4));
    const step = (nearest - start) / N;
    let best = null;
    const evalAt = (s, prune = false) => {
      const pos = lerpPt(bus.a, bus.b, s / L);
      const busT = s / P.busSpeed;
      // Clamp only roundoff at the analytically calculated circle boundary.
      const distance = Math.min(range, dist(pos, target));
      // Even at maximum forward speed for the entire flight the jump can't
      // beat our current plan. Skip the expensive pitch search in that case.
      if (prune && best && busT + distance / (P.maxForward * P.maxH) >= best.total) return null;
      const air = airborne(distance, H, P, strategy);
      if (!air) return null;
      return { s, pos, busT, air, total: busT + air.total };
    };
    best = evalAt(nearest);
    for (let i = 0; i < N; i++) {
      const r = evalAt(start + step * i, true);
      if (!r) continue;
      if (!best || r.total < best.total) best = r;
    }
    if (!best) return miss;
    // refine
    let lo = Math.max(start, best.s - step), hi = Math.min(nearest, best.s + step);
    for (let i = 0; i < 40 && hi - lo > 0.0001; i++) {
      const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
      const a = evalAt(m1), b = evalAt(m2);
      const ta = a ? a.total : Infinity, tb = b ? b.total : Infinity;
      if (ta < tb) hi = m2; else lo = m1;
    }
    const refined = evalAt((lo + hi) / 2);
    if (refined && refined.total < best.total) best = refined;

    const d = dist(best.pos, target);
    const fracFree = d > 0 ? best.air.freefallDist / d : 0;
    const deployPoint = lerpPt(best.pos, target, clamp(fracFree, 0, 1));
    const pr = projectOnSegment(target, bus.a, bus.b);
    return {
      reachable: true, H, target: { x: target.x, y: target.y }, jump: best.pos, jumpS: best.s, busTime: best.busT,
      air: best.air, total: best.total, airborne: best.air.total, distance: d,
      deployPoint, closest: pr, firstJumpS: start, lastJumpS: end, busLength: L, range,
    };
  }

  // Altitude profile [{t, alt, kind}] for charts (t = seconds since jump, alt = m above landing ground).
  function altitudeProfile(drop, P) {
    if (!drop || !drop.reachable) return [];
    const { freefall, H, deployAlt, phases, down } = drop.air;
    const p = P || DEFAULT_PHYS, pts = [];
    const dropAfter = (t, v0, acc, vmax) => { const ta = (vmax - v0) / acc; return t <= ta ? v0 * t + acc * t * t / 2 : v0 * ta + acc * ta * ta / 2 + vmax * (t - ta); };
    for (let i = 0; i <= 24; i++) { const t = (freefall * i) / 24; pts.push({ t, alt: Math.max(deployAlt, H - dropAfter(t, 1, p.accel, down)), kind: 'free' }); }
    let t0 = freefall;
    for (const ph of phases) {
      const braked = ph.z1 + ph.t * p.glideV; // height once the glider has slowed you down
      for (let i = 1; i <= 12; i++) {
        const t = (ph.t * i) / 12;
        let alt = ph.kind === 'cut' ? ph.z0 - dropAfter(t, p.glideV, p.cutAccel, p.cutMax) : braked - p.glideV * t + Math.max(0, ph.z0 - braked) * Math.max(0, 1 - t / 0.6) ** 2;
        if (i === 12) alt = ph.z1;
        pts.push({ t: t0 + t, alt: Math.max(ph.z1, alt), kind: ph.kind });
      }
      t0 += ph.t;
    }
    return pts;
  }

  // ------------------------------------------------------------------ terrain
  // def = one entry of terrain.js. Returns (x, y in world metres) → { z, known }.
  function makeTerrain(def) {
    if (!def) return null;
    const bin = typeof atob === 'function' ? atob(def.data) : Buffer.from(def.data, 'base64').toString('binary');
    const n = bin.length / 6, X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n);
    const i16 = (o) => { const v = bin.charCodeAt(o) | (bin.charCodeAt(o + 1) << 8); return v > 32767 ? v - 65536 : v; };
    for (let i = 0; i < n; i++) { X[i] = (i16(i * 6) + 0.5) * def.cell; Y[i] = (i16(i * 6 + 2) + 0.5) * def.cell; Z[i] = i16(i * 6 + 4) / 10; }
    const K = 6, MAX = 250;
    return (x, y) => {
      const bd = new Array(K).fill(Infinity), bz = new Array(K).fill(0);
      for (let i = 0; i < n; i++) {
        const d2 = (X[i] - x) ** 2 + (Y[i] - y) ** 2;
        if (d2 >= bd[K - 1]) continue;
        let k = K - 1;
        while (k > 0 && bd[k - 1] > d2) { bd[k] = bd[k - 1]; bz[k] = bz[k - 1]; k--; }
        bd[k] = d2; bz[k] = Z[i];
      }
      const near = Math.sqrt(bd[0]);
      if (!(near < MAX)) return { z: def.typical, known: false };
      let w = 0, s = 0;
      for (let k = 0; k < K; k++) if (bd[k] < Infinity) { const q = 1 / Math.max(bd[k], 50); w += q; s += q * bz[k]; }
      return { z: s / w, known: near < 60 };
    };
  }

  // ------------------------------------------------------------------ spot scoring
  // pois: [{id, name, x, y (meters), named, loot(1-5), obs:{c,q}, visits}]
  // pref: 'avoid' | 'balanced' | 'fight'; team: 1..4
  function estimateContest(poi, bus) {
    const pr = projectOnSegment(poi, bus.a, bus.b);
    const base = poi.named ? 0.62 : 0.28;
    const nearBus = 0.3 + 0.7 * Math.exp(-pr.d / 650);
    const early = 1.12 - 0.35 * pr.t;               // early on the route = more players still on the bus
    let c = clamp(base * nearBus * early + (poi.loot - 3) * 0.06, 0, 1);
    const n = (poi.obs && (poi.obs.c + poi.obs.q)) || 0;
    if (n > 0) {
      const rate = (poi.obs.c + 1) / (n + 2);       // Laplace-smoothed observed contest rate
      const w = n / (n + 3);
      c = c * (1 - w) + rate * w;
    }
    return { contest: clamp(c, 0, 1), perp: pr.d, along: pr.t };
  }

  function rankSpots(pois, bus, P, strategy, pref, team, groundFn) {
    const teamMul = 1 + (team - 1) * 0.08;
    const out = [];
    for (const poi of pois) {
      const drop = computeDrop(bus, poi, poi.ground || 0, P, strategy, groundFn);
      if (!drop.reachable) continue;
      const est = estimateContest(poi, bus);
      const loot = clamp(poi.loot, 1, 5) / 5;
      const c = est.contest;
      let score;
      if (pref === 'avoid') score = 1.25 * loot - 1.7 * c * teamMul - 0.012 * drop.total;
      else if (pref === 'fight') score = 0.85 * loot + 1.1 * c - 0.02 * drop.total;
      else score = 1.25 * loot - 0.65 * c * teamMul - 0.014 * drop.total;
      score += 0.08 * Math.min(poi.visits || 0, 5) / 5;
      const reasons = [];
      if (loot >= 0.8) reasons.push('High loot');
      else if (loot <= 0.4) reasons.push('Light loot');
      if (c < 0.3) reasons.push('Usually quiet');
      else if (c > 0.6) reasons.push('Likely contested');
      if (est.perp > 900) reasons.push('Far off the bus path');
      else if (est.perp < 250) reasons.push('Right under the bus');
      if (drop.air.plan === 'dive') reasons.push('Fast landing');
      else if (drop.air.plan === 'early') reasons.push('Long glide');
      if ((poi.obs && poi.obs.c + poi.obs.q) > 0) reasons.push(`Your data: ${poi.obs.c}× contested / ${poi.obs.q}× quiet`);
      out.push({ poi, drop, contest: c, loot: poi.loot, score, reasons, perp: est.perp });
    }
    out.sort((a, b) => b.score - a.score);
    return out;
  }

  // ------------------------------------------------------------------ map transform
  // Similarity transform map-pixel = a*w + b using complex numbers, w = (worldX, worldY)
  // in Unreal units (cm). Defaults fitted against fortnite-api.com's 2048px map.
  const DEFAULT_TRANSFORM_2048 = { ar: 0.006606, ai: 0, bx: 977.4, by: 1017.3 };

  function scaleTransform(T, factor) {
    return { ar: T.ar * factor, ai: T.ai * factor, bx: T.bx * factor, by: T.by * factor };
  }
  function worldToPx(T, X, Y) {
    return { x: T.ar * X - T.ai * Y + T.bx, y: T.ai * X + T.ar * Y + T.by };
  }
  function pxToWorld(T, px, py) {
    const dx = px - T.bx, dy = py - T.by;
    const m = T.ar * T.ar + T.ai * T.ai;
    return { X: (T.ar * dx + T.ai * dy) / m, Y: (T.ar * dy - T.ai * dx) / m };
  }
  // Exact transform from a published projection (Osirion): the image is a square of sizeCm
  // centred on (centerX, centerY); rotation 90 means world X → right, world Y → down.
  function transformFromProjection(proj, size) {
    const s = size / proj.sizeCm;
    const th = (((proj.rotation ?? 90) - 90) * Math.PI) / 180;
    const ar = s * Math.cos(th), ai = s * Math.sin(th);
    return { ar, ai, bx: size / 2 - (ar * proj.centerX - ai * proj.centerY), by: size / 2 - (ai * proj.centerX + ar * proj.centerY) };
  }
  // meters per map pixel (1 Unreal unit = 1 cm)
  function metersPerPx(T) { return 1 / (Math.hypot(T.ar, T.ai) * 100); }

  // Solve from two (world, pixel) pairs.
  function solveTransform(w1, p1, w2, p2) {
    const dwx = w1.X - w2.X, dwy = w1.Y - w2.Y;
    const dpx = p1.x - p2.x, dpy = p1.y - p2.y;
    const m = dwx * dwx + dwy * dwy;
    if (m === 0) return null;
    const ar = (dpx * dwx + dpy * dwy) / m;
    const ai = (dpy * dwx - dpx * dwy) / m;
    return { ar, ai, bx: p1.x - (ar * w1.X - ai * w1.Y), by: p1.y - (ai * w1.X + ar * w1.Y) };
  }

  // ------------------------------------------------------------------ screenshot line detection
  // Finds the straight line through `anchor` (the pixel the user clicked) made of pixels
  // whose colour is close to `color` ([r,g,b]). Sweeps all angles through the anchor and
  // scores each by how far the line continues on both sides without a big gap, so other
  // same-coloured UI elements (bars, text, snow) do not win.
  function detectLine(data, width, height, color, tol, anchor) {
    const tol2 = tol * tol;
    const step = width > 1600 ? 2 : 1;
    const xs = [], ys = [];
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const i = (y * width + x) * 4;
        const dr = data[i] - color[0], dg = data[i + 1] - color[1], db = data[i + 2] - color[2];
        if (dr * dr + dg * dg + db * db <= tol2) { xs.push(x); ys.push(y); }
      }
    }
    const n = xs.length;
    if (n < 20 || !anchor) return null;
    const diag = Math.hypot(width, height);
    const bin = 4;
    const nb = Math.ceil((2 * diag) / bin) + 2;
    const maxGapBins = Math.ceil((Math.min(width, height) * 0.045) / bin);
    const hist = new Uint16Array(nb);
    let best = null;
    const evalLine = (ax, ay, ang) => {
      const dx = Math.cos(ang), dy = Math.sin(ang);
      hist.fill(0);
      for (let k = 0; k < n; k++) {
        const rx = xs[k] - ax, ry = ys[k] - ay;
        if (Math.abs(rx * -dy + ry * dx) > 2.5) continue;
        hist[Math.floor((rx * dx + ry * dy + diag) / bin)]++;
      }
      const c = Math.floor(diag / bin);
      // walk outwards from the anchor while gaps stay short
      let lo = c, hi = c, gap = 0, filled = 0;
      for (let b = c; b < nb; b++) { if (hist[b]) { hi = b; gap = 0; filled++; } else if (++gap > maxGapBins) break; }
      gap = 0;
      for (let b = c - 1; b >= 0; b--) { if (hist[b]) { lo = b; gap = 0; filled++; } else if (++gap > maxGapBins) break; }
      return { len: (hi - lo) * bin, filled, t1: lo * bin - diag, t2: hi * bin - diag, dx, dy, ax, ay };
    };
    for (const off of [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) {
      for (let a = 0; a < 180; a += 0.5) {
        const r = evalLine(anchor.x + off[0], anchor.y + off[1], (a * Math.PI) / 180);
        const score = r.len * 0.5 + r.filled * bin;
        if (!best || score > best.score) best = { ...r, score, a };
      }
    }
    // refine angle
    for (let a = best.a - 0.5; a <= best.a + 0.5; a += 0.05) {
      const r = evalLine(best.ax, best.ay, (a * Math.PI) / 180);
      const score = r.len * 0.5 + r.filled * bin;
      if (score > best.score) best = { ...r, score, a };
    }
    if (best.len < Math.min(width, height) * 0.08) return null;
    return {
      x1: best.ax + best.dx * best.t1, y1: best.ay + best.dy * best.t1,
      x2: best.ax + best.dx * best.t2, y2: best.ay + best.dy * best.t2,
      inliers: best.filled, length: best.len, candidates: n,
    };
  }

  // Screenshot registration. All coordinates here are pixels in the analysis image.
  // Summed-area tables let us compare blocks at different zoom levels in constant time.
  function appearance({ data, width: w, height: h }) {
    const stride = w + 1;
    const sum = new Float64Array(stride * (h + 1));
    for (let y = 0, j = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++, j += 4) {
        // Brightness with blue suppressed separates land from water.
        row += .4 * data[j] + .6 * data[j + 1] - .33 * data[j + 2];
        const i = (y + 1) * stride + x + 1;
        sum[i] = sum[i - stride] + row;
      }
    }
    return (x, y, r) => {
      const l = Math.max(0, Math.round(x - r)), t = Math.max(0, Math.round(y - r));
      const b = Math.min(h, Math.round(y + r)), right = Math.min(w, Math.round(x + r));
      return (sum[b * stride + right] - sum[b * stride + l] - sum[t * stride + right] +
        sum[t * stride + l]) / ((right - l) * (b - t));
    };
  }

  // Search for a north-up square under translation and uniform scaling. The map can be
  // partly outside the screenshot. Refine several distinct hypotheses to avoid locking
  // on to a matching patch of ocean or a panel at one edge.
  function registerMap(map, shot) {
    if (!map || !shot || map.width !== map.height || map.width < 96) return null;
    const { width: w, height: h } = shot, short = Math.min(w, h);
    if (short < 120 || Math.max(w, h) > 4 * short) return null;
    const ref = appearance(map), view = appearance(shot);
    function scorer(n, detail = false) {
      const model = new Float32Array(n * n);
      const radius = detail ? 0.0035 : 0.46 / n;
      function feature(get, x, y, size) {
        const r = Math.max(1, size * radius);
        const v = get(x, y, r);
        return detail ? clamp(v - get(x, y, 4 * r), -24, 24) : v;
      }
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++)
        model[j * n + i] = feature(ref, (i + .5) * map.width / n, (j + .5) * map.height / n, map.width);
      return (x, y, size) => {
        let a = 0, b = 0, ab = 0, aa = 0, bb = 0, count = 0;
        const step = size / n, edge = detail ? Math.max(4, size * radius * 4) : step / 2;
        for (let j = 0; j < n; j++) {
          const sy = y + (j + .5) * step;
          if (sy < edge || sy > h - edge) continue;
          for (let i = 0; i < n; i++) {
            const sx = x + (i + .5) * step;
            if (sx < edge || sx > w - edge) continue;
            const p = model[j * n + i], q = feature(view, sx, sy, size);
            a += p; b += q; aa += p * p; bb += q * q; ab += p * q; count++;
          }
        }
        if (count < n * n * .115 || count < 32) return -1;
        const va = aa - a * a / count, vb = bb - b * b / count;
        if (Math.min(va, vb) < count * (detail ? 2 : 18)) return -1;
        return (ab - a * b / count) / Math.sqrt(va * vb);
      };
    }
    function distinct(list, limit, gap) {
      const out = [];
      for (const p of list.sort((a, b) => b.score - a.score)) {
        if (out.some(q => Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y),
          Math.abs(p.size - q.size)) < p.size * gap)) continue;
        out.push(p);
        if (out.length === limit) break;
      }
      return out;
    }
    const coarse = scorer(16);
    let pool = [];
    for (let size = short * .48; size < short * 2.55; size *= 1.075) {
      const step = size / 22, min = Math.min(size * .78, short * .82);
      for (let y = min - size; y <= h - min; y += step) {
        for (let x = min - size; x <= w - min; x += step) {
          const score = coarse(x, y, size);
          if (score > .38) pool.push({ x, y, size, score });
        }
      }
    }
    pool = distinct(pool, 16, .055);
    // Each level halves the search interval or better. High-pass verification at
    // the end requires local terrain detail, even if the coastlines look similar.
    for (const [grid, delta, limit] of [[22,.022,10],[34,.009,6],[48,.0037,4],[62,.0032,3],[72,.0014,3],[86,.0006,3]]) {
      if (!pool.length) return null;
      const scoreAt = scorer(grid, grid >= 62), next = [];
      for (const p of pool) {
        const step = Math.max(.4, p.size * delta);
        for (let ds = -2; ds <= 2; ds++) for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
          const size = p.size + ds * step;
          const x = p.x + (i - ds / 2) * step, y = p.y + (j - ds / 2) * step;
          const score = scoreAt(x, y, size);
          if (score > (grid >= 62 ? .16 : .4)) next.push({ x, y, size, score });
        }
      }
      pool = distinct(next, limit, delta * 2.5);
    }
    const best = pool[0];
    if (!best || best.score < .32 || scorer(48)(best.x, best.y, best.size) < .52) return null;
    const rival = pool.find(p => Math.max(Math.abs(p.x - best.x), Math.abs(p.y - best.y),
      Math.abs(p.size - best.size)) > .025 * best.size);
    if (rival && rival.score > best.score - .06) return null;
    return best;
  }

  function routeFromShot(line, match, mapSize, reversed = false) {
    if (!line || !match || !(match.size > 0) || !(mapSize > 0)) return null;
    const point = (x, y) => ({ x: (x - match.x) * mapSize / match.size, y: (y - match.y) * mapSize / match.size });
    const a = point(line.x1, line.y1), b = point(line.x2, line.y2);
    if (![a.x, a.y, b.x, b.y].every(Number.isFinite) || dist(a, b) < mapSize * .025) return null;
    const route = reversed ? extendToBounds(b, a, mapSize) : extendToBounds(a, b, mapSize);
    if ([route.a, route.b].some(p => Math.min(p.x, p.y) < -1e-5 || Math.max(p.x, p.y) > mapSize + 1e-5)) return null;
    return dist(route.a, route.b) > mapSize * .05 ? route : null;
  }

  // Find long, narrow strokes, including broken lines over names and markers.
  // Vote in angle/offset space, then test continuity along each candidate and
  // fit the supported pixels at sub-degree precision. A straight line alone
  // cannot establish direction. The player chooses which end is first.
  function findBusLine(shot, match, map, anchor, tolerance = 38) {
    const { data: d, width: w, height: h } = shot;
    const size = match?.size || Math.min(w, h);
    const unit = Math.min(size, w, h);
    if (unit < 100) return null;
    const margin = Math.max(4, Math.round(unit * .009));
    const x0 = Math.ceil(Math.max(margin, match ? match.x + size * .02 : 0));
    const y0 = Math.ceil(Math.max(margin, match ? match.y + size * .02 : 0));
    const x1 = Math.floor(Math.min(w - margin, match ? match.x + size * .98 : w));
    const y1 = Math.floor(Math.min(h - margin, match ? match.y + size * .98 : h));
    const xs = [], ys = [];
    const diff = (a, b, j, k) => Math.abs(a[j] - b[k]) + Math.abs(a[j + 1] - b[k + 1]) + Math.abs(a[j + 2] - b[k + 2]);
    const threshold = 125 - tolerance * .8;
    const offset = margin * 4;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
      if (!anchor && !(b > 166 && g > 88 && b >= r - 22 || r > 216 && g > 160 && b < 130 || r > 205 && b > 165 && g < 166)) continue;
      if (match && map) {
        const mx = Math.floor((x - match.x) * map.width / size), my = Math.floor((y - match.y) * map.height / size);
        if (diff(d, map.data, i, 4 * (mx + map.width * my)) < threshold) continue;
      }
      if ((diff(d, d, i, i - offset) > threshold && diff(d, d, i, i + offset) > threshold) ||
          (diff(d, d, i, i - offset * w) > threshold && diff(d, d, i, i + offset * w) > threshold)) {
        xs.push(x); ys.push(y);
      }
    }
    if (xs.length < 24) return null;
    const diag = Math.ceil(Math.hypot(w, h)), bin = Math.max(2, unit / 220);
    const hist = new Uint32Array(Math.ceil(2 * diag / bin) + 4);
    const peaks = [], stride = Math.max(1, Math.ceil(xs.length / 30000));
    for (let deg = 0; deg < 180; deg++) {
      const theta = deg * Math.PI / 180, dx = Math.cos(theta), dy = Math.sin(theta);
      hist.fill(0);
      for (let i = 0; i < xs.length; i += stride) hist[1 + Math.floor((ys[i] * dx - xs[i] * dy + diag) / bin)]++;
      let peak = 0, pos = 0;
      for (let j = 1; j < hist.length - 1; j++) {
        const v = hist[j] * 2 + hist[j - 1] + hist[j + 1];
        if (v <= peak) continue;
        const p = (j - .5) * bin - diag;
        if (anchor && Math.abs(anchor.y * dx - anchor.x * dy - p) > margin * 1.8) continue;
        peak = v; pos = p;
      }
      if (peak) peaks.push({ dx, dy, pos, peak });
    }
    const candidates = [];
    for (const peak of peaks.sort((a, b) => b.peak - a.peak).slice(0, 40)) {
      let { dx, dy, pos } = peak;
      // Recenter twice, dropping more distant pixels on the second pass.
      for (const width of [bin * 2, bin]) {
        let n = 0, sum = 0, sumQ = 0, sumT = 0, sumTQ = 0;
        for (let i = 0; i < xs.length; i++) {
          const q = ys[i] * dx - xs[i] * dy - pos;
          if (Math.abs(q) > width) continue;
          const t = xs[i] * dx + ys[i] * dy;
          n++; sum += t; sumQ += q; sumT += t * t; sumTQ += t * q;
        }
        const denom = n * sumT - sum * sum;
        if (denom <= 0) break;
        const slope = (n * sumTQ - sum * sumQ) / denom, norm = Math.hypot(1, slope);
        pos = (pos + (sumQ - slope * sum) / n) / norm;
        [dx, dy] = [(dx - dy * slope) / norm, (dy + dx * slope) / norm];
      }
      if (anchor && Math.abs(anchor.y * dx - anchor.x * dy - pos) > margin * 1.5) continue;
      const bins = new Uint16Array(Math.ceil(2 * diag / bin) + 2);
      for (let i = 0; i < xs.length; i++) {
        if (Math.abs(ys[i] * dx - xs[i] * dy - pos) <= bin * .72)
          bins[Math.floor((xs[i] * dx + ys[i] * dy + diag) / bin)]++;
      }
      let start = -1, last = -1, filled = 0, runs = 0, mass = 0;
      const gap = Math.ceil(unit * .055 / bin);
      for (let j = 0; j <= bins.length; j++) {
        if (j === bins.length || (last >= 0 && j - last > gap)) {
          const length = (last - start + 1) * bin, fraction = filled * bin / length;
          const t0 = (start + .5) * bin - diag, t1 = (last + .5) * bin - diag;
          const at = anchor ? dx * anchor.x + dy * anchor.y : 0;
          const near = !anchor || (at >= t0 - gap * bin && at <= t1 + gap * bin);
          const axis = Math.min(Math.abs(dx), Math.abs(dy)) < .012;
          if (near && length >= unit * (anchor ? .16 : .40) && fraction >= (anchor ? .31 : .45)
            && (anchor || !axis || runs >= 4) && mass >= length * (anchor ? .32 : .62)) {
            const score = length * (.5 + .5 * fraction) * (runs >= 5 ? 1.25 : 1);
            candidates.push({ x1: t0 * dx - pos * dy, y1: t0 * dy + pos * dx,
              x2: t1 * dx - pos * dy, y2: t1 * dy + pos * dx, score, dx, dy, pos });
          }
          start = last = -1; filled = runs = mass = 0;
        }
        if (bins[j] >= Math.max(1, Math.floor(bin * .7))) {
          if (start < 0) start = j;
          if (j - last > 1) runs++;
          last = j; filled++; mass += bins[j];
        }
      }
    }
    const best = candidates.sort((a,b) => b.score - a.score)[0];
    if (!best) return null;
    if (!anchor && candidates.some(p => p.score > best.score * .91 &&
      Math.max(Math.abs(best.dx * p.y1 - best.dy * p.x1 - best.pos),
        Math.abs(best.dx * p.y2 - best.dy * p.x2 - best.pos)) > margin * 3)) return null;
    const { x1: ax, y1: ay, x2: bx, y2: by } = best;
    return { x1: ax, y1: ay, x2: bx, y2: by };
  }

  // Extend a line through a,b to the square [0,size] (Liang–Barsky on an infinite line).
  function extendToBounds(a, b, size) {
    const dx = b.x - a.x, dy = b.y - a.y;
    let t0 = -Infinity, t1 = Infinity;
    const clip = (p, q) => {
      if (Math.abs(p) < 1e-9) return q >= 0;
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
      return true;
    };
    if (!clip(-dx, a.x) || !clip(dx, size - a.x) || !clip(-dy, a.y) || !clip(dy, size - a.y) || t0 > t1) return { a, b };
    return { a: { x: a.x + dx * t0, y: a.y + dy * t0 }, b: { x: a.x + dx * t1, y: a.y + dy * t1 } };
  }

  // Largest 1/2/5 scale interval that fits the available screen width.
  function mapScale(metresPerPixel, maxPixels = 112) {
    const limit = metresPerPixel * maxPixels;
    if (!(limit > 0) || !Number.isFinite(limit)) return null;
    const unit = 10 ** Math.floor(Math.log10(limit));
    const metres = unit * (limit >= 5 * unit ? 5 : limit >= 2 * unit ? 2 : 1);
    return { metres, pixels: metres / metresPerPixel };
  }

  // Exact critically damped response in log zoom. Time is in milliseconds,
  // so a wheel step takes the same path on a 60 Hz and a 144 Hz display.
  function easeZoom(z, goal, velocity, ms) {
    const omega = 1 / 39, delta = Math.log(z / goal);
    if (velocity * delta > 0) velocity = 0;
    const decay = Math.exp(-omega * ms), rate = velocity + omega * delta;
    const offset = (delta + rate * ms) * decay;
    if (Math.abs(offset) < .00018 || offset * delta <= 0) return {z:goal, velocity:0};
    return { z:goal * Math.exp(offset), velocity:(velocity - omega * rate * ms) * decay };
  }
  const Engine = { MODELS,
    easeZoom, cutCues, cutFallSeconds, flightSegments, flightCues, playback, densestPoint,
    mapScale, jumpWindow,
    DEFAULT_PHYS, DEFAULT_TRANSFORM_2048,
    airborne, landing, reachOf, maxRange, profileFor, makeTerrain, SOURCES, CHECKED, nearestLanding, computeDrop, altitudeProfile, projectOnSegment,
    estimateContest, rankSpots,
    scaleTransform, transformFromProjection, worldToPx, pxToWorld, metersPerPx, solveTransform,
    registerMap, findBusLine, routeFromShot,
    detectLine, extendToBounds, dist, clamp,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
  else root.Engine = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
