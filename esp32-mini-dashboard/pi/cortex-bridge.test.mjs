// node --test pi/cortex-bridge.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, newStore, apply, snapshot } from './cortex-bridge.mjs';

test('parses Cortex frames', () => {
	assert.deepEqual(parse('N:ChannelIdentifier{"token":"abc"}'), { type: 'ChannelIdentifier', data: { token: 'abc' } });
	assert.equal(parse('garbage'), null);
	assert.equal(parse('3:X{broken'), null);
});

test('merges full list and single updates, tcpa relative, expires stale targets', () => {
	const st = newStore();
	const now = 1_000_000_000;
	apply(st, 'TargetCalculations', [{ mmsi: 1, hasCpa: true, cpa: 0.1234, tcpa: now / 1000 + 300, cpaAlarmTriggered: true }, { mmsi: 2 }], now);
	apply(st, 'TargetCalculations', { mmsi: 2, isLost: true }, now + 1000);
	apply(st, 'CollisionProfiles', { collisionProfiles: [{ id: 2, name: 'Harbour', cpa: 2, tcpa: 600, speed: 5 }] }, now);
	apply(st, 'CollisionProfileControl', { profileId: 2 }, now + 1000);
	let s = snapshot(st, now + 1000);
	assert.equal(s.ok, true);
	assert.equal(s.profile.name, 'Harbour');
	assert.deepEqual(s.targets.map((t) => [t.m, t.cpaA, t.lost, t.cpa, t.tcpa]), [['1', true, false, 0.123, 299], ['2', false, true, null, null]]);
	s = snapshot(st, now + 600_500);
	assert.equal(s.ok, false);
	assert.deepEqual(s.targets.map((t) => t.m), ['2']);
});

test('transponder status: tx age counts from the last rising txCount', () => {
	const st = newStore();
	const T = (tx, extra = {}) => ({ silentModeIsOff: true, acceptableVSWR: true, vswrLevel: 176, channels: [{ frequency: 161.975, rssi: -115, rxCount: 5, txCount: tx }], ...extra });
	apply(st, 'TransponderStatus', T(10), 1000);
	apply(st, 'TransponderStatus', T(10), 61000);
	let x = snapshot(st, 61000).xpdr;
	assert.equal(x.txAge, 60);
	assert.equal(x.silentOff, true);
	apply(st, 'TransponderStatus', T(11, { silentModeIsOff: false, acceptableVSWR: false }), 62000);
	x = snapshot(st, 62000).xpdr;
	assert.equal(x.txAge, 0);
	assert.equal(x.silentOff, false);
	assert.equal(x.vswrOk, false);
	assert.equal(snapshot(st, 200000).xpdr, null); // zu alt
});

import { vswrAdd, vswrState, VSWR } from './cortex-bridge.mjs';
test('VSWR baseline: learns 7 days of hourly medians, then compares the last 6 h', () => {
	const v = { hours: [], cur: null };
	const H = 36e5;
	const feed = (h0, hours, val) => {
		for (let h = h0; h < h0 + hours; h++) for (let s = 0; s < 20; s++) vswrAdd(v, val + (s % 3) * 10, h * H + s * 6000);
	};
	feed(1000, 3 * 24, 100);
	{
		const s = vswrState(v);
		assert.ok(s.learn > 0 && s.learn < 1);
		assert.equal(s.pct, null);
	}
	feed(1000 + 3 * 24, 6 * 24, 100);
	let s = vswrState(v);
	assert.equal(s.learn, 1);
	assert.equal(s.pct, 0);
	feed(1000 + 9 * 24, 7, 200); // schlechter: +~90 %
	s = vswrState(v);
	assert.ok(s.pct > 80, String(s.pct));
	assert.ok(v.hours.length <= VSWR.keepH);
});

import { cortexHost } from './cortex-bridge.mjs';
import { writeFileSync as wf, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
test('Cortex-Adresse: Umgebung vor Bootsprofil, Port abgeschnitten, fehlt = leer', () => {
	const f = join(tmpdir(), 'boat-cb-test.json');
	wf(f, JSON.stringify({ hosts: { cortex: '10.0.0.9:39150' } }));
	assert.equal(cortexHost('', f), '10.0.0.9');
	assert.equal(cortexHost('1.2.3.4', f), '1.2.3.4');
	wf(f, '{}');
	assert.equal(cortexHost('', f), '');
	unlinkSync(f);
	assert.equal(cortexHost('', '/nonexistent'), '');
});
