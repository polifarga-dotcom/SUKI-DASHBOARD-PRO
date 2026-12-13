// SUKI: Der PredictWind DataHub legt SUKIs eigene Position, COG, SOG und den wahren Kurs nur als AIS-Meldung
// (PGN 129039, etwa alle 40 s) auf den Bus. SignalK trägt sie wegen der eigenen MMSI als Navigationsdaten ein –
// für headingTrue war der DataHub sogar die einzige Quelle. Dieses Plugin verwirft am Eingang von SignalK alle
// Werte des eigenen Schiffs von den eingestellten Geräten (CAN-Name). AIS-Ziele anderer Schiffe bleiben.
const DEFAULT_CAN_NAMES = ['c078af00b3e004ef']; // PredictWind DataHub

/** Delta ohne Updates der gesperrten Quellen fürs eigene Schiff; null, wenn nichts übrig bleibt */
function filterDelta(delta, selfContext, blocked) {
	if (!delta || !Array.isArray(delta.updates) || (delta.context && delta.context !== selfContext && delta.context !== 'vessels.self')) return delta;
	const isBlocked = (u) => {
		const ref = String(u.$source || '');
		const can = u.source && u.source.canName;
		return blocked.some((c) => ref.endsWith('.' + c) || can === c);
	};
	if (!delta.updates.some(isBlocked)) return delta;
	const updates = delta.updates.filter((u) => !isBlocked(u));
	return updates.length ? { ...delta, updates } : null;
}

module.exports = (app) => {
	let blocked = [];
	let dropped = 0;
	let unregister = null;
	const plugin = {
		id: 'suki-nav-filter',
		name: 'SUKI nav filter (no own-ship data from AIS echoes)',
		description: 'Drops own-vessel deltas from the configured devices (default: PredictWind DataHub). AIS targets of other vessels are kept.',
		schema: {
			type: 'object',
			properties: {
				canNames: { type: 'array', title: 'CAN names of devices whose own-ship data is dropped', items: { type: 'string' }, default: DEFAULT_CAN_NAMES }
			}
		},
		start(opts) {
			blocked = (opts && Array.isArray(opts.canNames) && opts.canNames.length ? opts.canNames : DEFAULT_CAN_NAMES).map(String);
			app.setPluginStatus(`dropping own-ship data from ${blocked.join(', ')}`);
			// erst hier registrieren (beim Laden kennt SignalK das Plugin noch nicht)
			unregister = app.registerDeltaInputHandler((delta, next) => {
				if (!blocked.length) return next(delta);
				const out = filterDelta(delta, app.selfContext, blocked);
				if (out !== delta) {
					dropped++;
					if (dropped % 20 === 1) app.setPluginStatus(`dropping own-ship data from ${blocked.join(', ')} – ${dropped} deltas dropped`);
				}
				if (out) next(out);
			});
		},
		stop() {
			blocked = [];
			if (typeof unregister === 'function') unregister();
			unregister = null;
		}
	};
	return plugin;
};
module.exports.filterDelta = filterDelta;
