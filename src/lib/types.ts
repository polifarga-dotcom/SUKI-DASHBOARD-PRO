export type Telemetry = {
	id: number;
	updated_at: string;
	batt_main_soc: number | null;
	batt_main_v: number | null;
	batt_main_a: number | null;
	batt_main_w: number | null;
	batt_main_mode: string | null;
	batt_eng_soc: number | null;
	batt_eng_v: number | null;
	batt_eng_a: number | null;
	solar_p277: number | null;
	solar_p279: number | null;
	solar_p289: number | null;
	solar_p290: number | null;
	solar_p292: number | null;
	solar_total_w: number | null;
	solar_total_a: number | null;
	solar_yield_today_j: number | null;
	solar_yield_yesterday_j: number | null;
	nav_lat: number | null;
	nav_lon: number | null;
	nav_hdg_rad: number | null;
	nav_cog_rad: number | null;   // course over ground (true), radians
	nav_sog_ms: number | null;
	nav_stw_ms: number | null;
	env_depth_m: number | null;
	env_aws_ms: number | null;
	env_awa_rad: number | null;
	env_tws_ms: number | null;
	env_twa_rad: number | null;
	env_pressure_pa: number | null;
	tank_fw: number | null;
	tank_dsl: number | null;
	tank_dsl2: number | null;
	tank_bwm: number | null;
	tank_bwg: number | null;
	temp_salon: number | null;
	temp_fridge: number | null;
	temp_tech: number | null;
	temp_amasb: number | null;
	temp_amabb: number | null;
	temp_water: number | null;
	rig_port: number | null;
	rig_sb: number | null;
	// Primary engine (or port on catamaran)
	eng_rpm: number | null;
	eng_run_sec: number | null;
	eng_temp_k: number | null;
	eng_alt_v: number | null;
	// Starboard engine (catamaran only)
	eng_sb_rpm: number | null;
	eng_sb_run_sec: number | null;
	eng_sb_temp_k: number | null;
	eng_sb_alt_v: number | null;
	rudder_rad: number | null;
	// Wakespeed alternator regulators (electrical.alternator.{0,1}.*, via Victron Cerbo CAN)
	ws_0_alt_v:      number | null;
	ws_0_alt_temp_k: number | null;
	ws_0_field_pct:  number | null;   // field drive ratio 0–1
	ws_0_mode:       string | null;   // "float" | "bulk" | "absorption" | "off" | …
	ws_1_alt_v:      number | null;
	ws_1_alt_temp_k: number | null;
	ws_1_field_pct:  number | null;
	ws_1_mode:       string | null;
	shelly_108: 0 | 1 | null;
	shelly_102: 0 | 1 | null;
	shelly_118: 0 | 1 | null;
	relay_0: 0 | 1 | null;
	relay_1: 0 | 1 | null;
	server_last_check_ok: boolean | null;
	server_last_check_at: string | null;
};

export type AnchorConfig = {
	id: number;
	updated_at: string;
	boat_id: string | null;
	active: boolean;
	lat: number | null;
	lon: number | null;
	radius_m: number;
	chain_length_m: number;
	bearing_deg: number;
	alarm_delay_s: number;
	alarming: boolean;
	telegram_token: string | null;
	telegram_chat_ids: string | null;
	pushover_app_token: string | null;
	pushover_user_keys: string | null;
	cloud_enabled: boolean;   // legacy — used only by local server.py bridge
	shelly_local_url: string | null;  // Pi (chart-proxy) über Tailscale-HTTPS, z. B. https://pi.tailnet.ts.net
	vrm_api_token: string | null;
	vrm_installation_id: number | null;
	inreach_mapshare_id: string | null;
	inreach_mapshare_password: string | null;
	plugin_api_key: string | null;    // SignalK bridge authentication key
	mfd_api_key: string | null;       // MFD (Zeus) anchor client authentication key
	auto_trip_enabled: boolean;       // server-side auto-trip detection on/off
	auto_fast_since:   string | null; // set by log-position when SOG first ≥ 1.5 kn (confirm window)
	logbook_pi_at?:    string | null; // last logbook upload from the boat's Pi (logbook-sync) — Pi records trips then
	// Anchor alarm escalation state (added migration 015)
	alarm_started_at:      string | null; // when drag was first detected (null = not dragging)
	alarm_notify_count:    number;        // how many notifications have fired in this alarm
	alarm_next_notify_at:  string | null; // when to fire the next notification
	alarm_telegram_muted:  boolean;       // true = skip Telegram but keep Pushover + alarm overlay
	// Scope calculation (added migration 102)
	anchor_depth_at_set:   number | null; // water depth when anchor was set (for static scope: chain/depth)
	// Shared bot migration (added migration 20260613)
	telegram_migration_done: boolean | null;
};

