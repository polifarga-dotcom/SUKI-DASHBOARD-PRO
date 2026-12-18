// Vitalwerte eines Pi (vom chart-proxy, /tiles/api/vitals bzw. /power) und daraus abgeleitete Probleme
export interface Vitals { tempC: number | null; load1: number | null; load5: number | null; cpus: number | null; memPct: number | null; diskPct: number | null; diskFreeGB: number | null; uptimeS: number | null; throttled: number | null; /** Eingangsspannung (nur Pi 5) */ volt5v?: number | null; /** fehlgeschlagene systemd-Dienste */ failed?: number | null }
export type VitalsRes = { t: number; v?: Vitals; err?: string } | null;
export interface PiLimits { tempC: number; memPct: number; diskPct: number; loadPerCpu: number }
export type PiIssue = 'undervolt' | 'throttled' | 'templimit' | 'hot' | 'mem' | 'disk' | 'load';

/** aktuelle Probleme; throttled-Bits (vcgencmd): 0x1 Unterspannung, 0x2 Takt begrenzt, 0x4 gedrosselt, 0x8 Temperaturgrenze */
export function piIssues(v: Vitals, lim: PiLimits): PiIssue[] {
	const th = v.throttled ?? 0, out: PiIssue[] = [];
	if (th & 0x1) out.push('undervolt');
	if (th & 0x6) out.push('throttled');
	if (th & 0x8) out.push('templimit');
	if (v.tempC != null && v.tempC >= lim.tempC) out.push('hot');
	if (v.memPct != null && v.memPct >= lim.memPct) out.push('mem');
	if (v.diskPct != null && v.diskPct >= lim.diskPct) out.push('disk');
	if (v.cpus && v.load5 != null && v.load5 > v.cpus * lim.loadPerCpu) out.push('load');
	return out;
}
