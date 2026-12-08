import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { backupRoots, createBackup, readBackup, stageRestore, applyStaged } from './backup.mjs';

async function tmp() {
	return fs.mkdtemp(path.join(os.tmpdir(), 'bk-'));
}
async function put(dir, rel, txt) {
	await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
	await fs.writeFile(path.join(dir, rel), txt);
}

describe('Komplett-Sicherung', () => {
	it('sichert neue Dateien automatisch, lässt Caches/Geheimnisse/Temp weg und stellt wieder her', async () => {
		const a = await tmp(), e = await tmp();
		const roots = backupRoots(a, e);
		await put(a, 'usage.json', '{"y":1}');
		await put(a, 'track/2026-12-08.jsonl', 'x\n');
		await put(a, 'brand-new-feature.json', '[]'); // nie gesehene Datei kommt mit
		await put(a, 'keys.json', 'SECRET');
		await put(a, 'charts/big.mbtiles', 'tiles');
		await put(a, 'starlinkusage.json.1234.tmp', '');
		await put(a, 'anchorlog.json.bak-vor-boote', '');
		await put(e, 'config.json', '{"c":1}');
		await put(e, 'wifi.json', 'PW');
		const { gz, count } = await createBackup(roots, { 'suki-radar-settings-v1': '{}' });
		expect(count).toBe(4);
		const b = await readBackup(gz, roots);
		expect(b.files.map((f) => `${f.root}/${f.path}`).sort()).toEqual(['data/brand-new-feature.json', 'data/track/2026-12-08.jsonl', 'data/usage.json', 'esp-dash/config.json']);
		expect(b.client).toEqual({ 'suki-radar-settings-v1': '{}' });

		// Wiederherstellen in leere Ordner
		const a2 = await tmp(), e2 = await tmp(), roots2 = backupRoots(a2, e2);
		await put(a2, 'track/2026-12-09.jsonl', 'neu\n'); // nicht in der Sicherung → bleibt
		await put(a2, 'usage.json', '{"y":2}');
		await stageRestore(b.files, path.join(a2, '.restore'));
		expect(await applyStaged(path.join(a2, '.restore'), roots2)).toEqual(['data', 'esp-dash']);
		expect(await fs.readFile(path.join(a2, 'usage.json'), 'utf8')).toBe('{"y":1}');
		expect(await fs.readFile(path.join(a2, 'track/2026-12-09.jsonl'), 'utf8')).toBe('neu\n');
		expect(await fs.readFile(path.join(e2, 'config.json'), 'utf8')).toBe('{"c":1}');
		await expect(fs.stat(path.join(a2, '.restore'))).rejects.toThrow();
		expect(await applyStaged(path.join(a2, '.restore'), roots2)).toEqual([]); // nichts zwischengelagert
	});

	it('weist fremde Dateien und gefährliche Pfade ab', async () => {
		const roots = backupRoots(await tmp(), await tmp());
		await expect(readBackup(Buffer.from('hello'), roots)).rejects.toThrow('not a backup');
		const evil = zlib.gzipSync(
			JSON.stringify({ app: 'suki-radar-backup', v: 1, files: [
				{ root: 'data', path: '../../etc/passwd', b64: '' },
				{ root: 'data', path: '/etc/passwd', b64: '' },
				{ root: 'data', path: 'keys.json', b64: '' },
				{ root: 'other', path: 'x.json', b64: '' },
				{ root: 'data', path: 'ok.json', b64: 'e30=' }
			] })
		);
		expect((await readBackup(evil, roots)).files.map((f) => f.path)).toEqual(['ok.json']);
	});
});