export type Boat = {
	id: string;
	name: string;
	created_at: string;
	created_by: string | null;
	unit_system: 'metric' | 'imperial';  // Wave height & distance unit
	time_format: '12h' | '24h';          // Time display format
	engine_count: 1 | 2;                  // Number of engines (1 = mono, 2 = catamaran/twin)
	gps_to_bow_m: number;                 // Distance from GPS receiver to bow (meters)
};

export type BoatMember = {
	boat_id: string;
	user_id: string;
	role: 'admin' | 'viewer';
	invited_by: string | null;
	joined_at: string;
};

export type VRMMppt = {
	name: string;
	instance: number;
	// Output (battery side)
	power_w: number;             // Output power W
	batt_v: number | null;       // Battery voltage V
	batt_i: number | null;       // Battery current A
	batt_p: number | null;       // Battery power W
	// Input (solar side)
	pv_v: number | null;         // PV voltage V
	pv_i: number | null;         // PV current A
	pv_p: number | null;         // PV power W
	// Energy
	yield_today_wh: number;         // Daily yield Wh (user resettable)
	yield_yesterday_wh: number;     // Yesterday's yield Wh
	yield_total_kwh: number | null; // Total yield kWh (system)
	// State & diagnostics
	state: number | null;        // 0=off 2=fault 3=bulk 4=absorb 5=float 7=equalize 252=hub-1
	mppt_mode: number | null;    // MPPT operating mode
	error_code: number | null;   // Error/warning code
	temp_c: number | null;       // Charger temperature °C
	// Metadata
	firmware: string | null;     // Firmware version
	serial: string | null;       // Serial number
};

export type VRMBattery = {
	name: string;
	instance: number;
	soc: number | null;
	v: number | null;
	a: number | null;
	w: number | null;
	temp_c: number | null;
	time_to_go_s: number | null;
	consumed_ah: number | null;
};

export type VRMTempSensor = {
	name: string;
	instance: number;
	celsius: number;
	humidity: number | null;
};

export type VRMData = {
	// Primary battery (instance 0 or first found)
	battery_soc: number | null;
	battery_v: number | null;
	battery_a: number | null;
	battery_w: number | null;
	// All battery monitors
	batteries: VRMBattery[];
	// Solar
	solar_w: number | null;
	solar_a: number | null;
	solar_yield_today_wh: number | null;
	solar_yield_yesterday_wh: number | null;
	mpptsArr: VRMMppt[];
	// AC
	ac_input_v: number | null;
	ac_input_w: number | null;
	ac_output_v: number | null;
	ac_output_w: number | null;
	load_w: number | null;
	vebus_dc_a: number | null;   // VE.Bus DC current (A): positive = inverting, negative = charging
	// Environment
	temperatures: VRMTempSensor[];
	// Tanks
	tanks: { name: string; level: number; instance: number; fluidType: number | null }[];
	// GPS
	gps_lat: number | null;
	gps_lon: number | null;
	gps_speed_ms: number | null;
	gps_course_deg: number | null;
	gps_ts: number | null;
	last_ts: number | null;
};

