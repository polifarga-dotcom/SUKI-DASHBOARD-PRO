// Kleiner Markdown-Renderer für die eingebaute Hilfe (docs/help.md): Überschriften, Absätze, Listen (eine Ebene
// verschachtelt), Tabellen, **fett**, `Code`, [Links](url). Text wird vorher escaped – kein fremdes HTML.
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s: string) =>
	esc(s)
		.replace(/`([^`]+)`/g, '<code>$1</code>')
		.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
		.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

const ITEM = /^(\s*)(-|\d+\.)\s+(.*)$/;

export function markdown(src: string): string {
	const L = src.replace(/\r/g, '').split('\n');
	const out: string[] = [];
	let i = 0;
	while (i < L.length) {
		const l = L[i];
		if (!l.trim()) { i++; continue; }
		const h = l.match(/^(#{1,4})\s+(.*)$/);
		if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }
		if (l.startsWith('|')) {
			const rows: string[][] = [];
			while (i < L.length && L[i].startsWith('|')) rows.push(L[i++].replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
			const body = rows.filter((r, k) => !(k === 1 && r.every((c) => /^:?-+:?$/.test(c))));
			const [head, ...rest] = body;
			out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rest.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
			continue;
		}
		const m = l.match(ITEM);
		if (m && !m[1]) {
			const tag = m[2] === '-' ? 'ul' : 'ol';
			const items: string[] = [];
			while (i < L.length) {
				const a = L[i].match(ITEM);
				if (!a || a[1]) break;
				let txt = inline(a[3]);
				i++;
				const sub: string[] = [];
				let subTag = 'ul';
				while (i < L.length) {
					const b = L[i].match(ITEM);
					if (b && b[1]) (subTag = b[2] === '-' ? 'ul' : 'ol'), sub.push(`<li>${inline(b[3])}</li>`), i++;
					else if (L[i].trim() && /^\s+/.test(L[i]) && !b) (txt += ' ' + inline(L[i].trim())), i++;
					else break;
				}
				items.push(`<li>${txt}${sub.length ? `<${subTag}>${sub.join('')}</${subTag}>` : ''}</li>`);
			}
			out.push(`<${tag}>${items.join('')}</${tag}>`);
			continue;
		}
		const para: string[] = [];
		while (i < L.length && L[i].trim() && !/^(#|\|)/.test(L[i]) && !ITEM.test(L[i])) para.push(L[i++].trim());
		out.push(`<p>${inline(para.join(' '))}</p>`);
	}
	return out.join('\n');
}
