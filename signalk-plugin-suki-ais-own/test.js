// node test.js – Selbstprüfung des Rohsatz-Filters
const assert = require('assert');
const { rawAis } = require('./index.js');
assert.strictEqual(rawAis('!AIVDM,1,1,,A,14cRej0uAoQ2?1<DuavT>k?b0hPG,0*12\r'), '!AIVDM,1,1,,A,14cRej0uAoQ2?1<DuavT>k?b0hPG,0*12');
assert.strictEqual(rawAis('!AIVDM,1,1,,A,14cRej0uAoQ2?1<DuavT>k?b0hPG,0*13'), null); // falsche Prüfsumme
assert.strictEqual(rawAis('$AIRMC,173048.20,A,3646.91850,N,01432.81723,E,0.004,189.05,291126,4.20,E,D*25'), null);
assert.strictEqual(rawAis('!AIVDO,1,1,,,B3,0*00'), null); // eigene Sendung nicht (eigene Meldung erzeugt das Plugin)
console.log('ok');
