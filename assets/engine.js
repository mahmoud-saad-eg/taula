/* طاولة — backgammon rules engine
   Points 1..24. In the canonical view, the side to move is "me":
   points[i] > 0 = my checkers, < 0 = opponent checkers.
   I move 24 -> 1 and bear off from 1..6; opponent moves 1 -> 24. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TaulaEngine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var START = [0, -2, 0, 0, 0, 0, 5, 0, 3, 0, 0, 0, -5, 5, 0, 0, 0, -3, 0, -5, 0, 0, 0, 0, 2];
  // index 1..24 : negative = black (moves 1->24), positive = white (moves 24->1)

  function newGame(turn) {
    return {
      points: START.slice(),
      bar: { w: 0, b: 0 },
      off: { w: 0, b: 0 },
      turn: turn || "w",
      dice: [],
      rolled: false
    };
  }

  function clone(st) {
    return {
      points: st.points.slice(),
      bar: { w: st.bar.w, b: st.bar.b },
      off: { w: st.off.w, b: st.off.b },
      turn: st.turn,
      dice: st.dice.slice(),
      rolled: st.rolled
    };
  }

  /* canonical view for the side to move */
  function view(st, side) {
    var me = side || st.turn;
    var v = { points: new Array(25).fill(0), bar: 0, barOpp: 0, off: 0, offOpp: 0 };
    for (var i = 1; i <= 24; i++) {
      var n = st.points[i];
      if (me === "w") v.points[i] = n;
      else v.points[25 - i] = -n;
    }
    v.bar = st.bar[me];
    v.barOpp = st.bar[me === "w" ? "b" : "w"];
    v.off = st.off[me];
    v.offOpp = st.off[me === "w" ? "b" : "w"];
    return v;
  }

  function toReal(me, from, to) {
    if (me === "w") return { from: from, to: to };
    return { from: from === 25 ? 25 : 25 - from, to: to === 0 ? 0 : 25 - to };
  }

  function allHome(v) {
    if (v.bar > 0) return false;
    for (var i = 7; i <= 24; i++) if (v.points[i] > 0) return false;
    return true;
  }
  function highestHome(v) {
    for (var i = 6; i >= 1; i--) if (v.points[i] > 0) return i;
    return 0;
  }

  function movesForDie(v, d) {
    var out = [];
    if (v.bar > 0) {
      var t = 25 - d;
      if (v.points[t] >= -1) out.push({ from: 25, to: t });
      return out;
    }
    var home = allHome(v);
    var top = home ? highestHome(v) : 0;
    for (var p = 1; p <= 24; p++) {
      if (v.points[p] <= 0) continue;
      var q = p - d;
      if (q >= 1) {
        if (v.points[q] >= -1) out.push({ from: p, to: q });
      } else if (home) {
        if (q === 0) out.push({ from: p, to: 0 });
        else if (p === top) out.push({ from: p, to: 0 });
      }
    }
    return out;
  }

  function applyMoveToView(v, m) {
    if (m.from === 25) v.bar--;
    else v.points[m.from]--;
    if (m.to === 0) { v.off++; return; }
    if (v.points[m.to] === -1) { v.points[m.to] = 0; v.barOpp++; }
    v.points[m.to]++;
  }

  function key(v) {
    return v.points.join(",") + "|" + v.bar + "|" + v.barOpp + "|" + v.off + "|" + v.offOpp;
  }

  /* every legal sequence for the current dice, keeping only the best (most dice used) */
  function legalTurns(st) {
    var side = st.turn;
    var v0 = view(st, side);
    var dice = st.dice;
    if (!dice.length) return [];
    var found = [];
    var seen = {};

    function rec(v, used, moves, depth) {
      var moved = false;
      for (var i = 0; i < dice.length; i++) {
        if (used[i]) continue;
        var d = dice[i];
        var ms = movesForDie(v, d);
        for (var j = 0; j < ms.length; j++) {
          moved = true;
          var nv = { points: v.points.slice(), bar: v.bar, barOpp: v.barOpp, off: v.off, offOpp: v.offOpp };
          applyMoveToView(nv, ms[j]);
          var nu = used.slice(); nu[i] = true;
          rec(nv, nu, moves.concat([ms[j]]), depth + 1);
        }
      }
      if (!moved || moves.length === dice.length) {
        var k = key(v) + "#" + moves.length;
        if (!seen[k]) { seen[k] = 1; found.push({ moves: moves, view: v, count: moves.length }); }
      }
    }
    rec(v0, new Array(dice.length).fill(false), [], 0);

    var best = 0;
    for (var a = 0; a < found.length; a++) if (found[a].count > best) best = found[a].count;
    var out = found.filter(function (f) { return f.count === best; });

    // if only one of two different dice can be played, the higher one must be played
    if (best === 1 && dice.length === 2 && dice[0] !== dice[1]) {
      var hi = Math.max(dice[0], dice[1]);
      var onlyHigh = out.filter(function (f) {
        var mv = f.moves[0];
        var dist = mv.from === 25 ? (25 - mv.to) : (mv.to === 0 ? mv.from : mv.from - mv.to);
        return dist === hi;
      });
      if (onlyHigh.length) out = onlyHigh;
    }

    return out.map(function (f) {
      return {
        moves: f.moves.map(function (m) { return toReal(side, m.from, m.to); }),
        count: f.count
      };
    });
  }

  /* apply a sequence of real moves for the current side */
  function applyTurn(st, turn) {
    var s = clone(st);
    var side = s.turn;
    for (var i = 0; i < turn.moves.length; i++) {
      var m = turn.moves[i];
      var from = m.from, to = m.to;
      if (from === 25) {
        s.bar[side]--;
      } else {
        s.points[from] -= (side === "w" ? 1 : -1);
      }
      if (to === 0) {
        s.off[side]++;
      } else {
        var v = s.points[to];
        if (side === "w") {
          if (v === -1) { s.points[to] = 0; s.bar.b++; }
          s.points[to]++;
        } else {
          if (v === 1) { s.points[to] = 0; s.bar.w++; }
          s.points[to]--;
        }
      }
    }
    return s;
  }

  function other(side) { return side === "w" ? "b" : "w"; }

  function nextTurn(st) {
    var s = clone(st);
    s.turn = other(s.turn);
    s.dice = [];
    s.rolled = false;
    return s;
  }

  function pipCount(st, side) {
    var v = view(st, side);
    var pips = 0;
    for (var i = 1; i <= 24; i++) if (v.points[i] > 0) pips += v.points[i] * i;
    pips += v.bar * 25;
    return pips;
  }

  function gameOver(st) {
    if (st.off.w >= 15) {
      var bg = st.off.b === 0 && (st.bar.b > 0 || inHome(st, "b"));
      return { winner: "w", type: st.off.b > 0 ? "single" : (bg ? "backgammon" : "gammon") };
    }
    if (st.off.b >= 15) {
      var bg2 = st.off.w === 0 && (st.bar.w > 0 || inHome(st, "w"));
      return { winner: "b", type: st.off.w > 0 ? "single" : (bg2 ? "backgammon" : "gammon") };
    }
    return null;
  }

  /* is the side's checkers inside its own home board (or on the bar)? */
  function inHome(st, side) {
    var v = view(st, side);
    for (var i = 7; i <= 24; i++) if (v.points[i] > 0) return false;
    return true;
  }

  /* ---------------- evaluation (from the side to move's point of view) ---------------- */
  function evaluate(st) {
    var v = view(st, st.turn);
    var score = 0;
    var i, n;

    // race: pip count
    var myPips = 0, opPips = 0;
    for (i = 1; i <= 24; i++) {
      n = v.points[i];
      if (n > 0) myPips += n * i;
      else if (n < 0) opPips += -n * i;
    }
    myPips += v.bar * 25;
    opPips += v.barOpp * 25;
    score += (opPips - myPips) * 0.55;

    // borne off
    score += v.off * 26 - v.offOpp * 26;

    // on the bar: mine is bad, theirs is good
    score -= v.bar * 34;
    score += v.barOpp * 34;

    // blots: exposed checkers are risky, less so deep in my home board
    for (i = 1; i <= 24; i++) {
      n = v.points[i];
      if (n === 1) score -= (i > 6 ? 13 : 4);
      else if (n === -1) score += (i < 19 ? 12 : 4);
      // points made (blocks)
      if (n >= 2) score += (i <= 6 ? 7 : i <= 12 ? 3 : 1);
      if (n <= -2) score -= (i >= 19 ? 7 : i >= 13 ? 3 : 1);
    }

    // spares / stack penalty
    for (i = 1; i <= 24; i++) {
      n = Math.abs(v.points[i]);
      if (n > 4) score -= (n - 4) * 2.2 * (v.points[i] > 0 ? 1 : -1) * -1;
    }
    return score;
  }

  function bestTurn(st, turns) {
    var best = null, bestScore = -Infinity;
    for (var i = 0; i < turns.length; i++) {
      var nst = applyTurn(st, turns[i]);
      nst.turn = other(st.turn);
      var s = evaluate(nst);
      if (s > bestScore) { bestScore = s; best = turns[i]; }
    }
    return best;
  }

  /* 1-ply: my candidate, then the opponent's best reply averaged over the 21 rolls */
  function replyScore(st, turn, replies) {
    var nst = applyTurn(st, turn);
    nst.turn = other(st.turn);
    var total = 0, n = 0;
    for (var a = 1; a <= 6; a++) {
      for (var b = a; b <= 6; b++) {
        var t = clone(nst);
        t.dice = a === b ? [a, a, a, a] : [a, b];
        t.rolled = true;
        var turns = legalTurns(t);
        var worst = Infinity;
        for (var k = 0; k < turns.length; k++) {
          var after = applyTurn(t, turns[k]);
          after.turn = other(t.turn);
          var sc = evaluate(after);
          if (sc < worst) worst = sc;
        }
        if (!turns.length) { var w2 = evaluate(nst); worst = w2; }
        total += worst; n++;
      }
    }
    return total / n;
  }

  function chooseTurn(st, level) {
    var turns = legalTurns(st);
    if (!turns.length) return null;
    if (turns.length === 1) return turns[0];
    var lvl = level || "mid";
    if (lvl === "easy") {
      // mostly decent, sometimes careless
      var scored = turns.map(function (t) {
        var n = applyTurn(st, t); n.turn = other(st.turn);
        return { t: t, s: evaluate(n) + (Math.random() - 0.5) * 60 };
      });
      scored.sort(function (a, b) { return b.s - a.s; });
      var pick = Math.floor(Math.random() * Math.min(3, scored.length));
      return scored[pick].t;
    }
    if (lvl === "hard") {
      var top = turns.map(function (t) {
        var n = applyTurn(st, t); n.turn = other(st.turn);
        return { t: t, s: evaluate(n) };
      }).sort(function (a, b) { return b.s - a.s; }).slice(0, 5);
      var best = null, bestS = -Infinity;
      for (var i = 0; i < top.length; i++) {
        var rs = replyScore(st, top[i].t);
        if (rs > bestS) { bestS = rs; best = top[i].t; }
      }
      return best;
    }
    return bestTurn(st, turns);
  }

  return {
    newGame: newGame,
    clone: clone,
    view: view,
    legalTurns: legalTurns,
    applyTurn: applyTurn,
    nextTurn: nextTurn,
    other: other,
    pipCount: pipCount,
    gameOver: gameOver,
    evaluate: evaluate,
    chooseTurn: chooseTurn
  };
});
