(function () {
  "use strict";

  var E = window.TaulaEngine;
  var SAVE_KEY = "taula-save-v1";
  var LEVELS = {
    easy: { name: "صنايعي", delta: 6 },
    mid: { name: "شاطر", delta: 12 },
    hard: { name: "أستاذ", delta: 20 }
  };
  var AR = "٠١٢٣٤٥٦٧٨٩";
  function ar(v) { return String(v).replace(/[0-9]/g, function (d) { return AR[+d]; }); }
  function $(s) { return document.querySelector(s); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ---------------- save ---------------- */
  var save = {
    rating: 1000, wins: 0, losses: 0, gammons: 0, streak: 0, best: 0, games: 0,
    level: "mid", game: null,
    dailyDate: "", dailyWon: false, dailyStreak: 0, dailyBest: 0, dailyPlays: 0
  };

  /* ---------------- daily challenge ---------------- */
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function todayKey() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function seedFor(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var dailyRng = null;
  function d6() { return 1 + Math.floor((dailyRng || Math.random)() * 6); }
  function loadSave() {
    try {
      var raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        for (var k in save) if (p[k] !== undefined) save[k] = p[k];
      }
    } catch (e) {}
  }
  function persist() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {}
  }

  /* ---------------- sound ---------------- */
  var actx = null;
  function ac() {
    if (!actx) {
      var C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      try { actx = new C(); } catch (e) { return null; }
    }
    if (actx.state === "suspended") { try { actx.resume(); } catch (e) {} }
    return actx;
  }
  function tone(f, dur, type, gain, delay) {
    var a = ac(); if (!a) return;
    var t0 = a.currentTime + (delay || 0);
    var o = a.createOscillator(), g = a.createGain();
    o.type = type || "sine"; o.frequency.setValueAtTime(f, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain || 0.09, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(a.destination); o.start(t0); o.stop(t0 + dur + 0.02);
  }
  function noise(dur, gain, freq) {
    var a = ac(); if (!a) return;
    var len = Math.floor(a.sampleRate * dur);
    var buf = a.createBuffer(1, len, a.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    var s = a.createBufferSource(); s.buffer = buf;
    var f = a.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = freq || 1800; f.Q.value = 0.9;
    var g = a.createGain(); g.gain.value = gain || 0.12;
    s.connect(f); f.connect(g); g.connect(a.destination); s.start();
  }
  function sDice() { noise(0.09, 0.13, 2100); noise(0.07, 0.1, 1500); tone(180, 0.05, "square", 0.04); }
  function sPlace() { noise(0.05, 0.09, 900); tone(320, 0.05, "triangle", 0.05); }
  function sHit() { noise(0.12, 0.18, 500); tone(120, 0.16, "sawtooth", 0.08); }
  function sWin() { [523, 659, 784, 1046].forEach(function (f, i) { tone(f, 0.2, "triangle", 0.09, i * 0.09); }); }
  function sLose() { [400, 330, 260].forEach(function (f, i) { tone(f, 0.24, "sawtooth", 0.07, i * 0.1); }); }
  function buzz(p) { if (navigator.vibrate) { try { navigator.vibrate(p); } catch (e) {} } }

  /* ---------------- game state ---------------- */
  var G = {
    st: null, seqs: [], chosen: [], sel: null, targets: null,
    phase: "idle", flyer: null, level: "mid", starter: "w", lastRoll: [], turnStart: null,
    daily: false, dailyDate: null, aiLevel: null, rollCount: 0
  };

  var cv = $("#cv"), ctx = cv.getContext("2d");
  var geo = {};
  var W = 0, H = 0, DPR = 1;

  function layout() {
    var wrap = document.querySelector(".boardwrap");
    var availW = wrap.clientWidth || 360;
    var availH = wrap.clientHeight || 420;
    var w = Math.min(availW, 430);
    var h = Math.min(availH, w * 1.52);
    if (h < w * 0.95) { h = Math.min(availH, w * 0.95); }
    W = Math.floor(w); H = Math.floor(h);
    DPR = Math.min(2, window.devicePixelRatio || 1);
    cv.style.width = W + "px";
    cv.style.height = H + "px";
    cv.width = Math.round(W * DPR);
    cv.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    var M = 7, trayW = Math.max(20, W * 0.062), barW = Math.max(18, W * 0.056);
    geo.M = M; geo.trayW = trayW; geo.barW = barW;
    geo.pw = (W - 2 * M - trayW - barW) / 12;
    geo.leftX = M;
    geo.barX = M + 6 * geo.pw;
    geo.rightX = geo.barX + barW;
    geo.trayX = geo.rightX + 6 * geo.pw;
    geo.pointH = H / 2 - M - 4;
    geo.r = Math.min(geo.pw * 0.4, 11);
  }

  function pointGeom(p) {
    var slot, x, top;
    if (p >= 1 && p <= 6) { slot = 6 - p; x = geo.rightX + slot * geo.pw; top = false; }
    else if (p >= 7 && p <= 12) { slot = 12 - p; x = geo.leftX + slot * geo.pw; top = false; }
    else if (p >= 13 && p <= 18) { slot = 18 - p; x = geo.leftX + slot * geo.pw; top = true; }
    else { slot = p - 19; x = geo.rightX + slot * geo.pw; top = true; }
    return { x: x, top: top, cx: x + geo.pw / 2 };
  }

  function checkerXY(p, idx, count) {
    var g = pointGeom(p);
    var r = geo.r;
    var step = r * 1.72;
    var maxStep = (geo.pointH - 2 * r - 6) / Math.max(1, Math.min(count, 5) - 1);
    if (count > 1 && step > maxStep) step = Math.max(r * 1.1, maxStep);
    var y = g.top ? (geo.M + r + 2 + idx * step) : (H - geo.M - r - 2 - idx * step);
    return { x: g.cx, y: y };
  }

  function barXY(side, idx, count) {
    var x = geo.barX + geo.barW / 2;
    var r = geo.r;
    var step = r * 1.7;
    var y = side === "w" ? (H - geo.M - r - 4 - idx * step) : (geo.M + r + 4 + idx * step);
    return { x: x, y: y };
  }

  /* ---------------- rendering ---------------- */
  function rr(x, y, w, h, rad) {
    ctx.beginPath();
    var r2 = Math.min(rad, w / 2, h / 2);
    ctx.moveTo(x + r2, y);
    ctx.arcTo(x + w, y, x + w, y + h, r2);
    ctx.arcTo(x + w, y + h, x, y + h, r2);
    ctx.arcTo(x, y + h, x, y, r2);
    ctx.arcTo(x, y, x + w, y, r2);
    ctx.closePath();
  }

  function drawBoard() {
    // frame
    var g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, "#3a2a1d");
    g.addColorStop(0.5, "#2a1f16");
    g.addColorStop(1, "#37271a");
    ctx.fillStyle = g;
    rr(0, 0, W, H, 14); ctx.fill();

    // playing field
    ctx.fillStyle = "#231a12";
    rr(geo.M - 2, geo.M - 2, W - 2 * geo.M + 4, H - 2 * geo.M + 4, 10); ctx.fill();

    // tray (off)
    ctx.fillStyle = "rgba(232,176,75,.07)";
    rr(geo.trayX, geo.M, geo.trayW, H - 2 * geo.M, 6); ctx.fill();
    ctx.strokeStyle = "rgba(232,176,75,.18)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(geo.trayX, H / 2); ctx.lineTo(geo.trayX + geo.trayW, H / 2); ctx.stroke();

    // bar
    ctx.fillStyle = "rgba(0,0,0,.34)";
    rr(geo.barX, geo.M, geo.barW, H - 2 * geo.M, 5); ctx.fill();
    ctx.strokeStyle = "rgba(232,176,75,.14)";
    ctx.beginPath(); ctx.moveTo(geo.barX, H / 2); ctx.lineTo(geo.barX + geo.barW, H / 2); ctx.stroke();

    // points
    for (var p = 1; p <= 24; p++) drawPoint(p);

    // off counts
    var offW = st().off.w, offB = st().off.b;
    drawOff(offW, "w");
    drawOff(offB, "b");
  }

  function drawPoint(p) {
    var g = pointGeom(p);
    var x0 = g.x + 1.5, x1 = g.x + geo.pw - 1.5;
    var yBase = g.top ? geo.M : H - geo.M;
    var yTip = g.top ? geo.M + geo.pointH : H - geo.M - geo.pointH;
    var isHome = (p <= 6) || (p >= 19);
    var light = (p % 2 === 1);
    ctx.beginPath();
    ctx.moveTo(x0, yBase);
    ctx.lineTo(x1, yBase);
    ctx.lineTo((x0 + x1) / 2, yTip);
    ctx.closePath();
    var col = light ? "#e3d4b6" : "#8a5636";
    if (isHome) col = light ? "#eadcc0" : "#9c5f3a";
    ctx.fillStyle = col;
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,.18)";
    ctx.lineWidth = 1;
    ctx.stroke();

    // highlight
    if (G.targets && G.targets[p]) {
      var cx = (x0 + x1) / 2;
      var y = g.top ? geo.M + geo.r + 7 : H - geo.M - geo.r - 7;
      var ph = (Math.sin(performance.now() / 240) + 1) / 2;
      ctx.beginPath(); ctx.arc(cx, y, geo.r * (0.85 + 0.18 * ph), 0, 6.2832);
      ctx.fillStyle = "rgba(232,176,75," + (0.45 + 0.25 * ph) + ")"; ctx.fill();
      ctx.beginPath(); ctx.arc(cx, y, geo.r * (1.2 + 0.2 * ph), 0, 6.2832);
      ctx.strokeStyle = "rgba(232,176,75," + (0.55 + 0.4 * ph) + ")"; ctx.lineWidth = 2; ctx.stroke();
    }
  }

  function drawOff(n, side) {
    if (!n) return;
    var r = geo.r * 0.72;
    var x = geo.trayX + geo.trayW / 2;
    var baseY = side === "w" ? H - geo.M - r - 2 : geo.M + r + 2;
    var dir = side === "w" ? -1 : 1;
    for (var i = 0; i < Math.min(n, 6); i++) {
      drawCheckerShape(x, baseY + dir * i * (r * 1.5), r, side);
    }
    if (n > 6) {
      ctx.fillStyle = "#e8b04b";
      ctx.font = "bold " + Math.round(r * 1.6) + "px system-ui,sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(ar(n), x, baseY + dir * 6 * (r * 1.5));
    }
  }

  function drawCheckerShape(x, y, r, side, highlight) {
    ctx.beginPath(); ctx.arc(x, y + 1.5, r, 0, 6.2832);
    ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.fill();
    var g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.2, x, y, r);
    if (side === "w") {
      g.addColorStop(0, "#fffdf6"); g.addColorStop(0.7, "#efe4cd"); g.addColorStop(1, "#cdbfa3");
    } else {
      g.addColorStop(0, "#5b4534"); g.addColorStop(0.7, "#33261c"); g.addColorStop(1, "#1a120c");
    }
    ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832);
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = side === "w" ? "rgba(90,70,45,.55)" : "rgba(232,176,75,.35)";
    ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, r * 0.58, 0, 6.2832);
    ctx.strokeStyle = side === "w" ? "rgba(120,95,60,.28)" : "rgba(232,176,75,.16)";
    ctx.stroke();
    if (highlight) {
      ctx.beginPath(); ctx.arc(x, y, r + 3, 0, 6.2832);
      ctx.strokeStyle = "#e8b04b"; ctx.lineWidth = 2.4; ctx.stroke();
    }
  }

  function drawCheckers() {
    var s = st();
    for (var p = 1; p <= 24; p++) {
      var n = s.points[p];
      var side = n > 0 ? "w" : "b";
      var count = Math.abs(n);
      for (var i = 0; i < Math.min(count, 5); i++) {
        var pos = checkerXY(p, i, count);
        var hl = (G.sel === p && i === Math.min(count, 5) - 1);
        drawCheckerShape(pos.x, pos.y, geo.r, side, hl);
      }
      if (count > 5) {
        var last = checkerXY(p, 4, count);
        ctx.beginPath(); ctx.arc(last.x, last.y, geo.r * 0.8, 0, 6.2832);
        ctx.fillStyle = side === "w" ? "#efe4cd" : "#33261c"; ctx.fill();
        ctx.fillStyle = side === "w" ? "#33261c" : "#f4ecdd";
        ctx.font = "bold " + Math.round(geo.r * 1.05) + "px system-ui,sans-serif";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(ar(count), last.x, last.y + 0.5);
      }
    }
    // bar
    for (var i2 = 0; i2 < s.bar.w; i2++) {
      var bw = barXY("w", i2, s.bar.w);
      drawCheckerShape(bw.x, bw.y, geo.r, "w", G.sel === 25);
    }
    for (var i3 = 0; i3 < s.bar.b; i3++) {
      var bb = barXY("b", i3, s.bar.b);
      drawCheckerShape(bb.x, bb.y, geo.r, "b", false);
    }
  }

  function drawFlyer() {
    var f = G.flyer;
    if (!f) return;
    var t = clamp((performance.now() - f.t0) / f.dur, 0, 1);
    var ease = 1 - Math.pow(1 - t, 2.2);
    var x = f.x0 + (f.x1 - f.x0) * ease;
    var y = f.y0 + (f.y1 - f.y0) * ease - Math.sin(Math.PI * t) * 16;
    drawCheckerShape(x, y, geo.r, f.side, false);
    if (t >= 1) G.flyer = null;
  }

  var animRaf = 0;
  function animate() {
    if (!animRaf) animRaf = requestAnimationFrame(tickAnim);
  }
  function tickAnim() {
    animRaf = 0;
    render();
    if (G.flyer || G.targets) animRaf = requestAnimationFrame(tickAnim);
  }
  function render() {
    if (!st()) return;
    ctx.clearRect(0, 0, W, H);
    drawBoard();
    drawCheckers();
    drawFlyer();
  }

  function st() { return G.st; }

  /* ---------------- dice ui ---------------- */
  var PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  function usedDice() {
    var dice = G.st.dice, used = new Array(dice.length).fill(false);
    if (!dice.length) return used;
    var doubles = dice.length === 4;
    if (doubles) { for (var i = 0; i < Math.min(G.chosen.length, 4); i++) used[i] = true; return used; }
    var pool = dice.map(function (d, i) { return { d: d, i: i }; });
    for (var k = 0; k < G.chosen.length; k++) {
      var m = G.chosen[k];
      var dist = m.from === 25 ? (25 - m.to) : (m.to === 0 ? m.from : m.from - m.to);
      for (var j = 0; j < pool.length; j++) {
        if (!used[pool[j].i] && pool[j].d === dist) { used[pool[j].i] = true; break; }
      }
    }
    return used;
  }
  function renderDice() {
    var el = $("#dice");
    var dice = G.st && G.st.dice ? G.st.dice : [];
    if (!dice.length) { el.innerHTML = '<span class="hint">الزهر مستني</span>'; return; }
    var used = usedDice();
    el.innerHTML = dice.map(function (d, i) {
      var cells = "";
      for (var c = 0; c < 9; c++) cells += '<i class="' + (PIPS[d].indexOf(c) >= 0 ? "on" : "") + '"></i>';
      return '<div class="die ' + (used[i] ? "used " : "") + (G.freshRoll ? "rolling" : "") + '">' + cells + "</div>";
    }).join("");
    G.freshRoll = false;
  }

  /* ---------------- status ---------------- */
  function setStatus(html) { $("#status").innerHTML = html; }
  function ratingUI() {
    $("#ratingV").textContent = G.daily ? ar(save.dailyStreak) : ar(save.rating);
    $("#levelV").textContent = G.daily ? "تحدي اليوم" : LEVELS[save.level].name;
  }

  /* ---------------- flow ---------------- */
  function rollDice() {
    var a = d6(), b = d6();
    G.rollCount++;
    return a === b ? [a, a, a, a] : [a, b];
  }

  function beginTurn() {
    var s = st();
    s.dice = [];
    s.rolled = false;
    G.chosen = [];
    G.seqs = [];
    G.sel = null;
    G.targets = null;
    renderDice();
    if (s.turn === "w") {
      G.phase = "player";
      $("#rollBtn").disabled = false;
      setStatus("دورك — <b>ارمي الزهر</b>");
    } else {
      G.phase = "ai";
      $("#rollBtn").disabled = true;
      setStatus("دور الخصم…");
      setTimeout(aiPlay, 520);
    }
    render();
  }

  function playerRoll() {
    if (G.phase !== "player" || !st()) return;
    if (st().dice.length) return;
    var s = st();
    s.dice = rollDice();
    s.rolled = true;
    G.freshRoll = true;
    G.turnStart = E.clone(s);
    G.seqs = E.legalTurns(s);
    G.chosen = [];
    G.sel = null;
    G.targets = null;
    sDice();
    buzz(10);
    renderDice();
    render();
    if (!G.seqs.length) {
      setStatus("مفيش نقل بالزهر ده");
      setTimeout(endTurn, 900);
      return;
    }
    $("#rollBtn").disabled = true;
    setStatus("اختار حجرك وحرّكه");
    autoIfForced();
  }

  function movesFrom(src) {
    var out = [];
    for (var i = 0; i < G.seqs.length; i++) {
      var m = G.seqs[i].moves[G.chosen.length];
      if (m && m.from === src) out.push(m);
    }
    return out;
  }

  function prefixOk(seq) {
    for (var i = 0; i < G.chosen.length; i++) {
      var a = seq.moves[i], b = G.chosen[i];
      if (!a || a.from !== b.from || a.to !== b.to) return false;
    }
    return true;
  }

  function selectSource(src) {
    var ms = movesFrom(src);
    if (!ms.length) return false;
    G.sel = src;
    G.targets = {};
    for (var i = 0; i < ms.length; i++) G.targets[ms[i].to === 0 ? "off" : ms[i].to] = true;
    animate();
    return true;
  }

  function playMove(from, to) {
    var s = st();
    var move = { from: from, to: to };
    // flyer start position
    var startPos = from === 25 ? barXY("w", 0, 1) : checkerXY(from, Math.abs(s.points[from]) - 1, Math.abs(s.points[from]));
    var endPos = to === 0 ? { x: geo.trayX + geo.trayW / 2, y: H - geo.M - geo.r - 4 } : checkerXY(to, 0, 1);

    var before = JSON.stringify([s.points, s.bar, s.off]);
    var hit = false;
    if (to !== 0 && s.points[to] === -1) hit = true;

    G.st = E.applyTurn(s, { moves: [move] });
    G.chosen.push(move);
    G.seqs = G.seqs.filter(prefixOk);
    G.sel = null;
    G.targets = null;

    G.flyer = { x0: startPos.x, y0: startPos.y, x1: endPos.x, y1: endPos.y, t0: performance.now(), dur: 170, side: "w" };
    animate();
    renderDice();
    updateUndo();
    if (hit) { sHit(); buzz([12, 30, 12]); setStatus("أكلتلك واحدة 🎯"); }
    else { sPlace(); buzz(6); }

    var over = E.gameOver(G.st);
    if (over) { setTimeout(function () { finish(over); }, 320); return; }

    if (!G.seqs.length) { setTimeout(endTurn, 240); return; }
    if (G.seqs.length && G.seqs[0].moves.length === G.chosen.length) { setTimeout(endTurn, 240); return; }
    setTimeout(autoIfForced, 200);
  }

  function autoIfForced() {
    if (G.phase !== "player") return;
    if (!G.seqs.length) return;
    var first = G.seqs[0].moves[G.chosen.length];
    if (!first) { endTurn(); return; }
    var allSame = G.seqs.every(function (s) {
      var m = s.moves[G.chosen.length];
      return m && m.from === first.from && m.to === first.to;
    });
    if (allSame) {
      G.sel = first.from;
      G.targets = {};
      G.targets[first.to === 0 ? "off" : first.to] = true;
      render();
      setTimeout(function () { playMove(first.from, first.to); }, 210);
    }
  }

  function endTurn() {
    G.st = E.nextTurn(G.st);
    G.chosen = [];
    G.turnStart = null;
    updateUndo(); G.seqs = []; G.sel = null; G.targets = null;
    save.game = { st: G.st, starter: G.starter, daily: G.daily, date: G.dailyDate, rolls: G.rollCount };
    persist();
    beginTurn();
  }

  /* ---------------- AI ---------------- */
  function aiPlay() {
    if (!st() || st().turn !== "b") return;
    var s = st();
    s.dice = rollDice();
    s.rolled = true;
    G.freshRoll = true;
    G.chosen = [];
    renderDice();
    var seqs = E.legalTurns(s);
    if (!seqs.length) {
      setStatus("مقفولة — الخصم مش عارف ينقل");
      setTimeout(endTurn, 800);
      return;
    }
    var pick = E.chooseTurn(s, G.aiLevel || save.level) || seqs[0];
    setStatus("الخصم بيلعب…");
    var i = 0;
    function step() {
      if (i >= pick.moves.length) { setTimeout(endTurn, 220); return; }
      var m = pick.moves[i];
      var startPos = m.from === 25 ? barXY("b", 0, 1) : checkerXY(m.from, Math.abs(s.points[m.from]) - 1, Math.abs(s.points[m.from]));
      var endPos = m.to === 0 ? { x: geo.trayX + geo.trayW / 2, y: geo.M + geo.r + 4 } : checkerXY(m.to, 0, 1);
      var hit = (m.to !== 0 && s.points[m.to] === 1);
      G.st = E.applyTurn(s, { moves: [m] });
      s = G.st;
      G.chosen.push(m);
      G.flyer = { x0: startPos.x, y0: startPos.y, x1: endPos.x, y1: endPos.y, t0: performance.now(), dur: 190, side: "b" };
      animate();
      renderDice();
      if (hit) { sHit(); buzz([12, 30, 12]); setStatus("الخصم أكل واحدة"); }
      else sPlace();
      i++;
      var over = E.gameOver(G.st);
      if (over) { setTimeout(function () { finish(over); }, 320); return; }
      setTimeout(step, 320);
    }
    setTimeout(step, 260);
  }

  /* ---------------- finish ---------------- */
  function finish(over) {
    G.phase = "over";
    G.turnStart = null;
    G.chosen = [];
    updateUndo();
    $("#rollBtn").disabled = true;
    var win = over.winner === "w";
    var mult = over.type === "gammon" ? 2 : over.type === "backgammon" ? 3 : 1;
    var delta = LEVELS[save.level].delta * mult;
    if (G.daily) {
      save.dailyPlays = (save.dailyPlays || 0) + 1;
      save.dailyStreak = win ? (save.dailyStreak || 0) + 1 : 0;
      if (save.dailyStreak > (save.dailyBest || 0)) save.dailyBest = save.dailyStreak;
      save.dailyDate = G.dailyDate;
      save.dailyWon = win;
      save.games++;
      save.game = null;
      persist();
      ratingUI();
      $("#endKicker").textContent = "تحدي اليوم";
      $("#endTitle").textContent = win ? "كسبت التحدي" : "خسرت التحدي";
      var dd = $("#endDelta");
      dd.textContent = ar(save.dailyStreak) + " يوم";
      dd.className = "delta" + (win ? "" : " neg");
      $("#endSub").textContent = win
        ? "سلسلة " + ar(save.dailyStreak) + " يوم ورا بعض · تعالى تاني بكرة"
        : "السلسلة رجعت صفر · بكرة زهر جديد";
      $("#againBtn").hidden = true;
      $("#changeBtn").textContent = "تمام";
      $("#ovEnd").hidden = false;
      if (win) { sWin(); buzz([20, 40, 20]); } else { sLose(); buzz(80); }
      return;
    }
    if (win) {
      save.rating += delta;
      save.wins++;
      save.streak++;
      if (save.streak > save.best) save.best = save.streak;
      if (over.type !== "single") save.gammons++;
    } else {
      save.rating = Math.max(100, save.rating - delta);
      save.losses++;
      save.streak = 0;
    }
    save.games++;
    save.game = null;
    persist();
    ratingUI();

    $("#endKicker").textContent = over.type === "backgammon" ? "باك‑جيم" : over.type === "gammon" ? "جيم" : "خلصت";
    $("#endTitle").textContent = win ? "كسبت" : "خسرت";
    var d = $("#endDelta");
    d.textContent = (win ? "+" : "−") + ar(delta);
    d.className = "delta" + (win ? "" : " neg");
    $("#endSub").textContent = "تقييمك بقى " + ar(save.rating) + " · فوز " + ar(save.wins) + " / خسارة " + ar(save.losses);
    $("#ovEnd").hidden = false;
    if (win) { sWin(); buzz([20, 40, 20]); } else { sLose(); buzz(80); }
  }

  /* ---------------- input ---------------- */
  function pointAt(x, y) {
    if (x >= geo.trayX) return { tray: true };
    if (x >= geo.barX && x < geo.barX + geo.barW) return { bar: true };
    var top = y < H / 2;
    var left = x < geo.barX;
    var slot = Math.floor(((left ? x - geo.leftX : x - geo.rightX)) / geo.pw);
    slot = clamp(slot, 0, 5);
    var p;
    if (!top && !left) p = 6 - slot;
    else if (!top && left) p = 12 - slot;
    else if (top && left) p = 18 - slot;
    else p = 19 + slot;
    return { p: p };
  }

  function onTap(x, y) {
    if (G.phase !== "player" || !G.seqs.length) return;
    var hit = pointAt(x, y);
    if (hit.tray) {
      if (G.targets && G.targets.off) playMove(G.sel, 0);
      return;
    }
    if (hit.bar) {
      if (st().bar.w > 0 && !selectSource(25)) setStatus("مفيش مكان في البيت");
      return;
    }
    var p = hit.p;
    if (G.sel !== null && G.targets && G.targets[p]) { playMove(G.sel, p); return; }
    var n = st().points[p];
    if (n > 0) {
      if (!selectSource(p)) setStatus("الحجر ده مش بيتحرك بالزهر ده");
    } else {
      setStatus("اختار حجر من بتوعك");
    }
  }

  cv.addEventListener("pointerdown", function (e) {
    var rect = cv.getBoundingClientRect();
    var x = e.clientX - rect.left, y = e.clientY - rect.top;
    onTap(x, y);
  });

  /* ---------------- buttons ---------------- */
  $("#rollBtn").addEventListener("click", function () { ac(); playerRoll(); });
  $("#levelBtn").addEventListener("click", function () {
    if (G.phase === "player" || G.phase === "ai") { setStatus("خلص اللعبة الأول"); return; }
    openStart();
  });
  $("#startBtn").addEventListener("click", function () {
    ac();
    save.game = null;
    persist();
    G.daily = false; G.dailyDate = null; G.aiLevel = null; dailyRng = null;
    newGame();
  });
  $("#dailyBtn").addEventListener("click", function () {
    ac();
    if (save.game && save.game.daily && save.game.date === todayKey()) { restore(); return; }
    if (save.dailyDate === todayKey()) return;
    startDaily();
  });
  $("#resumeBtn").addEventListener("click", function () {
    ac();
    restore();
  });
  $("#againBtn").addEventListener("click", function () { $("#ovEnd").hidden = true; newGame(); });
  $("#changeBtn").addEventListener("click", function () { $("#ovEnd").hidden = true; openStart(); });
  $("#statsBtn").addEventListener("click", function () { openStats(); });
  $("#closeStats").addEventListener("click", function () { $("#ovStats").hidden = true; });
  $("#undoBtn").addEventListener("click", function () {
    if (G.phase !== "player" || !G.chosen.length || !G.turnStart) return;
    G.chosen.pop();
    G.st = replayTurn(G.turnStart, G.chosen);
    G.seqs = E.legalTurns(G.st).filter(function (seq) { return prefixOk(seq); });
    G.sel = null; G.targets = null;
    render(); renderDice(); updateUndo();
  });

  function replayTurn(base, moves) {
    var out = E.clone(base);
    for (var i = 0; i < moves.length; i++) out = E.applyTurn(out, { moves: [moves[i]] });
    out.dice = base.dice.slice();
    out.turn = base.turn;
    return out;
  }

  function updateUndo() {
    var b = $("#undoBtn");
    if (!b) return;
    b.hidden = !(G.phase === "player" && G.chosen.length > 0);
  }

  /* ---------------- panels ---------------- */
  function startDaily() {
    G.daily = true;
    G.dailyDate = todayKey();
    G.aiLevel = "mid";
    G.rollCount = 0;
    dailyRng = mulberry32(seedFor("taula-daily-" + G.dailyDate));
    save.game = null;
    persist();
    newGame("w");
  }

  function dailyUI() {
    var btn = $("#dailyBtn"), sub = $("#dailySub");
    if (!btn || !sub) return;
    var today = todayKey();
    var resuming = !!(save.game && save.game.daily && save.game.date === today);
    var played = save.dailyDate === today;
    if (resuming) {
      btn.disabled = false;
      sub.textContent = "فاضل تكمّل اللي بدأته النهارده";
    } else if (played) {
      btn.disabled = true;
      sub.textContent = (save.dailyWon ? "كسبت تحدي النهارده" : "خسرت تحدي النهارده") +
        " · سلسلة " + ar(save.dailyStreak) + " يوم";
    } else {
      btn.disabled = false;
      sub.textContent = "نفس الزهر لكل الناس النهارده · سلسلة " + ar(save.dailyStreak) + " يوم";
    }
  }

  function openStart() {
    $("#ovStart").hidden = false;
    dailyUI();
    $("#resumeBtn").hidden = !save.game || !!save.game.daily;
    var bs = document.querySelectorAll("#levels button");
    bs.forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-lvl") === save.level));
    });
    ratingUI();
  }
  function openStats() {
    var s = save;
    $("#statsBody").innerHTML =
      '<div><b>' + ar(s.rating) + "</b><span>تقييم</span></div>" +
      '<div><b>' + ar(s.best) + "</b><span>أطول سلسلة</span></div>" +
      '<div><b>' + ar(s.wins) + "</b><span>فوز</span></div>" +
      '<div><b>' + ar(s.losses) + "</b><span>خسارة</span></div>" +
      '<div><b>' + ar(s.gammons) + "</b><span>جيم</span></div>" +
      '<div><b>' + ar(s.streak) + "</b><span>سلسلة حالية</span></div>" +
      '<div><b>' + ar(s.dailyStreak) + "</b><span>سلسلة التحدي</span></div>" +
      '<div><b>' + ar(s.dailyBest) + "</b><span>أحسن تحدي</span></div>";
    $("#ovStats").hidden = false;
  }
  document.querySelectorAll("#levels button").forEach(function (b) {
    b.addEventListener("click", function () {
      save.level = b.getAttribute("data-lvl");
      persist();
      document.querySelectorAll("#levels button").forEach(function (x) {
        x.setAttribute("aria-pressed", String(x === b));
      });
      ratingUI();
      tone(600, 0.06, "triangle", 0.05);
    });
  });

  /* ---------------- boot ---------------- */
  function newGame(forceTurn) {
    var turn = forceTurn || (save.games % 2 === 0 ? "w" : "b");
    G.rollCount = 0;
    $("#againBtn").hidden = false;
    $("#changeBtn").textContent = "غيّر المستوى";
    G.st = E.newGame(turn);
    G.chosen = []; G.seqs = []; G.sel = null; G.targets = null;
    $("#ovStart").hidden = true;
    $("#ovEnd").hidden = true;
    ratingUI();
    beginTurn();
  }

  function restore() {
    var g = save.game;
    if (!g || !g.st) { newGame(); return; }
    if (g.daily && g.date === todayKey()) {
      G.daily = true; G.dailyDate = g.date; G.aiLevel = "mid";
      dailyRng = mulberry32(seedFor("taula-daily-" + g.date));
      var skip = (g.rolls || 0) * 2;
      for (var k = 0; k < skip; k++) dailyRng();
      G.rollCount = g.rolls || 0;
    } else {
      G.daily = false; G.dailyDate = null; G.aiLevel = null; dailyRng = null;
    }
    G.st = g.st;
    G.st.dice = [];
    G.st.rolled = false;
    $("#ovStart").hidden = true;
    $("#ovEnd").hidden = true;
    ratingUI();
    beginTurn();
  }

  function boot() {
    loadSave();
    ratingUI();
    layout();
    G.st = E.newGame("w");
    render();
    openStart();
  }
  window.addEventListener("resize", function () {
    layout();
    render();
  });
  window.addEventListener("orientationchange", function () {
    setTimeout(function () { layout(); render(); }, 240);
  });
  boot();
})();
