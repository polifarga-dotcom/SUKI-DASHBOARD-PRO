// Gemeinsame Kopfleiste der B&G-Zeus-Seiten (≈ Chrome 69, ES5): Navigation Anchor · Steer · Weather · Alarms & Watch,
// Status-Platz der Seite (#mfd-status), Bordzeit und Tag/Nacht. Nacht folgt Node-RED (Auto) oder fest Tag/Nacht,
// gespeichert im Browser (gilt für alle Seiten, gleicher Ursprung :8090).
(function () {
  'use strict';
  var I = {
    anchor: '<circle cx="12" cy="5" r="2.2"/><line x1="12" y1="7.5" x2="12" y2="21"/><line x1="7" y1="10" x2="17" y2="10"/><path d="M4 15a8 8 0 0 0 16 0"/>',
    steer: '<circle cx="12" cy="12" r="6"/><line x1="12" y1="1" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="23"/><line x1="1" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="23" y2="12"/>',
    weather: '<path d="M7 18h10a4 4 0 0 0 0-8 6 6 0 0 0-11.5 1.5A3.3 3.3 0 0 0 7 18z"/>',
    alarms: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>'
  };
  var PAGES = [['anchor', 'anchor.html', 'Anchor'], ['steer', 'steer.html', 'Steer'], ['weather', 'weather.html', 'Weather'], ['alarms', './', 'Alarms & Watch']];
  var MODES = ['auto', 'night', 'day'], LBL = { auto: 'Auto', night: 'Night', day: 'Day' };
  var nrNight = false, listeners = [];
  function mode() { try { return localStorage.getItem('mfd-mode') || 'auto'; } catch (e) { return 'auto'; } }
  function isNight() { var m = mode(); return m === 'night' || (m === 'auto' && nrNight); }
  function applyNight() {
    var n = isNight(), was = document.documentElement.className === 'night';
    document.documentElement.className = n ? 'night' : '';
    var b = document.getElementById('mfd-mode');
    if (b) b.textContent = LBL[mode()] + (mode() === 'auto' ? (n ? ' · Night' : ' · Day') : '');
    if (n !== was) for (var i = 0; i < listeners.length; i++) listeners[i](n);
  }
  // Node-RED-Zustand (Nachtmodus, Bordzeit); Seiten, die ihn selbst abfragen, reichen ihn mit MFD.state() durch
  function state(st) {
    if (!st) return;
    nrNight = !!st.night;
    var c = document.getElementById('mfd-clock');
    if (c && st.time) c.textContent = st.time;
    applyNight();
  }
  function poll() {
    var x = new XMLHttpRequest();
    x.open('GET', '/esp-dash/api/state?ais=0', true);
    x.timeout = 5000;
    x.onload = function () { try { state(JSON.parse(x.responseText)); } catch (e) {} };
    x.send();
  }
  function init(active) {
    var h = document.createElement('header');
    h.className = 'mfd-hd';
    var nav = '';
    for (var i = 0; i < PAGES.length; i++) {
      var p = PAGES[i];
      nav += '<a href="' + p[1] + '"' + (p[0] === active ? ' class="on"' : '') + '><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + I[p[0]] + '</svg>' + p[2] + '</a>';
    }
    h.innerHTML = '<span class="mfd-brand">SUKI</span><nav class="mfd-nav">' + nav + '</nav><span class="mfd-sp"></span>' +
      '<span id="mfd-status"></span><span class="mfd-clock" id="mfd-clock">--:--</span><button class="mfd-mode" id="mfd-mode" title="Day / night">Auto</button>';
    document.body.insertBefore(h, document.body.firstChild);
    document.getElementById('mfd-mode').onclick = function () {
      var m = MODES[(MODES.indexOf(mode()) + 1) % MODES.length];
      try { localStorage.setItem('mfd-mode', m); } catch (e) {}
      applyNight();
    };
    applyNight();
    poll();
    setInterval(poll, 15000);
  }
  window.MFD = { init: init, state: state, isNight: isNight, onNight: function (f) { listeners.push(f); } };
})();
