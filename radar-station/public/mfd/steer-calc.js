// Steuer-Fadenkreuz für den B&G Zeus (≈ Chrome 69): dieselbe Rechnung wie src/lib/steercross.ts + polar.ts,
// nur ES5 (kein Bundle im Zeus-Browser). steercross.test.ts prüft, dass beide gleich rechnen.
(function (root) {
  'use strict';
  var D2R = Math.PI / 180, KN = 1852 / 3600;
  function normPi(a) { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; }

  // Polare: PredictWind („TWS TWA BSP TWA BSP …“) oder Tabelle mit Kopfzeile „TWA/TWS 6 8 10 …“
  function parsePolar(txt) {
    var lines = String(txt).split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
      return /[\t;]/.test(l) ? l.split(/\s*[\t;]\s*/).map(function (x) { return x.replace(',', '.'); }) : l.split(/[, ]+/);
    });
    var h = lines[0], rows = [], i, j;
    if (h && h.length >= 2 && !isFinite(Number(h[0])) && h.slice(1).every(function (x) { return isFinite(Number(x)); })) {
      var tws = h.slice(1).map(Number), grid = lines.slice(1).map(function (l) { return l.map(Number); })
        .filter(function (n) { return n.length === tws.length + 1 && n.every(isFinite); }).sort(function (a, b) { return a[0] - b[0]; });
      for (j = 0; j < tws.length; j++) rows.push({ tws: tws[j], twa: grid.map(function (r) { return r[0]; }), bsp: grid.map(function (r) { return r[j + 1]; }) });
    } else {
      for (i = 0; i < lines.length; i++) {
        var n = lines[i].map(Number);
        if (n.length < 5 || !n.every(isFinite)) continue;
        var p = n.slice(1);
        rows.push({ tws: n[0], twa: p.filter(function (_, k) { return k % 2 === 0; }), bsp: p.filter(function (_, k) { return k % 2 === 1; }) });
      }
    }
    rows.sort(function (a, b) { return a.tws - b.tws; });
    return rows.length && rows[0].twa.length ? { rows: rows } : null;
  }
  function lerp(xs, ys, x) {
    if (x <= xs[0]) return ys[0];
    for (var i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]);
    return ys[ys.length - 1];
  }
  function polarSpeed(p, twa, tws) {
    var r = p.rows, at = function (i) { return lerp(r[i].twa, r[i].bsp, Math.abs(twa)); };
    if (tws <= r[0].tws) return at(0);
    for (var i = 1; i < r.length; i++) if (tws <= r[i].tws) return at(i - 1) + ((at(i) - at(i - 1)) * (tws - r[i - 1].tws)) / (r[i].tws - r[i - 1].tws);
    return at(r.length - 1);
  }
  function bestAngles(p, tws) {
    var up = { twa: 45, bsp: 0, vmg: -1 }, down = { twa: 150, bsp: 0, vmg: -1 };
    for (var a = 25; a <= 180; a++) {
      var v = polarSpeed(p, a, tws), c = Math.cos(a * D2R);
      if (v * c > up.vmg) up = { twa: a, bsp: v, vmg: v * c };
      if (-v * c > down.vmg) down = { twa: a, bsp: v, vmg: -v * c };
    }
    return { up: up, down: down };
  }
  // s: hdg, twa (rad, + = Wind von Steuerbord), tws, speed (m/s), polar, brg (rad oder null), fallback {up, down} (Grad)
  function steerTarget(s) {
    var tws = s.tws == null ? null : s.tws / KN;
    var best = s.polar && tws != null ? bestAngles(s.polar, tws) : null;
    var up = best ? best.up.twa : s.fallback.up, down = best ? best.down.twa : s.fallback.down;
    var mode, off = null, targetTwa = null, targetBsp = null;
    if (s.brg != null) {
      mode = 'wpt';
      off = normPi(s.brg - s.hdg);
      if (s.polar && tws != null && s.twa != null) targetBsp = polarSpeed(s.polar, Math.abs(normPi(s.twa + s.hdg - s.brg)) / D2R, tws);
    } else if (s.twa == null) {
      mode = 'reach';
    } else {
      var a = Math.abs(s.twa) / D2R, side = s.twa < 0 ? -1 : 1, mid = (up + down) / 2;
      mode = a < mid - 30 ? 'up' : a > mid + 30 ? 'down' : 'reach';
      if (mode === 'reach') {
        off = 0;
        if (s.polar && tws != null) targetBsp = polarSpeed(s.polar, a, tws);
      } else {
        targetTwa = mode === 'up' ? up : down;
        off = normPi(s.twa - side * targetTwa * D2R);
        targetBsp = best ? (mode === 'up' ? best.up.bsp : best.down.bsp) : null;
      }
    }
    var ratio = targetBsp && s.speed != null ? Math.max(0, Math.min(1, s.speed / KN / targetBsp)) : null;
    return { mode: mode, off: off, targetTwa: targetTwa, targetBsp: targetBsp, ratio: ratio };
  }
  // wahrer Wind aus AWS/AWA und Fahrt
  function trueWind(aws, awa, boat) {
    var x = aws * Math.sin(awa), y = aws * Math.cos(awa) - boat;
    return { tws: Math.sqrt(x * x + y * y), twa: Math.atan2(x, y) };
  }
  function bearing(a, b) {
    var p1 = a.lat * D2R, p2 = b.lat * D2R, dl = (b.lon - a.lon) * D2R;
    return Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl));
  }
  var api = { D2R: D2R, KN: KN, normPi: normPi, parsePolar: parsePolar, polarSpeed: polarSpeed, bestAngles: bestAngles, steerTarget: steerTarget, trueWind: trueWind, bearing: bearing };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SteerCalc = api;
})(this);
