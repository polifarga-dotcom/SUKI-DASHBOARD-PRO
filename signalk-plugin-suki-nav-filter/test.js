const assert = require('assert');
const { filterDelta } = require('./index.js');
const SELF = 'vessels.urn:mrn:imo:mmsi:211897610', DH = 'c078af00b3e004ef';
const up = (src, path = 'navigation.headingTrue') => ({ $source: 'n2k-ydnu.' + src, source: { canName: src, pgn: 129039 }, values: [{ path, value: 1 }] });
// eigenes Schiff vom DataHub → weg
assert.strictEqual(filterDelta({ context: SELF, updates: [up(DH)] }, SELF, [DH]), null);
// gemischt: nur DataHub-Update weg
const mixed = filterDelta({ context: SELF, updates: [up(DH), up('c07891002fb37ac7', 'navigation.position')] }, SELF, [DH]);
assert.deepStrictEqual(mixed.updates.map((u) => u.$source), ['n2k-ydnu.c07891002fb37ac7']);
// anderes Schiff vom DataHub → bleibt
const other = { context: 'vessels.urn:mrn:imo:mmsi:123456789', updates: [up(DH)] };
assert.strictEqual(filterDelta(other, SELF, [DH]), other);
// eigene Daten anderer Geräte → unverändert (gleiches Objekt)
const zg = { context: SELF, updates: [up('c07891002fb37ac7')] };
assert.strictEqual(filterDelta(zg, SELF, [DH]), zg);
// ohne context (Plugin-Deltas) = eigenes Schiff
assert.strictEqual(filterDelta({ updates: [up(DH)] }, SELF, [DH]), null);
console.log('ok');
