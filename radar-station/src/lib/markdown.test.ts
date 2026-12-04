import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { markdown } from './markdown';

describe('markdown', () => {
	it('Überschrift, Absatz, Inline, kein fremdes HTML', () => {
		expect(markdown('# Titel\n\nText **fett** und `a<b>` [x](https://e.org)\nweiter')).toBe(
			'<h1>Titel</h1>\n<p>Text <b>fett</b> und <code>a&lt;b&gt;</code> <a href="https://e.org" target="_blank" rel="noopener">x</a> weiter</p>'
		);
		expect(markdown('[x](javascript:alert(1))')).not.toContain('href');
	});
	it('Tabelle und verschachtelte Liste', () => {
		expect(markdown('| a | b |\n|---|---|\n| 1 | 2 |')).toBe('<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>');
		expect(markdown('1. eins\n   - x\n   - y\n2. zwei')).toBe('<ol><li>eins<ul><li>x</li><li>y</li></ul></li><li>zwei</li></ol>');
	});
	it('die eingebaute Hilfe lässt sich darstellen', () => {
		const h = markdown(readFileSync(new URL('../../docs/help.md', import.meta.url), 'utf8'));
		expect(h).toContain('<h1>');
		expect(h).toContain('<table>');
	});
});
