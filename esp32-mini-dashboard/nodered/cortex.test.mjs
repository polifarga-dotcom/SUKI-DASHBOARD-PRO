// node --test cortex.test.mjs — AIS-Alarmquelle Cortex/SUKI in src/evaluate.js (mit Schein-Flow, ohne Node-RED)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SRC = readFileSync(new URL('./src/evaluate.js', import.meta.url), 'utf8');
function run(store) {
	const flow = { get: (k) => store[k], set: (k, v) => (store[k] = v) };
	const ctx = { get: () => undefined, set: () => {} };
	new Function('msg', 'flow', 'context', 'global', 'node', 'env', SRC)({ payload: null }, flow, ctx, ctx, { warn() {}, error() {}, status() {} }, { get: () => undefined });
	return store.state;
}
const cortex = (ok, targets) => ({ t: Date.now(), data: { ok, profile: { name: 'Harbour' }, targets } });

test('Cortex mode raises alarms from Cortex flags, ack key ais_<mmsi>', () => {
	const s = run({ cfg: { aisSource: 'cortex' }, cortex: cortex(true, [{ m: '123', cpaA: true, cpa: 0.2, tcpa: 600 }, { m: '9', guardA: true, lost: true }]) });
	assert.equal(s.ais.src, 'cortex');
	assert.equal(s.ais.alarms, 1);
	assert.ok(s.alarmKeys.includes('ais_123'));
	assert.match(s.msg, /AIS 123 CPA 0\.20 NM in 10 min \(Cortex Harbour\)/);
});

test('Cortex silent → SUKI calculation plus warning', () => {
	const s = run({ cfg: { aisSource: 'cortex' }, cortex: cortex(false, [{ m: '123', cpaA: true }]) });
	assert.equal(s.ais.src, 'suki');
	assert.equal(s.ais.alarms, 0);
	assert.match(s.msg, /Cortex offline - SUKI AIS alarm active/);
});

test('SUKI mode ignores Cortex', () => {
	const s = run({ cfg: { aisSource: 'suki' }, cortex: cortex(true, [{ m: '123', cpaA: true }]) });
	assert.equal(s.ais.src, 'suki');
	assert.equal(s.ais.cortex, null);
	assert.equal(s.ais.alarms, 0);
});

const coastw = (data) => ({ t: Date.now(), data });
test('coast watch: corridor alarm with sound key, warnings without, Starlink warning ackable', () => {
	let s = run({ cfg: {}, coastw: coastw({ corridor: { level: 'alarm', kind: 'land', min: 4.2, m: 2400 } }) });
	assert.ok(s.alarmKeys.includes('coast'));
	assert.match(s.msg, /LAND AHEAD in 4 min \(1\.3 nm\)/);
	s = run({ cfg: {}, coastw: coastw({ corridor: { level: 'warn', kind: 'shallow', min: 11.6, m: 6000 }, drift: { min: 25, kind: 'land' } }) });
	assert.ok(!s.alarmKeys.includes('coast'));
	assert.match(s.msg, /Shallow water ahead in 12 min/);
	assert.match(s.msg, /Drifting toward land - 25 min/);
	const st = run({ cfg: {}, coastw: coastw({ starlink: { warn: 1 }, lee: { m: 300 } }) });
	assert.ok(st.warnKeys.includes('Starlink Ocean Mode still on? Switch back in Starlink app'));
	assert.ok(st.warnKeys.includes('Lee shore at anchor - strong wind onto nearby coast'));
	// am Display quittiert → in wackd (chart-proxy quittiert dann die Starlink-Erinnerung)
	const acked = run({ cfg: {}, warn_ack: ['Starlink Ocean Mode still on? Switch back in Starlink app'], coastw: coastw({ starlink: { warn: 1 } }) });
	assert.deepEqual(acked.wackd, ['Starlink Ocean Mode still on? Switch back in Starlink app']);
	assert.doesNotMatch(acked.msg, /Starlink/);
	// alte Daten (Pi-Dienst weg) → nichts
	assert.ok(!run({ cfg: {}, coastw: { t: Date.now() - 120e3, data: { corridor: { level: 'alarm', m: 1, min: 1 } } } }).alarmKeys.includes('coast'));
});

test('Fresh water running out → board-wide alarm, ack key water', () => {
	const s = run({ cfg: {}, coastw: coastw({ waterFlow: { lpm: 5.2, min: 80, l: 420 } }) });
	assert.ok(s.alarmKeys.includes('water'));
	assert.match(s.msg, /FRESH WATER RUNNING OUT 5\.2 l\/min - tank empty in 80 min/);
});

const xp = (o) => ({ t: Date.now(), data: { ok: true, targets: [], xpdr: { mmsiOk: true, silentOff: true, startup: true, gpsFix: true, reportSent: true, integrity: true, vswrOk: true, vswr: 176, txAge: 30, ch: [], ...o } } });
test('AIS transmitter warning: silent mode, not transmitting, VSWR; switchable and ackable', () => {
	assert.equal(run({ cfg: {}, cortex: xp({}) }).aistx.iss.length, 0);
	let s = run({ cfg: {}, cortex: xp({ silentOff: false, vswrOk: false }) });
	assert.deepEqual(s.aistx.iss, ['silent mode on', 'antenna fault (VSWR)']);
	assert.ok(s.warnKeys.includes('AIS transmitter: silent mode on, antenna fault (VSWR)'));
	assert.deepEqual(run({ cfg: {}, cortex: xp({ txAge: 700 }) }).aistx.iss, ['not transmitting']);
	assert.deepEqual(run({ cfg: { aisTxStaleMin: 15 }, cortex: xp({ txAge: 700 }) }).aistx.iss, []);
	assert.deepEqual(run({ cfg: { aisTxSilentWarn: false }, cortex: xp({ silentOff: false }) }).aistx.iss, []);
	assert.deepEqual(run({ cfg: {}, cortex: undefined }).aistx.iss, ['no status from Cortex']);
	assert.deepEqual(run({ cfg: { aisTxWarnOn: false }, cortex: xp({ silentOff: false }) }).aistx.iss, []);
});

test('AIS antenna early warning after learning, threshold configurable', () => {
	const tr = (pct, learn = 1) => ({ learn, base: 100, now: 100 + (pct ?? 0), pct });
	assert.deepEqual(run({ cfg: {}, cortex: xp({ trend: tr(60) }) }).aistx.iss, ['antenna worse than usual']);
	assert.deepEqual(run({ cfg: {}, cortex: xp({ trend: tr(40) }) }).aistx.iss, []);
	assert.deepEqual(run({ cfg: { aisTxTrendPct: 80 }, cortex: xp({ trend: tr(60) }) }).aistx.iss, []);
	assert.deepEqual(run({ cfg: {}, cortex: xp({ trend: tr(null, 0.4) }) }).aistx.iss, []);
	assert.deepEqual(run({ cfg: { aisTxTrendOn: false }, cortex: xp({ trend: tr(200) }) }).aistx.iss, []);
});
