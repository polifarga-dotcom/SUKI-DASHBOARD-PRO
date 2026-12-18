// Vitalwerte der Rechner an Bord (Temperatur, Last, RAM, Platte, Laufzeit, Spannung/Drosselung).
// Derselbe Befehl läuft lokal und auf den anderen Pis als erzwungener Befehl des Schlüssels ~/.ssh/vitals_pi:
// authorized_keys dort: command="<VITALS_CMD>",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty ssh-ed25519 …
// Keine doppelten Anführungszeichen im Befehl, sonst bricht die authorized_keys-Zeile.
export const VITALS_CMD =
	'echo T $(cat /sys/class/thermal/thermal_zone0/temp); echo L $(cat /proc/loadavg); echo U $(cat /proc/uptime); echo N $(nproc); ' +
	'echo M $(free -b | grep Mem:); echo D $(df -B1 / | tail -1); echo H $(vcgencmd get_throttled 2>/dev/null); ' +
	// V: Eingangsspannung 5 V (nur Pi 5, PMIC), F: Zahl fehlgeschlagener systemd-Dienste
	'echo V $(vcgencmd pmic_read_adc EXT5V_V 2>/dev/null); echo F $(systemctl --failed --no-legend 2>/dev/null | wc -l)';

/** Ausgabe von VITALS_CMD → Messwerte (fehlende Werte null) */
export function parseVitals(text) {
	const f = {};
	for (const line of String(text).split('\n')) {
		const m = line.match(/^([TLUNMDHVF]) ?(.*)$/);
		if (m) f[m[1]] = m[2].trim().split(/\s+/).filter(Boolean);
	}
	const n = (x) => (x != null && x !== '' && Number.isFinite(Number(x)) ? Number(x) : null);
	const pct = (used, total) => (n(used) != null && n(total) > 0 ? Math.round((n(used) / n(total)) * 100) : null);
	const temp = n(f.T?.[0]);
	const th = f.H?.[0]?.match(/throttled=(0x[0-9a-f]+)/i);
	const mem = f.M ?? []; // Mem: total used free shared buff/cache available
	const disk = f.D ?? []; // dev size used avail pct mount
	return {
		tempC: temp != null ? Math.round(temp / 100) / 10 : null,
		load1: n(f.L?.[0]),
		load5: n(f.L?.[1]),
		cpus: n(f.N?.[0]),
		memPct: mem.length >= 7 ? pct(n(mem[1]) - n(mem[6]), mem[1]) : null, // belegt = total − available
		diskPct: pct(disk[2], disk[1]),
		diskFreeGB: n(disk[3]) != null ? Math.round(n(disk[3]) / 1e9) : null,
		uptimeS: n(f.U?.[0]) != null ? Math.round(n(f.U[0])) : null,
		throttled: th ? parseInt(th[1], 16) : null,
		volt5v: Number(f.V?.join(' ').match(/=([\d.]+)V/)?.[1]) || null,
		failed: n(f.F?.[0])
	};
}
