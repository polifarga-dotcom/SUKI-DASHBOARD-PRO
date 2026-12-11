// Sonne, Mond, Solunar und Nachtsicht für den B&G Zeus (≈ Chrome 69): dieselbe Rechnung wie src/lib/astro.ts,
// nur ES5 (kein Bundle im Zeus-Browser). astro.test.ts prüft, dass beide gleich rechnen.
(function (root) {
  'use strict';
  var rad = Math.PI / 180, E = rad * 23.4397, STEP = 10 * 60e3;
  function days(ms) { return ms / 864e5 - 0.5 + 2440588 - 2451545; }
  function ra(l, b) { return Math.atan2(Math.sin(l) * Math.cos(E) - Math.tan(b) * Math.sin(E), Math.cos(l)); }
  function decl(l, b) { return Math.asin(Math.sin(b) * Math.cos(E) + Math.cos(b) * Math.sin(E) * Math.sin(l)); }
  function sunCoords(d) {
    var M = rad * (357.5291 + 0.98560028 * d);
    var L = M + rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + rad * 102.9372 + Math.PI;
    return { ra: ra(L, 0), dec: decl(L, 0), dist: 149598000 };
  }
  function moonCoords(d) {
    var L = rad * (218.316 + 13.176396 * d), M = rad * (134.963 + 13.064993 * d), F = rad * (93.272 + 13.22935 * d);
    var l = L + rad * 6.289 * Math.sin(M), b = rad * 5.128 * Math.sin(F);
    return { ra: ra(l, b), dec: decl(l, b), dist: 385001 - 20905 * Math.cos(M) };
  }
  function alt(c, d, lat, lon) {
    var H = rad * (280.16 + 360.9856235 * d) + rad * lon - c.ra, p = rad * lat;
    return Math.asin(Math.sin(p) * Math.sin(c.dec) + Math.cos(p) * Math.cos(c.dec) * Math.cos(H)) / rad;
  }
  function sunAlt(t, lat, lon) { return alt(sunCoords(days(t)), days(t), lat, lon); }
  function moonAlt(t, lat, lon) { return alt(moonCoords(days(t)), days(t), lat, lon); }
  function moonPhase(t) {
    var d = days(t), s = sunCoords(d), m = moonCoords(d);
    var phi = Math.acos(Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra));
    var inc = Math.atan2(s.dist * Math.sin(phi), m.dist - s.dist * Math.cos(phi));
    var ang = Math.atan2(Math.cos(s.dec) * Math.sin(s.ra - m.ra), Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra));
    return { frac: (1 + Math.cos(inc)) / 2, phase: 0.5 + (0.5 * inc * (ang < 0 ? -1 : 1)) / Math.PI };
  }
  var PHASE_NAMES = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  function phaseName(p) { return PHASE_NAMES[Math.round(p * 8) % 8]; }
  function nextPhase(t, target) {
    function off(x) { return (((moonPhase(x).phase - target) % 1) + 1.5) % 1 - 0.5; }
    var a = t;
    for (var i = 0; i < 31 * 24; i++, a += 3600e3) {
      var b = a + 3600e3;
      if (off(a) < 0 && off(b) >= 0) {
        var lo = a, hi = b;
        for (var k = 0; k < 12; k++) { var m = (lo + hi) / 2; if (off(m) < 0) lo = m; else hi = m; }
        return hi;
      }
    }
    return null;
  }
  function skyEvents(from, to, lat, lon) {
    var ev = [];
    function cross(f, h0, up, down) {
      var ta = from, a = f(ta) - h0;
      for (var tb = from + STEP; tb <= to; tb += STEP) {
        var b = f(tb) - h0;
        if ((a < 0) !== (b < 0)) ev.push({ t: ta + (STEP * a) / (a - b), kind: b > 0 ? up : down });
        ta = tb; a = b;
      }
    }
    function s(t) { return sunAlt(t, lat, lon); }
    function m(t) { return moonAlt(t, lat, lon); }
    cross(s, -0.833, 'sunrise', 'sunset');
    cross(m, 0.125, 'moonrise', 'moonset');
    for (var t = from + STEP; t + STEP <= to; t += STEP) {
      var a = m(t - STEP), b = m(t), c = m(t + STEP);
      if ((b > a && b >= c) || (b < a && b <= c)) {
        var den = a - 2 * b + c;
        ev.push({ t: t + (den ? (STEP * (a - c)) / (2 * den) : 0), kind: b > a ? 'transit' : 'underfoot' });
      }
    }
    return ev.sort(function (x, y) { return x.t - y.t; });
  }
  function solunar(ev) {
    return ev.filter(function (e) { return e.kind === 'transit' || e.kind === 'underfoot' || e.kind === 'moonrise' || e.kind === 'moonset'; })
      .map(function (e) {
        var major = e.kind === 'transit' || e.kind === 'underfoot', h = (major ? 60 : 30) * 60e3;
        return { major: major, from: e.t - h, to: e.t + h, at: e.t };
      });
  }
  function nightLight(now, lat, lon) {
    var t = now, i;
    function dark(x) { return sunAlt(x, lat, lon) < -6; }
    for (i = 0; i < 144 && !dark(t); i++) t += STEP;
    if (!dark(t)) return null;
    var from = t, sum = 0, n = 0, up = 0, upFrom = 0, upTo = 0;
    for (; dark(t) && n < 144; t += STEP, n++) {
      var h = moonAlt(t, lat, lon);
      if (h > 0.125) {
        if (!up++) upFrom = t;
        upTo = t + STEP;
        sum += moonPhase(t).frac * Math.min(1, Math.max(0.2, h / 30));
      }
    }
    var light = sum / n;
    var level = light >= 0.45 ? 'bright' : light >= 0.2 ? 'moderate' : light >= 0.05 ? 'dim' : 'dark';
    return { from: from, to: t, light: light, level: level, moonFrom: up ? upFrom : null, moonTo: up ? upTo : null, moonHours: (up * STEP) / 3600e3 };
  }
  var api = { sunAlt: sunAlt, moonAlt: moonAlt, moonPhase: moonPhase, phaseName: phaseName, nextPhase: nextPhase, skyEvents: skyEvents, solunar: solunar, nightLight: nightLight };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AstroCalc = api;
})(this);
