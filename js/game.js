(function () {
  "use strict";

  var canvas = document.getElementById("range");
  var ctx = canvas.getContext("2d");
  var hud = document.getElementById("hud");
  var menu = document.getElementById("menu");
  var over = document.getElementById("over");
  var banner = document.getElementById("banner");
  var hint = document.getElementById("hint");

  var STORE = "campCuriosityArchery";
  var saved = loadSave();

  var DIFF = {
    easy: { dist: 13, radius: 1.05, wind: 0, gust: 0, move: 0, guide: 1.35, assist: 0.18, gravity: 7.2, minSpeed: 20, maxSpeed: 32 },
    normal: { dist: 18, radius: 0.86, wind: 2.4, gust: 0.4, move: 0, guide: 1, assist: 0.06, gravity: 9.4, minSpeed: 24, maxSpeed: 38 },
    hard: { dist: 24, radius: 0.72, wind: 4.2, gust: 1.3, move: 1.15, guide: 0.72, assist: 0, gravity: 10.2, minSpeed: 28, maxSpeed: 44 }
  };

  var MODES = {
    range: { name: "Range Round", arrows: 10, unit: "pts" },
    balloons: { name: "Balloon Pop", arrows: 12, unit: "pts" },
    moving: { name: "Moving Marks", arrows: 10, unit: "pts" }
  };

  var G = {
    mode: saved.mode || "range",
    diff: saved.diff || "easy",
    muted: !!saved.muted,
    playing: false,
    state: "menu",
    score: 0,
    arrows: 10,
    shot: 0,
    best: 0,
    time: 0,
    wind: 0,
    windTarget: 0,
    shake: 0,
    flash: 0,
    slow: 1,
    pull: null,
    arrow: null,
    stuck: [],
    balloons: [],
    pops: [],
    particles: [],
    floaters: [],
    targets: [],
    bannerT: 0,
    hintT: 0,
    lastTs: 0
  };

  var view = { w: 1, h: 1, dpr: 1, horizon: 0, focal: 600, camY: 1.45 };
  var audio = { ctx: null };

  function loadSave() {
    try { return JSON.parse(localStorage.getItem(STORE) || "{}"); } catch (e) { return {}; }
  }
  function persist() {
    saved.mode = G.mode;
    saved.diff = G.diff;
    saved.muted = G.muted;
    try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch (e) {}
  }
  function bestKey() { return G.mode + ":" + G.diff; }
  function getBest() { return saved[bestKey()] || 0; }
  function setBest(v) {
    if (v > getBest()) { saved[bestKey()] = v; persist(); return true; }
    return false;
  }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function $(id) { return document.getElementById(id); }

  function resize() {
    view.dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.w = Math.max(1, window.innerWidth);
    view.h = Math.max(1, window.innerHeight);
    canvas.width = Math.round(view.w * view.dpr);
    canvas.height = Math.round(view.h * view.dpr);
    canvas.style.width = view.w + "px";
    canvas.style.height = view.h + "px";
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    var portrait = view.h >= view.w;
    view.horizon = view.h * (portrait ? 0.30 : 0.34);
    view.focal = Math.min(view.w, view.h) * (portrait ? 2.35 : 1.95);
    view.camY = portrait ? 1.48 : 1.52;
  }

  function project(x, y, z) {
    var zz = Math.max(0.35, z);
    var s = view.focal / zz;
    return { x: view.w * 0.5 + x * s, y: view.horizon - (y - view.camY) * s, s: s };
  }

  function ensureAudio() {
    if (G.muted) return null;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audio.ctx) audio.ctx = new AC();
    if (audio.ctx.state === "suspended") audio.ctx.resume();
    return audio.ctx;
  }

  function tone(freq, dur, type, gain, slide) {
    var ac = ensureAudio();
    if (!ac) return;
    var o = ac.createOscillator();
    var g = ac.createGain();
    o.type = type || "sine";
    o.frequency.setValueAtTime(freq, ac.currentTime);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, slide), ac.currentTime + dur);
    g.gain.setValueAtTime(0.0001, ac.currentTime);
    g.gain.exponentialRampToValueAtTime(gain || 0.08, ac.currentTime + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
    o.connect(g); g.connect(ac.destination);
    o.start(); o.stop(ac.currentTime + dur + 0.02);
  }

  function noise(dur, gain, hp) {
    var ac = ensureAudio();
    if (!ac) return;
    var n = Math.floor(ac.sampleRate * dur);
    var buf = ac.createBuffer(1, n, ac.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = ac.createBufferSource();
    src.buffer = buf;
    var f = ac.createBiquadFilter();
    f.type = "highpass";
    f.frequency.value = hp || 400;
    var g = ac.createGain();
    g.gain.value = gain || 0.08;
    src.connect(f); f.connect(g); g.connect(ac.destination);
    src.start();
  }

  var sfx = {
    draw: function () { tone(180, 0.08, "triangle", 0.03, 140); },
    release: function () { tone(420, 0.12, "sawtooth", 0.05, 160); noise(0.08, 0.04, 800); },
    whoosh: function () { noise(0.18, 0.05, 600); },
    thunk: function () { tone(140, 0.12, "square", 0.07, 70); noise(0.1, 0.08, 200); },
    miss: function () { noise(0.16, 0.05, 180); tone(90, 0.16, "sine", 0.04, 50); },
    pop: function () { tone(620, 0.09, "triangle", 0.08, 180); noise(0.08, 0.07, 900); },
    bull: function () { tone(523, 0.12, "triangle", 0.07); setTimeout(function () { tone(659, 0.12, "triangle", 0.07); }, 90); setTimeout(function () { tone(784, 0.22, "triangle", 0.08); }, 180); },
    end: function () { tone(392, 0.14, "triangle", 0.06); setTimeout(function () { tone(523, 0.2, "triangle", 0.07); }, 120); }
  };

  function burst(x, y, n, colors, speed) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var sp = rand(40, speed || 180);
      G.particles.push({
        x: x, y: y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40,
        life: rand(0.45, 0.9), age: 0,
        size: rand(2.5, 6),
        color: colors[i % colors.length],
        g: 280
      });
    }
  }

  function floater(x, y, text, color) {
    G.floaters.push({ x: x, y: y, text: text, color: color || "#ffd23a", age: 0, life: 1.05 });
  }

  function showBanner(text) {
    banner.hidden = false;
    banner.textContent = text;
    G.bannerT = 1.15;
  }

  function currentDiff() { return DIFF[G.diff]; }

  function makeTargets() {
    var d = currentDiff();
    var moving = G.mode === "moving" || d.move > 0;
    if (G.mode === "balloons") {
      G.targets = [];
      return;
    }
    if (G.mode === "moving") {
      G.targets = [
        { x: -1.5, y: 1.55, z: d.dist, r: d.radius * 0.92, phase: 0.2, amp: 1.7, speed: 0.9 + d.move },
        { x: 1.4, y: 1.7, z: d.dist + 3.2, r: d.radius * 0.82, phase: 1.7, amp: 1.9, speed: 1.1 + d.move },
        { x: 0.1, y: 1.45, z: d.dist + 6.4, r: d.radius * 0.74, phase: 3.1, amp: 2.1, speed: 1.25 + d.move }
      ];
    } else {
      G.targets = [{ x: 0, y: 1.55, z: d.dist, r: d.radius, phase: 0, amp: moving ? 1.55 : 0, speed: moving ? 0.85 + d.move : 0 }];
    }
  }

  function spawnBalloon() {
    var d = currentDiff();
    var gold = Math.random() < 0.16;
    G.balloons.push({
      x: rand(-3.4, 3.4),
      y: rand(0.8, 1.4),
      z: rand(d.dist - 3, d.dist + 8),
      r: gold ? 0.34 : rand(0.28, 0.4),
      vx: rand(-0.35, 0.35),
      vy: rand(0.35, 0.7),
      color: gold ? "#ffd23a" : ["#ff5a6a", "#4ea3ff", "#7be07a", "#ff9a3c", "#d07bff"][Math.floor(Math.random() * 5)],
      gold: gold,
      wobble: rand(0, 6)
    });
  }

  function resetBalloons() {
    G.balloons = [];
    G.pops = [];
    for (var i = 0; i < 7; i++) spawnBalloon();
  }

  function startGame() {
    persist();
    var m = MODES[G.mode];
    G.playing = true;
    G.state = "aim";
    G.score = 0;
    G.arrows = m.arrows;
    G.shot = 0;
    G.best = getBest();
    G.stuck = [];
    G.particles = [];
    G.floaters = [];
    G.arrow = null;
    G.pull = null;
    G.shake = 0;
    G.flash = 0;
    G.slow = 1;
    G.time = 0;
    var d = currentDiff();
    G.wind = d.wind ? rand(-d.wind, d.wind) : 0;
    G.windTarget = G.wind;
    makeTargets();
    if (G.mode === "balloons") resetBalloons();
    else { G.balloons = []; G.pops = []; }
    menu.hidden = true;
    over.hidden = true;
    hud.hidden = false;
    hint.hidden = false;
    banner.hidden = true;
    G.bannerT = 0;
    G.hintT = 3.2;
    updateHud();
    ensureAudio();
  }

  function updateHud() {
    $("modeLabel").textContent = MODES[G.mode].name + " · " + G.diff;
    $("scoreVal").textContent = String(G.score);
    $("scoreUnit").textContent = MODES[G.mode].unit;
    $("arrowVal").textContent = String(G.arrows);
    $("bestVal").textContent = String(getBest());
    var windy = currentDiff().wind > 0;
    $("windBadge").hidden = !windy;
    if (windy) {
      $("windArrow").textContent = G.wind >= 0 ? "→" : "←";
      $("windVal").textContent = Math.abs(G.wind).toFixed(1);
    }
    $("muteBtn").textContent = G.muted ? "🔇" : "🔊";
    $("muteBtn").setAttribute("aria-pressed", G.muted ? "true" : "false");
    $("muteBtn").setAttribute("aria-label", G.muted ? "Unmute sound" : "Mute sound");
  }

  function updateMenuBest() {
    var bits = [];
    ["range", "balloons", "moving"].forEach(function (mode) {
      var v = saved[mode + ":" + G.diff] || 0;
      bits.push(MODES[mode].name + " " + v);
    });
    $("menuBest").textContent = "Best on " + G.diff + ": " + bits.join(" · ");
  }

  function finishRound() {
    G.playing = false;
    G.state = "over";
    hud.hidden = true;
    banner.hidden = true;
    var rec = setBest(G.score);
    $("overKicker").textContent = rec && G.score ? "New best!" : "Round complete";
    $("overTitle").textContent = rec && G.score ? "Camp record" : (G.score >= 70 ? "Great shooting" : "Nice shooting");
    $("overScore").textContent = String(G.score);
    $("overBest").textContent = "Best: " + getBest();
    $("overNote").textContent = MODES[G.mode].name + " on " + G.diff + " · " + G.shot + " arrows flown";
    if (G.mode === "range") { if (G.score >= 80) GOALS.win("eighty"); if (tally.hits >= 10) GOALS.win("clean"); }
    if (G.mode === "moving" && G.score >= 50) GOALS.win("move");
    GOALS.rate($("overStars"), G.score, STAR_MARKS[G.mode][G.diff], "points");
    over.hidden = false;
    sfx.end();
  }

  function ringScore(dist, radius) {
    if (dist > radius) return 0;
    var t = dist / radius;
    var ring = Math.ceil((1 - t) * 10);
    return clamp(ring, 1, 10);
  }

  function targetPos(t, time) {
    var x = t.x + (t.amp ? Math.sin(time * t.speed + t.phase) * t.amp : 0);
    return { x: x, y: t.y, z: t.z, r: t.r };
  }

  function launchFromPull(pull) {
    var d = currentDiff();
    var power = clamp(pull.power, 0, 1);
    var aimX = pull.aimX;
    var aimY = pull.aimY;
    if (d.assist) {
      var nearest = nearestAimTarget(aimX, aimY);
      if (nearest) {
        aimX = lerp(aimX, nearest.x, d.assist);
        aimY = lerp(aimY, nearest.y, d.assist);
      }
    }
    var origin = { x: 0.02, y: 1.28, z: 1.15 };
    var destZ = G.mode === "balloons" ? d.dist : (G.targets[0] ? G.targets[0].z : d.dist);
    var dest = { x: aimX, y: aimY, z: destZ };
    var dx = dest.x - origin.x, dy = dest.y - origin.y, dz = dest.z - origin.z;
    var len = Math.hypot(dx, dy, dz) || 1;
    var speed = lerp(d.minSpeed, d.maxSpeed, power);
    if (power < 0.22) speed *= 0.55;
    return {
      x: origin.x, y: origin.y, z: origin.z,
      vx: dx / len * speed,
      vy: dy / len * speed,
      vz: dz / len * speed,
      trail: [],
      alive: true
    };
  }

  function nearestAimTarget(ax, ay) {
    var best = null, bestD = 1e9;
    G.targets.forEach(function (t) {
      var p = targetPos(t, G.time);
      var dd = Math.hypot(ax - p.x, ay - p.y);
      if (dd < bestD) { bestD = dd; best = p; }
    });
    G.balloons.forEach(function (b) {
      var dd = Math.hypot(ax - b.x, ay - b.y);
      if (dd < bestD) { bestD = dd; best = b; }
    });
    return best;
  }

  function predict(pull) {
    var a = launchFromPull(pull);
    var d = currentDiff();
    var pts = [];
    var dt = 1 / 50;
    for (var i = 0; i < 90; i++) {
      a.vy -= d.gravity * dt;
      a.vx += G.wind * dt;
      a.px = a.x; a.py = a.y; a.pz = a.z;
      a.x += a.vx * dt;
      a.y += a.vy * dt;
      a.z += a.vz * dt;
      if (i % 3 === 0) pts.push({ x: a.x, y: a.y, z: a.z });
      if (a.y < 0.05 || a.z > d.dist + 12) break;
      var hit = hitTest(a, true);
      if (hit) { pts.push({ x: a.x, y: a.y, z: a.z }); return { pts: pts, hit: hit, end: a }; }
    }
    return { pts: pts, hit: null, end: a };
  }

  function hitTest(a, preview) {
    var i, b, p, dx, dy, dist, z0, z1, t, ix, iy;
    z0 = a.pz == null ? a.z : a.pz;
    z1 = a.z;
    if (G.mode === "balloons") {
      for (i = 0; i < G.balloons.length; i++) {
        b = G.balloons[i];
        if (b.z < Math.min(z0, z1) - 0.2 || b.z > Math.max(z0, z1) + 0.2) continue;
        t = z1 !== z0 ? clamp((b.z - z0) / (z1 - z0), 0, 1) : 1;
        ix = lerp(a.px == null ? a.x : a.px, a.x, t);
        iy = lerp(a.py == null ? a.y : a.py, a.y, t);
        dist = Math.hypot(ix - b.x, iy - b.y);
        if (dist <= b.r + 0.06) {
          a.x = ix; a.y = iy; a.z = b.z;
          return { type: "balloon", index: i, balloon: b };
        }
      }
    }
    for (i = 0; i < G.targets.length; i++) {
      p = targetPos(G.targets[i], G.time);
      if ((p.z < Math.min(z0, z1) - 0.05 || p.z > Math.max(z0, z1) + 0.05) && Math.abs(a.z - p.z) > 0.35) continue;
      t = z1 !== z0 ? clamp((p.z - z0) / (z1 - z0), 0, 1) : 1;
      ix = lerp(a.px == null ? a.x : a.px, a.x, t);
      iy = lerp(a.py == null ? a.y : a.py, a.y, t);
      dx = ix - p.x; dy = iy - p.y;
      dist = Math.hypot(dx, dy);
      if (dist <= p.r) {
        a.x = ix; a.y = iy; a.z = p.z;
        return { type: "target", index: i, target: p, dist: dist, score: ringScore(dist, p.r) };
      }
      if (!preview && dist <= p.r + 0.32 && iy < p.y - p.r * 0.15) {
        a.x = ix; a.y = iy; a.z = p.z;
        return { type: "hay", index: i };
      }
    }
    return null;
  }

  GOALS.setup({ key: "campCuriosityArchery.goals", list: [
    { id: "gold", name: "Bullseye!", tip: "Hit a 10." },
    { id: "three", name: "Triple gold", tip: "Hit 3 bullseyes in one round." },
    { id: "row", name: "Steady hands", tip: "Hit 3 bullseyes in a row." },
    { id: "clean", name: "Never miss", tip: "Hit the target with all 10 arrows in Range Round." },
    { id: "eighty", name: "Sharpshooter", tip: "Score 80 in Range Round." },
    { id: "goldpop", name: "Golden pop", tip: "Pop a gold balloon." },
    { id: "pops", name: "Party popper", tip: "Pop 8 balloons in one round." },
    { id: "move", name: "Moving day", tip: "Score 50 in Moving Marks." },
    { id: "windy", name: "Wind reader", tip: "Hit a bullseye on Normal." },
    { id: "hard", name: "Top archer", tip: "Hit a bullseye on Hard." }
  ] });
  var tally = { hits: 0, tens: 0, row: 0, pops: 0 };
  function checkGoals(hit) {
    if (G.shot === 0) tally = { hits: 0, tens: 0, row: 0, pops: 0 };
    var ten = hit && hit.type === "target" && hit.score === 10;
    if (hit && hit.type === "target") tally.hits++;
    if (hit && hit.type === "balloon") { tally.pops++; if (hit.balloon.gold) GOALS.win("goldpop"); if (tally.pops >= 8) GOALS.win("pops"); }
    tally.row = ten ? tally.row + 1 : 0;
    if (ten) {
      tally.tens++;
      GOALS.win("gold");
      if (tally.tens >= 3) GOALS.win("three");
      if (tally.row >= 3) GOALS.win("row");
      if (G.diff === "normal") GOALS.win("windy");
      if (G.diff === "hard") GOALS.win("hard");
    }
  }
  var STAR_MARKS = {
    range: { easy: [40, 65, 85], normal: [35, 60, 80], hard: [20, 40, 60] },
    balloons: { easy: [40, 70, 100], normal: [30, 55, 85], hard: [25, 50, 75] },
    moving: { easy: [35, 60, 80], normal: [25, 45, 65], hard: [15, 35, 55] }
  };

  function resolveShot(hit, arrow) {
    checkGoals(hit);
    var p = project(arrow.x, arrow.y, arrow.z);
    if (hit && hit.type === "balloon") {
      var b = G.balloons[hit.index];
      var pts = b.gold ? 25 : 10;
      G.score += pts;
      G.pops.push({ x: b.x, y: b.y, z: b.z, age: 0, color: b.color });
      G.balloons.splice(hit.index, 1);
      spawnBalloon();
      burst(p.x, p.y, 22, [b.color, "#fff", "#ffd23a"], 220);
      floater(p.x, p.y - 10, "+" + pts, b.gold ? "#ffd23a" : "#fff");
      sfx.pop();
      if (b.gold) { showBanner("GOLD BALLOON!"); G.flash = 0.35; }
      G.shake = 6;
    } else if (hit && hit.type === "target") {
      G.score += hit.score;
      G.stuck.push({ x: arrow.x, y: arrow.y, z: hit.target.z + 0.02, tx: hit.target.x, ty: hit.target.y, index: hit.index, vx: arrow.vx, vy: arrow.vy });
      burst(p.x, p.y, hit.score >= 9 ? 28 : 12, hit.score >= 9 ? ["#ffd23a", "#fff4b0", "#fff"] : ["#f4efe2", "#d9c48a", "#fff"], 160);
      floater(p.x, p.y - 8, String(hit.score), hit.score >= 9 ? "#ffd23a" : "#fff");
      sfx.thunk();
      G.shake = hit.score >= 9 ? 8 : 4;
      if (hit.score === 10) {
        showBanner("BULLSEYE!");
        sfx.bull();
        G.flash = 0.45;
        G.slow = 0.35;
        burst(p.x, p.y, 36, ["#ffd23a", "#ffef9a", "#ffffff", "#ffb703"], 260);
      } else if (hit.score >= 8) {
        showBanner(hit.score === 9 ? "GOLD RING!" : "NICE SHOT");
      }
    } else if (hit && hit.type === "hay") {
      G.stuck.push({ x: arrow.x, y: arrow.y, z: arrow.z, tx: arrow.x, ty: arrow.y, index: -1 });
      sfx.thunk();
      floater(p.x, p.y, "Hay!", "#f0d48a");
    } else {
      sfx.miss();
      floater(p.x, Math.min(view.h - 80, p.y), "Miss", "#ffd0c8");
      burst(p.x, Math.min(view.h - 40, p.y), 8, ["#cbb98a", "#8fbf6a"], 90);
    }
    updateHud();
  }

  function nextArrowOrEnd() {
    G.arrows -= 1;
    G.shot += 1;
    G.arrow = null;
    if (G.arrows <= 0) finishRound();
    else {
      G.state = "aim";
      updateHud();
    }
  }

  function pointerPos(e) {
    var r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function beginPull(e) {
    if (!G.playing || G.state !== "aim") return;
    if (e.target !== canvas) return;
    canvas.setPointerCapture(e.pointerId);
    var p = pointerPos(e);
    G.pull = { id: e.pointerId, sx: p.x, sy: p.y, x: p.x, y: p.y, power: 0, aimX: 0, aimY: 1.62 };
    updateAim();
    sfx.draw();
    hint.hidden = true;
  }

  function movePull(e) {
    if (!G.pull || e.pointerId !== G.pull.id) return;
    var p = pointerPos(e);
    G.pull.x = p.x;
    G.pull.y = p.y;
    updateAim();
  }

  function updateAim() {
    if (!G.pull) return;
    var dx = G.pull.sx - G.pull.x;
    var dy = G.pull.y - G.pull.sy;
    var dist = Math.hypot(G.pull.sx - G.pull.x, G.pull.sy - G.pull.y);
    var maxPull = Math.min(view.w, view.h) * 0.28;
    G.pull.power = clamp(dist / maxPull, 0, 1);
    var d = currentDiff();
    var aimScale = 0.0084 * (d.dist / 16);
    G.pull.aimX = dx * aimScale * 1.15;
    G.pull.aimY = 1.62 + dy * aimScale * 1.05;
    G.pull.aimY = clamp(G.pull.aimY, 0.35, 3.4);
    G.pull.aimX = clamp(G.pull.aimX, -4.2, 4.2);
  }

  function endPull(e) {
    if (!G.pull || (e && e.pointerId !== G.pull.id)) return;
    var pull = G.pull;
    G.pull = null;
    if (pull.power < 0.16) return;
    G.arrow = launchFromPull(pull);
    G.state = "fly";
    G.shake = 5;
    sfx.release();
    sfx.whoosh();
    if (navigator.vibrate) navigator.vibrate(18);
  }

  canvas.addEventListener("pointerdown", beginPull);
  canvas.addEventListener("pointermove", movePull);
  canvas.addEventListener("pointerup", endPull);
  // A phone call, alert or swipe can interrupt a touch. Put the arrow back instead of firing it.
  function cancelPull(e) {
    if (!G.pull || (e && e.pointerId !== undefined && e.pointerId !== G.pull.id)) return;
    G.pull = null;
  }
  canvas.addEventListener("pointercancel", cancelPull);
  window.addEventListener("blur", function () { cancelPull(); });

  function step(dt) {
    G.time += dt;
    if (G.bannerT > 0) {
      G.bannerT -= dt;
      if (G.bannerT <= 0) banner.hidden = true;
    }
    if (G.hintT > 0) {
      G.hintT -= dt;
      if (G.hintT <= 0) hint.hidden = true;
    }
    if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 18);
    if (G.flash > 0) G.flash = Math.max(0, G.flash - dt);
    if (G.slow < 1) G.slow = Math.min(1, G.slow + dt * 1.4);

    var d = currentDiff();
    if (d.wind) {
      if (Math.random() < dt * 0.35) G.windTarget = rand(-d.wind - d.gust, d.wind + d.gust);
      G.wind = lerp(G.wind, G.windTarget, 1 - Math.pow(0.15, dt));
      updateHud();
    }

    if (G.mode === "balloons" && G.playing) {
      G.balloons.forEach(function (b) {
        b.wobble += dt * 2;
        b.x += (b.vx + Math.sin(b.wobble) * 0.15 + G.wind * 0.04) * dt;
        b.y += b.vy * dt;
        if (b.y > 4.6 || Math.abs(b.x) > 5) {
          b.y = rand(0.7, 1.2);
          b.x = rand(-3.2, 3.2);
          b.z = rand(d.dist - 3, d.dist + 8);
        }
      });
      G.pops.forEach(function (p) { p.age += dt; });
      G.pops = G.pops.filter(function (p) { return p.age < 0.35; });
    }

    if (G.arrow && G.arrow.alive) {
      var a = G.arrow;
      var adt = dt * G.slow;
      a.px = a.x; a.py = a.y; a.pz = a.z;
      a.vy -= d.gravity * adt;
      a.vx += G.wind * adt;
      a.x += a.vx * adt;
      a.y += a.vy * adt;
      a.z += a.vz * adt;
      a.trail.push({ x: a.x, y: a.y, z: a.z });
      if (a.trail.length > 16) a.trail.shift();
      var hit = hitTest(a, false);
      if (hit || a.y <= 0.04 || a.z > d.dist + 14) {
        a.alive = false;
        if (!hit && a.y <= 0.04) a.y = 0.04;
        resolveShot(hit, a);
        G.state = "settle";
        G.settleT = 0.95;
      }
    } else if (G.state === "settle") {
      G.settleT -= dt;
      if (G.settleT <= 0) nextArrowOrEnd();
    }

    G.particles.forEach(function (p) {
      p.age += dt;
      p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    });
    G.particles = G.particles.filter(function (p) { return p.age < p.life; });
    G.floaters.forEach(function (f) { f.age += dt; f.y -= 28 * dt; });
    G.floaters = G.floaters.filter(function (f) { return f.age < f.life; });
  }

  function drawSky() {
    var g = ctx.createLinearGradient(0, 0, 0, view.horizon + 40);
    g.addColorStop(0, "#3d97d6");
    g.addColorStop(0.45, "#7ec4ee");
    g.addColorStop(1, "#f3e2b0");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, view.w, view.horizon + 50);

    var sunX = view.w * 0.78, sunY = view.h * 0.12;
    var sg = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 90);
    sg.addColorStop(0, "rgba(255, 244, 190, 0.95)");
    sg.addColorStop(0.35, "rgba(255, 214, 110, 0.45)");
    sg.addColorStop(1, "rgba(255, 214, 110, 0)");
    ctx.fillStyle = sg;
    ctx.beginPath(); ctx.arc(sunX, sunY, 90, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#ffe9a0";
    ctx.beginPath(); ctx.arc(sunX, sunY, 22, 0, Math.PI * 2); ctx.fill();

    drawCloud(view.w * 0.18 + Math.sin(G.time * 0.07) * 18, view.h * 0.1, 1);
    drawCloud(view.w * 0.48 + Math.sin(G.time * 0.05 + 2) * 14, view.h * 0.16, 0.75);
    drawCloud(view.w * 0.7 + Math.sin(G.time * 0.06 + 1) * 10, view.h * 0.08, 0.55);
  }

  function drawCloud(x, y, s) {
    ctx.fillStyle = "rgba(255,255,255,0.78)";
    ctx.beginPath();
    ctx.ellipse(x, y, 46 * s, 18 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(x + 28 * s, y + 2 * s, 30 * s, 14 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(x - 26 * s, y + 3 * s, 26 * s, 13 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawHills() {
    ctx.fillStyle = "#8fbf86";
    ctx.beginPath();
    ctx.moveTo(0, view.horizon + 22);
    ctx.quadraticCurveTo(view.w * 0.18, view.horizon - 34, view.w * 0.4, view.horizon + 6);
    ctx.quadraticCurveTo(view.w * 0.68, view.horizon - 42, view.w, view.horizon + 8);
    ctx.lineTo(view.w, view.horizon + 46);
    ctx.lineTo(0, view.horizon + 46);
    ctx.fill();
    ctx.fillStyle = "#679e62";
    ctx.beginPath();
    ctx.moveTo(0, view.horizon + 30);
    ctx.quadraticCurveTo(view.w * 0.28, view.horizon + 4, view.w * 0.55, view.horizon + 24);
    ctx.quadraticCurveTo(view.w * 0.82, view.horizon + 2, view.w, view.horizon + 26);
    ctx.lineTo(view.w, view.horizon + 54);
    ctx.lineTo(0, view.horizon + 54);
    ctx.fill();
  }

  function drawTree(x, y, s, pine) {
    ctx.fillStyle = "rgba(30, 50, 20, 0.16)";
    ctx.beginPath();
    ctx.ellipse(x, y + 4 * s, 18 * s, 5 * s, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#6a4328";
    ctx.fillRect(x - 4.5 * s, y - 20 * s, 9 * s, 24 * s);
    ctx.fillStyle = "#8a5a34";
    ctx.fillRect(x - 2 * s, y - 20 * s, 3 * s, 24 * s);
    if (pine) {
      for (var i = 0; i < 4; i++) {
        ctx.fillStyle = i % 2 ? "#1d6b38" : "#258246";
        ctx.beginPath();
        ctx.moveTo(x, y - (68 - i * 13) * s);
        ctx.lineTo(x + (24 - i * 3.2) * s, y - (34 - i * 12) * s);
        ctx.lineTo(x - (24 - i * 3.2) * s, y - (34 - i * 12) * s);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      ctx.fillStyle = "#2b7d3e";
      ctx.beginPath(); ctx.arc(x, y - 36 * s, 22 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#3ea056";
      ctx.beginPath(); ctx.arc(x - 14 * s, y - 28 * s, 15 * s, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + 14 * s, y - 27 * s, 16 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#57b56a";
      ctx.beginPath(); ctx.arc(x - 4 * s, y - 42 * s, 10 * s, 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawTrees() {
    var y = view.horizon + 34;
    drawTree(view.w * 0.05, y + 10, 1.25, true);
    drawTree(view.w * 0.13, y + 20, 0.95, false);
    drawTree(view.w * 0.21, y + 8, 0.72, true);
    drawTree(view.w * 0.78, y + 12, 0.88, false);
    drawTree(view.w * 0.88, y + 4, 1.28, true);
    drawTree(view.w * 0.96, y + 20, 0.86, false);
  }

  function drawGround() {
    var g = ctx.createLinearGradient(0, view.horizon, 0, view.h);
    g.addColorStop(0, "#78b356");
    g.addColorStop(0.28, "#5aa043");
    g.addColorStop(1, "#3d7d32");
    ctx.fillStyle = g;
    ctx.fillRect(0, view.horizon + 20, view.w, view.h);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, view.horizon + 20, view.w, view.h);
    ctx.clip();
    for (var i = 0; i < 16; i++) {
      var z = 3.2 + i * 2.1;
      var a = project(-22, 0, z);
      var b = project(22, 0, z);
      ctx.fillStyle = i % 2 ? "rgba(255,255,220,0.045)" : "rgba(20,70,20,0.07)";
      ctx.fillRect(0, a.y, view.w, Math.max(6, 18 * a.s / 50));
    }
    for (var k = 0; k < 28; k++) {
      var gx = ((k * 97) % 100) / 100 * view.w;
      var gz = 5 + (k % 9) * 2.4;
      var gp = project((gx / view.w - 0.5) * 10, 0.02, gz);
      ctx.strokeStyle = "rgba(34, 92, 32, 0.28)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(gp.x, gp.y);
      ctx.lineTo(gp.x - 3, gp.y - 8);
      ctx.moveTo(gp.x, gp.y);
      ctx.lineTo(gp.x + 4, gp.y - 7);
      ctx.stroke();
    }
    ctx.restore();

    var far = currentDiff().dist + 6;
    var pathL = project(-0.55, 0.01, 3.2);
    var pathR = project(0.55, 0.01, 3.2);
    var farL = project(-1.15, 0.01, far);
    var farR = project(1.15, 0.01, far);
    ctx.fillStyle = "rgba(186, 154, 88, 0.34)";
    ctx.beginPath();
    ctx.moveTo(pathL.x, pathL.y);
    ctx.lineTo(pathR.x, pathR.y);
    ctx.lineTo(farR.x, farR.y);
    ctx.lineTo(farL.x, farL.y);
    ctx.fill();

    drawLanePost(-1.35, 8.5);
    drawLanePost(1.35, 8.5);
    drawLanePost(-1.55, 11.5);
    drawLanePost(1.55, 11.5);
  }

  function drawLanePost(x, z) {
    var base = project(x, 0, z);
    var top = project(x, 1.15, z);
    ctx.strokeStyle = "#8a5a32";
    ctx.lineWidth = Math.max(3, base.s * 0.06);
    ctx.beginPath();
    ctx.moveTo(base.x, base.y);
    ctx.lineTo(top.x, top.y);
    ctx.stroke();
    ctx.fillStyle = x < 0 ? "#e23b32" : "#ffd23a";
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(top.x + (x < 0 ? 16 : -16), top.y + 6);
    ctx.lineTo(top.x, top.y + 12);
    ctx.fill();
  }

  function drawHayBale(x, y, z, scale) {
    var p = project(x, y, z);
    var w = 1.35 * scale * p.s;
    var h = 0.78 * scale * p.s;
    ctx.fillStyle = "rgba(40, 50, 20, 0.2)";
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 3, w * 0.52, h * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
    var grd = ctx.createLinearGradient(p.x - w / 2, p.y - h, p.x + w / 2, p.y);
    grd.addColorStop(0, "#f0d27a");
    grd.addColorStop(0.45, "#d7ad4c");
    grd.addColorStop(1, "#b88832");
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y - h * 0.48, w * 0.5, h * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#c9973d";
    ctx.beginPath();
    ctx.ellipse(p.x + w * 0.38, p.y - h * 0.48, w * 0.16, h * 0.46, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(120, 78, 18, 0.38)";
    ctx.lineWidth = Math.max(1, p.s * 0.015);
    for (var i = -3; i <= 3; i++) {
      ctx.beginPath();
      ctx.moveTo(p.x - w * 0.42, p.y - h * 0.48 + i * h * 0.1);
      ctx.quadraticCurveTo(p.x, p.y - h * 0.42 + i * h * 0.1, p.x + w * 0.34, p.y - h * 0.5 + i * h * 0.1);
      ctx.stroke();
    }
    ctx.strokeStyle = "#8a5a28";
    ctx.lineWidth = Math.max(2, p.s * 0.03);
    ctx.beginPath();
    ctx.ellipse(p.x - w * 0.08, p.y - h * 0.48, w * 0.08, h * 0.48, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(p.x + w * 0.16, p.y - h * 0.48, w * 0.08, h * 0.48, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawStand(p, radiusPx) {
    ctx.fillStyle = "rgba(30, 40, 16, 0.18)";
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + radiusPx * 1.22, radiusPx * 0.7, radiusPx * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#6d4526";
    ctx.lineWidth = Math.max(4, radiusPx * 0.09);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(p.x - radiusPx * 0.62, p.y + radiusPx * 1.18);
    ctx.lineTo(p.x - radiusPx * 0.08, p.y + radiusPx * 0.2);
    ctx.moveTo(p.x + radiusPx * 0.62, p.y + radiusPx * 1.18);
    ctx.lineTo(p.x + radiusPx * 0.08, p.y + radiusPx * 0.2);
    ctx.stroke();
    ctx.fillStyle = "#8a5a32";
    ctx.fillRect(p.x - radiusPx * 0.07, p.y + radiusPx * 0.18, radiusPx * 0.14, radiusPx * 1.02);
  }

  function drawTargetFace(p, radiusPx) {
    var rings = [
      [1, "#f4f0e6"],
      [0.9, "#f4f0e6"],
      [0.8, "#1c1c1c"],
      [0.7, "#1c1c1c"],
      [0.6, "#2f78d6"],
      [0.5, "#2f78d6"],
      [0.4, "#e23b32"],
      [0.3, "#e23b32"],
      [0.2, "#ffd23a"],
      [0.1, "#ffd23a"]
    ];
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.28)";
    ctx.shadowBlur = 16;
    ctx.fillStyle = "#efe6cf";
    ctx.beginPath(); ctx.arc(p.x, p.y, radiusPx * 1.08, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    rings.forEach(function (r) {
      ctx.fillStyle = r[1];
      ctx.beginPath(); ctx.arc(p.x, p.y, radiusPx * r[0], 0, Math.PI * 2); ctx.fill();
    });
    ctx.strokeStyle = "rgba(0,0,0,0.18)";
    ctx.lineWidth = 1;
    for (var i = 1; i <= 10; i++) {
      ctx.beginPath(); ctx.arc(p.x, p.y, radiusPx * (i / 10), 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }

  function drawTargets() {
    var list = G.targets.slice().sort(function (a, b) { return b.z - a.z; });
    list.forEach(function (t) {
      var pos = targetPos(t, G.time);
      drawHayBale(pos.x - pos.r * 1.85, 0.02, pos.z + 0.55, 1.05);
      drawHayBale(pos.x + pos.r * 1.85, 0.02, pos.z + 0.55, 1.05);
      var p = project(pos.x, pos.y, pos.z);
      var radiusPx = pos.r * p.s;
      drawStand(p, radiusPx);
      drawTargetFace(p, radiusPx);
    });
  }

  function drawBalloon(b) {
    var p = project(b.x, b.y, b.z);
    var r = b.r * p.s;
    ctx.fillStyle = "rgba(0,0,0,0.12)";
    ctx.beginPath(); ctx.ellipse(p.x + 3, p.y + r * 1.3, r * 0.45, r * 0.16, 0, 0, Math.PI * 2); ctx.fill();
    var g = ctx.createRadialGradient(p.x - r * 0.3, p.y - r * 0.35, r * 0.1, p.x, p.y, r);
    g.addColorStop(0, "#fff");
    g.addColorStop(0.18, b.color);
    g.addColorStop(1, shade(b.color, -30));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(p.x, p.y, r * 0.82, r, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = shade(b.color, -20);
    ctx.beginPath();
    ctx.moveTo(p.x - 4, p.y + r * 0.92);
    ctx.lineTo(p.x + 4, p.y + r * 0.92);
    ctx.lineTo(p.x, p.y + r * 1.12);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.7)";
    ctx.beginPath();
    ctx.moveTo(p.x, p.y + r * 1.12);
    ctx.quadraticCurveTo(p.x + 8, p.y + r * 1.6, p.x - 2, p.y + r * 2.1);
    ctx.stroke();
  }

  function shade(hex, amt) {
    var n = parseInt(hex.slice(1), 16);
    var r = clamp((n >> 16) + amt, 0, 255);
    var g = clamp(((n >> 8) & 255) + amt, 0, 255);
    var b = clamp((n & 255) + amt, 0, 255);
    return "rgb(" + r + "," + g + "," + b + ")";
  }

  function drawBalloons() {
    G.balloons.slice().sort(function (a, b) { return b.z - a.z; }).forEach(drawBalloon);
    G.pops.forEach(function (p) {
      var s = project(p.x, p.y, p.z);
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = 1 - p.age / 0.35;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(s.x, s.y, 10 + p.age * 80, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
    });
  }

  function drawStuck() {
    G.stuck.forEach(function (s) {
      var x = s.x, y = s.y;
      if (s.index >= 0 && G.targets[s.index]) {
        var pos = targetPos(G.targets[s.index], G.time);
        x = pos.x + (s.x - s.tx);
        y = pos.y + (s.y - s.ty);
      }
      var tip = project(x, y, s.z);
      var tail = project(x + 0.04, y + 0.02, Math.max(0.6, s.z - 2.4));
      ctx.strokeStyle = "rgba(40, 24, 10, 0.35)";
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(tail.x + 1, tail.y + 2);
      ctx.lineTo(tip.x + 1, tip.y + 2);
      ctx.stroke();
      ctx.strokeStyle = "#f3d48a";
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();
      ctx.fillStyle = "#f4f7fa";
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#e23b32";
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.lineTo(tail.x - 11, tail.y - 8);
      ctx.lineTo(tail.x + 2, tail.y - 1);
      ctx.fill();
      ctx.fillStyle = "#ffd23a";
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.lineTo(tail.x + 11, tail.y - 7);
      ctx.lineTo(tail.x - 1, tail.y + 2);
      ctx.fill();
    });
  }

  function drawArrow3d(x, y, z, vx, vy, vz, stuck) {
    var tip = project(x, y, z);
    var tailZ = Math.max(0.4, z - (stuck ? 1.8 : 0.7));
    var tail = project(x - vx * 0.02, y - vy * 0.02 + (stuck ? 0.12 : 0), tailZ);
    ctx.strokeStyle = "#f0d090";
    ctx.lineWidth = Math.max(stuck ? 4.5 : 2, tip.s * (stuck ? 0.06 : 0.025));
    ctx.beginPath();
    ctx.moveTo(tail.x, tail.y);
    ctx.lineTo(tip.x, tip.y);
    ctx.stroke();
    ctx.fillStyle = "#eef3f6";
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, stuck ? 4.2 : 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#e23b32";
    ctx.beginPath();
    ctx.moveTo(tail.x, tail.y);
    ctx.lineTo(tail.x - (stuck ? 16 : 7), tail.y - (stuck ? 10 : 5));
    ctx.lineTo(tail.x - 2, tail.y + 1);
    ctx.fill();
    ctx.fillStyle = "#ffd23a";
    ctx.beginPath();
    ctx.moveTo(tail.x, tail.y);
    ctx.lineTo(tail.x - (stuck ? 16 : 7), tail.y + (stuck ? 10 : 5));
    ctx.lineTo(tail.x - 2, tail.y - 1);
    ctx.fill();
  }

  function drawFlyingArrow() {
    if (!G.arrow) return;
    var a = G.arrow;
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    a.trail.forEach(function (t, i) {
      var p = project(t.x, t.y, t.z);
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
    drawArrow3d(a.x, a.y, a.z, a.vx, a.vy, a.vz, 0);
  }

  function drawGuide() {
    if (!G.pull || G.pull.power < 0.08) return;
    var pred = predict(G.pull);
    var d = currentDiff();
    ctx.save();
    ctx.strokeStyle = "rgba(255, 230, 120, 0.9)";
    ctx.lineWidth = 2 * d.guide;
    ctx.setLineDash([6, 7]);
    ctx.beginPath();
    pred.pts.forEach(function (pt, i) {
      var p = project(pt.x, pt.y, pt.z);
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    var end = pred.hit && pred.hit.target ? project(pred.end.x, pred.end.y, pred.end.z) : project(pred.end.x, pred.end.y, pred.end.z);
    var rad = 16 * d.guide;
    ctx.strokeStyle = pred.hit && pred.hit.type === "target" && pred.hit.score >= 9 ? "#ffd23a" : "#ffffff";
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(end.x, end.y, rad, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(end.x - rad - 6, end.y); ctx.lineTo(end.x - 4, end.y);
    ctx.moveTo(end.x + 4, end.y); ctx.lineTo(end.x + rad + 6, end.y);
    ctx.moveTo(end.x, end.y - rad - 6); ctx.lineTo(end.x, end.y - 4);
    ctx.moveTo(end.x, end.y + 4); ctx.lineTo(end.x, end.y + rad + 6);
    ctx.stroke();
    ctx.restore();

    var meterX = view.w - 28;
    var meterH = Math.min(180, view.h * 0.28);
    var meterY = view.h * 0.42;
    ctx.fillStyle = "rgba(10,28,20,0.55)";
    roundRect(meterX - 8, meterY, 16, meterH, 8); ctx.fill();
    ctx.fillStyle = G.pull.power > 0.85 ? "#ffd23a" : "#7be07a";
    var fill = meterH * G.pull.power;
    roundRect(meterX - 8, meterY + meterH - fill, 16, fill, 8); ctx.fill();
  }

  function drawBow() {
    var portrait = view.h >= view.w;
    var cx = view.w * 0.5;
    var cy = view.h * (portrait ? 0.86 : 0.84);
    var pull = G.pull ? G.pull.power : 0;
    var pullPx = pull * Math.min(view.w, view.h) * 0.12;
    var aimLean = G.pull ? clamp((G.pull.sx - G.pull.x) * 0.04, -18, 18) : 0;
    ctx.save();
    ctx.translate(cx + aimLean, cy);
    ctx.rotate(aimLean * 0.01);

    ctx.strokeStyle = "#6a3e22";
    ctx.lineWidth = 11;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-78, 54);
    ctx.quadraticCurveTo(-96, 0, -70, -78);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(78, 54);
    ctx.quadraticCurveTo(96, 0, 70, -78);
    ctx.stroke();
    ctx.strokeStyle = "#c9843a";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-78, 54);
    ctx.quadraticCurveTo(-96, 0, -70, -78);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(78, 54);
    ctx.quadraticCurveTo(96, 0, 70, -78);
    ctx.stroke();

    ctx.strokeStyle = "#f3efe4";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-70, -78);
    ctx.lineTo(0, 18 + pullPx);
    ctx.lineTo(70, -78);
    ctx.stroke();

    if (G.state === "aim" || G.pull) {
      ctx.strokeStyle = "#e0c080";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(0, 22 + pullPx);
      ctx.lineTo(0, -92);
      ctx.stroke();
      ctx.fillStyle = "#d7dee4";
      ctx.beginPath();
      ctx.moveTo(0, -104);
      ctx.lineTo(-6, -88);
      ctx.lineTo(6, -88);
      ctx.fill();
      ctx.fillStyle = "#e23b32";
      ctx.fillRect(-7, 8 + pullPx, 5, 12);
      ctx.fillStyle = "#ffd23a";
      ctx.fillRect(2, 8 + pullPx, 5, 12);
    }

    ctx.fillStyle = "#c68642";
    ctx.beginPath();
    ctx.ellipse(0, 28 + pullPx * 0.3, 16, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (G.pull && G.pull.id !== "pad") {
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.moveTo(G.pull.sx, G.pull.sy);
      ctx.lineTo(G.pull.x, G.pull.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(255,210,58,0.9)";
      ctx.beginPath(); ctx.arc(G.pull.x, G.pull.y, 10, 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawParticles() {
    G.particles.forEach(function (p) {
      ctx.globalAlpha = 1 - p.age / p.life;
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
    });
    ctx.globalAlpha = 1;
    G.floaters.forEach(function (f) {
      ctx.globalAlpha = 1 - f.age / f.life;
      ctx.fillStyle = f.color;
      ctx.font = "900 36px Trebuchet MS, sans-serif";
      ctx.textAlign = "center";
      ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.lineWidth = 4;
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillText(f.text, f.x, f.y);
    });
    ctx.globalAlpha = 1;
  }

  function drawScene() {
    ctx.save();
    if (G.shake) ctx.translate(rand(-G.shake, G.shake), rand(-G.shake, G.shake));
    drawSky();
    drawHills();
    drawTrees();
    drawGround();
    var d = currentDiff();
    drawHayBale(-3.4, 0.02, d.dist + 1.6, 1.2);
    drawHayBale(3.5, 0.02, d.dist + 2.3, 1.1);
    drawHayBale(-4.4, 0.02, 9.2, 1.35);
    drawHayBale(4.5, 0.02, 10.1, 1.25);
    if (G.mode !== "balloons") drawTargets();
    else {
      drawHayBale(-2.3, 0.02, d.dist, 1.15);
      drawHayBale(2.4, 0.02, d.dist + 1, 1.15);
    }
    drawBalloons();
    drawStuck();
    drawGuide();
    drawFlyingArrow();
    drawBow();
    drawParticles();
    if (G.flash > 0) {
      ctx.fillStyle = "rgba(255, 220, 90," + (G.flash * 0.35) + ")";
      ctx.fillRect(0, 0, view.w, view.h);
    }
    ctx.restore();
  }

  // Xbox and other controllers: hold A to draw, aim with the stick, let go to shoot.
  var dragWords = hint.textContent, padWait = false;
  PAD.onchange = function () { hint.textContent = PAD.on ? "Hold A to draw, aim with the stick, let go to shoot" : dragWords; if (!PAD.on && G.pull && G.pull.id === "pad") G.pull = null; };
  function padCurve(v) { return v * Math.pow(Math.abs(v), 0.7); }
  function padStep(dt) {
    if (!PAD.poll()) return;
    var h = PAD.hit;
    if (GOALS.pad(dt, PAD)) return;
    if (h.y) $("muteBtn").click();
    if (!over.hidden) { if (h.b) $("changeBtn").click(); else PAD.menu(over, dt, $("againBtn")); return; }
    if (!menu.hidden) { if (h.menu) startGame(); else PAD.menu(menu, dt, $("playBtn")); padWait = true; return; }
    PAD.play();
    if (h.menu || h.view) { $("menuBtn").click(); return; }
    var hold = PAD.h.a || PAD.h.rt;
    if (!hold) padWait = false;
    if (G.state !== "aim") { if (hold) padWait = true; return; }
    if (G.pull && G.pull.id !== "pad") return;               // a finger or mouse is aiming
    if (hold && !padWait && !G.pull) {
      G.pull = { id: "pad", sx: 0, sy: 0, x: 0, y: 0, power: 0.1, aimX: 0, aimY: 1.62 };
      sfx.draw(); hint.hidden = true;
    }
    if (!G.pull) return;
    var p = G.pull, sc = currentDiff().dist / 16;
    p.power = Math.min(1, p.power + dt * 1.15);
    p.aimX = clamp(p.aimX + (padCurve(PAD.lx || PAD.rx) * 2.1 + ((PAD.h.right ? 1 : 0) - (PAD.h.left ? 1 : 0)) * 0.55) * sc * dt, -4.2, 4.2);
    p.aimY = clamp(p.aimY - (padCurve(PAD.ly || PAD.ry) * 1.8 + ((PAD.h.down ? 1 : 0) - (PAD.h.up ? 1 : 0)) * 0.55) * sc * dt, 0.35, 3.4);
    p.sx = p.aimX * 110; p.x = 0;                             // leans the bow toward the aim
    if (h.b) { G.pull = null; padWait = true; }
    else if (!hold) { endPull({ pointerId: "pad" }); PAD.buzz(60, 0.5); }
  }

  function frame(ts) {
    if (!G.lastTs) G.lastTs = ts;
    var dt = Math.min(0.033, (ts - G.lastTs) / 1000);
    G.lastTs = ts;
    padStep(dt);
    if (G.playing) step(dt);
    else G.time += dt;
    drawScene();
    requestAnimationFrame(frame);
  }

  function bindChoices(root, attr, key) {
    root.addEventListener("click", function (e) {
      var btn = e.target.closest("button");
      if (!btn) return;
      G[key] = btn.getAttribute(attr);
      Array.prototype.forEach.call(root.querySelectorAll(".choice"), function (c) {
        c.classList.toggle("sel", c === btn);
      });
      persist();
      updateMenuBest();
    });
  }

  bindChoices($("modeChoices"), "data-mode", "mode");
  bindChoices($("diffChoices"), "data-diff", "diff");

  Array.prototype.forEach.call(document.querySelectorAll("#modeChoices .choice"), function (c) {
    c.classList.toggle("sel", c.getAttribute("data-mode") === G.mode);
  });
  Array.prototype.forEach.call(document.querySelectorAll("#diffChoices .choice"), function (c) {
    c.classList.toggle("sel", c.getAttribute("data-diff") === G.diff);
  });

  $("playBtn").addEventListener("click", startGame);
  $("againBtn").addEventListener("click", startGame);
  $("changeBtn").addEventListener("click", function () {
    over.hidden = true;
    menu.hidden = false;
    hud.hidden = true;
    G.playing = false;
    G.state = "menu";
    updateMenuBest();
  });
  $("menuBtn").addEventListener("click", function () {
    G.playing = false;
    G.state = "menu";
    hud.hidden = true;
    menu.hidden = false;
    over.hidden = true;
    banner.hidden = true;
    G.bannerT = 0;
    updateMenuBest();
  });
  $("muteBtn").addEventListener("click", function () {
    G.muted = !G.muted;
    persist();
    updateHud();
  });

  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", resize);

  window.CampArchery = {
    start: function (mode, diff) {
      if (mode) G.mode = mode;
      if (diff) G.diff = diff;
      startGame();
    },
    shoot: function (aimX, aimY, power) {
      if (!G.playing) startGame();
      G.pull = { sx: 0, sy: 0, x: 0, y: 0, power: power == null ? 0.8 : power, aimX: aimX || 0, aimY: aimY == null ? 1.55 : aimY };
      G.arrow = launchFromPull(G.pull);
      G.pull = null;
      G.state = "fly";
    },
    state: function () {
      return { mode: G.mode, diff: G.diff, score: G.score, arrows: G.arrows, playing: G.playing, state: G.state, best: getBest() };
    }
  };

  resize();
  updateMenuBest();
  updateHud();
  requestAnimationFrame(frame);
})();