export type ShellyDevice = {
	id: string;
	name: string;
	type: string | null;
	online: boolean;
	state: 0 | 1 | null;
	updated_at: string;
};

export type UserRole = {
	id: string;
	user_id: string;
	role: 'admin' | 'viewer';
	force_password_change: boolean;
	is_superadmin: boolean;
	created_at: string;
};

export type RelayDevice = 'victron_relay' | 'shelly';

export type LogTrip = {
	id:               string;
	boat_id:          string;
	name:             string | null;
	from_port:        string | null;
	to_port:          string | null;
	started_at:       string;         // ISO
	ended_at:         string | null;  // null = active
	total_nm:         number | null;
	sail_nm:          number | null;
	motor_nm:         number | null;
	sail_time_s:      number | null;   // seconds under sail
	motor_time_s:     number | null;   // seconds under motor
	avg_sog_kn:       number | null;
	max_sog_kn:       number | null;
	engine_hours:       number | null;
	engine_hours_start: number | null; // absolute counter at trip start — for reliable delta
	notes:            string | null;
	skipper?:         string | null;
	crew?:            string | null;
	created_at:       string;
	updated_at?:      string;
	is_auto:          boolean;        // true = started by auto-trip engine
	auto_slow_since:  string | null;  // set by server when speed < 1.5 kn
};

export type LogEntry = {
	id:             string;
	trip_id:        string | null;
	boat_id:        string;
	logged_at:      string;         // ISO
	lat:            number | null;
	lon:            number | null;
	cog_deg:        number | null;
	sog_kn:         number | null;
	distance_nm:    number | null;
	engine_on:        boolean;
	engine_rpm:       number | null;
	engine_hours:     number | null;
	engine_temp_c:    number | null;
	// Starboard / secondary engine (catamaran twin-engine)
	engine_sb_on:     boolean;
	engine_sb_rpm:    number | null;
	engine_sb_hours:  number | null;
	engine_sb_temp_c: number | null;
	sails:          string | null;
	wind_speed_kn:  number | null;
	wind_dir_deg:   number | null;
	apparent_wind_speed_kn:  number | null;
	apparent_wind_angle_deg: number | null;
	baro_hpa:       number | null;
	air_temp_c:     number | null;
	water_temp_c:   number | null;
	depth_m:        number | null;   // water depth at log time
	batt_soc:       number | null;   // battery SOC % (0–100) at log time
	wave_height_m:  number | null;
	wave_period_s:  number | null;
	notes:          string | null;
	sea_state?:     number | null;   // Douglas 0–9
	author?:        string | null;
	kind?:          'p' | 'h' | 'e' | 'n' | null; // Trackpunkt, Stundeneintrag, Ereignis, Notiz (vom Pi)
	source:         'auto' | 'manual';
	created_at:     string;
	updated_at?:    string;
};

export type AnchorHistoryEntry = {
	id: number;
	boat_id: string;
	lat: number;
	lon: number;
	radius_m: number;
	chain_length_m: number;
	bearing_deg: number;
	cleared_at: string;
};

export type InReachPoint = {
  lat: number;
  lon: number;
  speed_kn: number | null;
  course_deg: number | null;
  altitude_m: number | null;
  timestamp: string;        // ISO 8601 UTC
  message: string | null;
  event_type: string | null;
  device_name: string | null;
  in_emergency: boolean;
};

export type TemperatureSensor = {
  id: number;
  boat_id: string;
  instance: number;
  custom_name: string;
  created_at: string;
  updated_at: string;
};

export type SensorAlarm = {
  id: string;
  boat_id: string;
  sensor: string;
  enabled: boolean;
  threshold_value: number | null;
  threshold_direction: 'above' | 'below' | 'deviation';
  hysteresis: number | null;
  grace_period_s: number;
  state: 'ok' | 'grace' | 'alarming';
  grace_started_at: string | null;
  last_alarmed_at: string | null;
  alarm_count: number;
  updated_at: string;
};
