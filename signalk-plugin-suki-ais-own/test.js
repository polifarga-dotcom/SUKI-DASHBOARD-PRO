// node test.js – Selbstprüfung des Rohsatz-Filters
const assert = require('assert');
const { rawAis, cortexAddr, mmsiOf } = require('./index.js');
const fs = require('fs');
const os = require('os');
const path = require('path');
assert.strictEqual(rawAis('!AIVDM,1,1,,A,14cRej0uAoQ2?1<DuavT>k?b0hPG,0*12\r'), '!AIVDM,1,1,,A,14cRej0uAoQ2?1<DuavT>k?b0hPG,0*12');
assert.strictEqual(rawAis('!AIVDM,1,1,,A,14cRej0uAoQ2?1<DuavT>k?b0hPG,0*13'), null); // falsche Prüfsumme
assert.strictEqual(rawAis('$AIRMC,173048.20,A,3646.91850,N,01432.81723,E,0.004,189.05,291126,4.20,E,D*25'), null);
assert.strictEqual(rawAis('!AIVDO,1,1,,,B3,0*00'), null); // eigene Sendung nicht (eigene Meldung erzeugt das Plugin)
// Cortex-Adresse: Option vor Bootsprofil, Standardport, leer = aus
const bf = path.join(os.tmpdir(), 'boat-test.json');
fs.writeFileSync(bf, JSON.stringify({ hosts: { cortex: '10.0.0.5' } }));
assert.deepStrictEqual(cortexAddr('', bf), ['10.0.0.5', 39150]);
assert.deepStrictEqual(cortexAddr('1.2.3.4:999', bf), ['1.2.3.4', 999]);
fs.writeFileSync(bf, JSON.stringify({ hosts: {} }));
assert.deepStrictEqual(cortexAddr('', bf), []);
assert.deepStrictEqual(cortexAddr('', '/nonexistent'), []);
fs.unlinkSync(bf);
// MMSI aus der Nutzlast (Vergleichswert vom NMEA-0183-Parser des SignalK-Servers)
assert.strictEqual(mmsiOf('!AIVDM,1,1,,A,33@uJL0wRJ14232DrjMcBa1p0000,0*6C'), 219110000);
console.log('ok');
