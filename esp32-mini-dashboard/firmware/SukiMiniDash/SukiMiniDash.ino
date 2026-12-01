// SUKI Mini Dashboard — Waveshare ESP32-S3-Touch-LCD-7 (800x480) und -7B (1024x600), eine Firmware für beide
//
// Reines Anzeige-Gerät: holt jede Sekunde den fertig ausgewerteten State vom
// Node-RED-Flow "ESP32 Mini Dashboard" (GET {DASH_URL}/state). Schwellwerte,
// Hysterese, Ankerstatus (Supabase) und Quittierung leben komplett in Node-RED,
// konfigurierbar unter http://192.168.0.100:1880/esp-dash/settings.
//
// Board: ESP32S3 Dev Module, PSRAM: OPI PSRAM, Flash: 8MB, Partition: 8M with spiffs
// Libs:  LovyanGFX 1.2.x, ArduinoJson 7.x

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include "display.h"
#include "logo_vp.h"
#include "logo_neel.h"
#include "logo_suki.h"     // SUKI-Seitenansicht für den Off-Screen
#include "fonts_bold.h"
#include "fonts_7b_r.h"   // 7B: DejaVu Sans 12/17/25/32/52 px (Breite ≈ alte Bitmap-Schriften ×1,28)
#include "fonts_7b_b.h"   // 7B: DejaVu Sans Bold 70/90 px
#include "secrets.h"
#include "SukiWifi.h"   // WLAN: 2 Netze, DHCP/feste IP, Abgleich mit Node-RED, Einrichtungs-WLAN
#if __has_include("fw_version.h")
#include "fw_version.h"  // von build.sh erzeugt: #define FW_VERSION "JJJJ-MM-TT-hhmm"
#endif
#include "ota.h"        // Firmware-Update per WLAN (vom Pi), mit automatischem Rückfall
#ifndef DASH_URL_WIFI1
#define DASH_URL_WIFI1 ""
#endif
// Node-RED-Adresse je WLAN: in WLAN 1 optional eine eigene (z. B. Test-Proxy zu Hause), sonst DASH_URL.
// Makro statt Funktion: eine Funktion hier würde die Arduino-Prototypen vor die struct-Deklarationen ziehen.
#define dashUrl() ((DASH_URL_WIFI1[0] && WiFi.SSID() == WIFI_SSID) ? String(DASH_URL_WIFI1) : String(DASH_URL))

// Alarm-Summer am "Sensor AD"-Stecker (PH2.0: 3V3 / GND / Signal). Über ein MOSFET-Modul
// wird ein 12-V-Piezo geschaltet. In secrets.h überschreibbar, -1 = kein Summer.
#ifndef BUZZER_PIN
#define BUZZER_PIN 6
#endif
#ifndef BUZZER_ACTIVE_HIGH
#define BUZZER_ACTIVE_HIGH 1
#endif

static Gfx fb;  // zeichnet in logischen 800x480-Koordinaten in den Streifenpuffer (bandBuf), 7B nativ 1024x600 (display.h)
// große Werte (Wind, Batterie, Uhr …): geglättete DejaVu Sans Bold statt der dünnen Bitmap-DejaVu (fonts_bold.h)
static lgfx::VLWfont fB56, fB72;   // 40 px wieder dünn (weniger Flash-Lesezugriffe beim Zeichnen)
static lgfx::VLWfont f7r12, f7r17, f7b23, f7b29, f7b47, f7b70, f7b90;   // 7B: geglättet; 9/12 normal, 18/24/40 fett wie im Simulator (Breite ≈ alte Schrift ×1,28)


// ── Farben ──────────────────────────────────────────────────────────────────
// C_WHITE = Haupttext, C_ONRED = Vordergrund in der roten Blinkphase
static uint16_t C_INK = 0;   // echtes Schwarz: Text auf farbigen Flächen (Amber-Knöpfe) — C_BLACK ist der Hintergrund und im Tagmodus weiß
static bool gDay = false;     // weißer Tagmodus aktiv
static uint16_t C_BLACK, C_RED_BG, C_ONRED, C_WHITE, C_GREEN, C_AMBER, C_RED, C_GREY, C_DIM, C_BORDER, C_BLUE,
    C_ZG, C_ZO, C_ZR,  // Rigg-Balken Zonen
    C_BROWN,           // Schwarzwasser-Tank
    C_TFACE, C_TBEZEL, C_TTRACK, C_TVAL, C_TNDL, C_TZG, C_TPILL, C_FUELBAR,  // Drehzahlmesser
    C_WSUN, C_WCLOUD, C_WCLOUD2, C_WRAIN, C_WMOON, C_WMDARK,  // Wetter-Icons
    C_CHFILL, C_CHLINE, C_CHFILL_AL, C_CHLINE_AL,  // Baro-Diagramm
    C_BOX, C_BOXON, C_BOXBRD, C_BOXBRDC, C_FLOW, C_FLOWOFF, C_ARROW, C_ETXT, C_ESUB,  // Energy-Flow-Screen
    C_HDR, C_ACC, C_SEGOFF, C_TWATER, C_TFUEL, C_TDAY, C_ALBG, C_THR;  // B&G-Stil: Kopfleiste, Akzentrot, Tank-Segmente, Alarmfeld, Schwellen-Linie


// ── State (vom Poll-Task geschrieben, vom Render-Loop gelesen) ─────────────
#define NA_I (-32768)
struct ABtn { const char* act; const char* lbl; uint8_t kind; bool confirm; };  // Anker-Aktionsknopf; kind 0 normal, 1 primär, 2 gefahr
struct WxDay {
  char dow[4] = "", date[8] = "", ic[8] = "", txt[16] = "", wd[3] = "";
  char sr[6] = "--", ss[6] = "--", mr[6] = "--", ms[6] = "--";
  int max = NA_I, min = NA_I, ws = NA_I, wg = NA_I, pp = NA_I, mp = NA_I;
  float ps = NAN;
};
struct WxPart {   // Tagesverlauf: MORNING / MIDDAY / EVENING / NIGHT
  char lbl[8] = "", hrs[8] = "", dl[4] = "", ic[8] = "", txt[16] = "", wd[3] = "";
  bool night = false;
  int max = NA_I, min = NA_I, ws = NA_I, wg = NA_I, pp = NA_I;
  float ps = NAN;
};
struct WxNext { char hrs[6] = "", ic[8] = ""; bool night = false; };   // Startseite: nächste 3 × 6 h
struct EMppt { char n[15] = ""; int w = NA_I; float kwh = NAN; };          // einzelner Solarregler
struct EBat { char n[17] = ""; int soc = NA_I; float v = NAN; };            // weitere Batterie (z. B. Starter)
struct TankV {
  char name[16] = "", kind[6] = "", st[6] = "na";
  int pct = NA_I, l = NA_I, cap = NA_I;
};
// AIS (Screen 6): eigener globaler Block, damit DashState-Kopien auf dem Stack klein bleiben
struct AisT {
  char m[10] = "", nm[18] = "", cs[9] = "", ty[16] = "", dest[16] = "", nav[16] = "";
  float e = 0, n = 0, sog = NAN, d = NAN, cpa = NAN, tcpa = NAN;
  int16_t cog = NA_I, hdg = NA_I, b = NA_I, len = NA_I, age = 0;
  uint8_t st = 0;   // 0 ok, 1 warn, 2 alarm
  bool stale = false;
};
struct AisState {
  bool ok = false, own = false, alarmKey = false, onlyAlarm = false;
  char mode[10] = "cruising";
  float thr = NAN, cn = 0.5f, on = 2, ownSog = NAN;
  int ownCog = 0, n = 0, alarms = 0, nt = 0, up = NA_I;   // up = Heading-up-Winkel, NA_I = Nord oben
  char upSrc[4] = "N";
  AisT t[30];
};
struct DashState {
  bool valid = false;
  char status[8] = "warn";
  bool blink = false, acked = false, night = false;
  uint8_t mode = 1;    // 0 Tag (weiß), 1 Dämmerung, 2 Nacht — kommt von Node-RED, gilt für alle Anzeigen
  uint8_t bri = 100;   // Helligkeit in %: lokal je Modus (briLocal), 7B per Backlight, altes 7" per Farbdimmung
  char beep[6] = "off";
  char time[8] = "--:--", date[16] = "";
  char utc[8] = "";
  char msg[200] = "";
  char wNow[24] = "", wNx[24] = "", wAt[6] = ""; bool wSoon = false;   // Wachplan (nur Anzeige)
  struct WEv { uint8_t d, lane; uint16_t a, b, col; int16_t rb, ra; char l[24]; };   // rb/ra = Pause davor/danach (min, -1 unbekannt)     // Wachkalender: Tag 0–2, Minuten ab 00:00 Ortszeit
  WEv wEv[60]; uint8_t wN = 0, wLanes = 1; int16_t wNowMin = -1; char wDays[3][8] = {"", "", ""};
  char battSt[8] = "na";
  int battSoc = -1, battThr = -1;
  float battV = NAN, battA = NAN;
  char waterSt[8] = "na";
  int waterPct = -1, waterL = -1, waterCap = -1, waterThr = -1;
  char windSt[8] = "na";
  char windSrc[6] = "";
  float windKn = NAN, windMax = NAN, windTr = NAN;
  int windThr = -1, windWin = 0, windN = 0;
  float windHist[60];
  char ancSt[8] = "na";
  bool ancAct = false, ancCloud = false;
  int ancDist = -1, ancRad = -1;
  char baroSt[8] = "na";
  float baroHpa = NAN, baroD = NAN;
  int baroThr = -1, baroWin = 0, baroN = 0;
  float baroHist[60];
  // Wetter (Screen 3)
  bool wOk = false, wOld = false, cNight = false;
  char wUpd[6] = "", cIc[8] = "", cTxt[16] = "", cWd[3] = "", mpn[18] = "";
  int cT = NA_I, cWs = NA_I, cWg = NA_I, mp = NA_I, nDays = 0;
  WxDay today, days[3];
  WxPart parts[4];
  int nParts = 0;
  WxNext nx[3];
  int nNx = 0, dewTd = NA_I;
  char dewLvl[6] = "";
  // SOS / VHF-Notruf (Screen 8)
  char sosName[12] = "SUKI", sosCs[10] = "", sosMmsi[14] = "", sosPhon[64] = "", sosLat[48] = "", sosLon[48] = "", sosUtc[16] = "", sosDesc[44] = "";
  int sosPob = 2;
  // Tanks (Screen 1, Box links) — 4 oder 5 mit Tagestank
  TankV tanks[5];
  int nTanks = 0;
  // Segeln (Screen 5)
  float sAws = NAN, sTws = NAN, sStw = NAN, sSog = NAN, rigP = NAN, rigS = NAN, rigWarn = 3.2f, rigAlarm = 4.2f, rigScale = 5;
  int sAwa = NA_I, sTwa = NA_I, sTwd = NA_I, sHdg = NA_I, sWin = 0, sAwsN = 0;
  bool sTwCalc = false;
  float sAwsMax = NAN, sAwsHist[60];
  char rigPst[8] = "na", rigSst[8] = "na";
  bool rigOnlyAlarm = false, engOnlyAlarm = false, stormOnlyAlarm = false;
  bool stormNote = false;   // gelbe Gewitterwarnung angezeigt, per Tipp 4 h quittierbar
  bool warnAck = false;     // quittierbare Warnung (z. B. "No day tank data"), per Tipp quittierbar
  bool classicDial = false;
  int closeFrom = 30, closeTo = 50;  // Am-Wind-Sektoren (° AWA)   // alle aktiven Alarme sind Rigg-Alarme → Segel-Screen zeigen
  // Anker-Screen (Screen 7)
  int aChainDb = NA_I, aBrgDb = NA_I, aHdg = NA_I, aBtoa = NA_I, aTrackN = 0;
  float aDepth = NAN, aScope = NAN, aLat = NAN, aLon = NAN, aBlat = NAN;
  bool aAlarming = false, aMuted = false, aHasLast = false, aHasBoff = false;
  int aBoffE = 0, aBoffN = 0;
  int16_t aTrack[120][2];
  // Motor (Screen 4)
  bool mOn = false, mTempLive = false, mEst = false;
  int mRpm = NA_I, mMax = 3000, mRed = 2500, mG0 = 1800, mG1 = 2200, mTemp = NA_I, mFuelPct = NA_I, mFuelL = NA_I, mFuelCap = NA_I, mRangeNm = NA_I;
  bool mDay = false; int mDayPct = NA_I, mDayL = NA_I, mTotalL = NA_I; char mDaySt[8] = "na";   // Tagestank + Summe Diesel
  bool mRangePlan = false; float mPlanLph = 4, mPlanSog = 5.5f;   // Motor aus: Reichweite mit festem Planwert
  float mSvcLeft = NAN; int mSvcInt = 0;   // Motor-Service: Reststunden (negativ = überfällig), Intervall
  float mHrs = NAN, mLph = NAN, mRangeH = NAN, mSog = NAN, mAws = NAN, mWtemp = NAN;
  int mAwa = NA_I, mTwarn = 90, mTalarm = 95;
  char mTst[8] = "na";
  // Victron Energy Flow (NA_I = kein Wert)
  bool eOk = false, shoreOn = false;
  int shoreW, shoreV, invW, acW, pvW, batSoc, batW, dcW;
  float pvToday = NAN, batV = NAN, batA = NAN, pvA = NAN, pvYest = NAN;
  char batName[17] = "";
  EMppt mppt[6]; int nMppt = 0;
  EBat ebat[3]; int nEbat = 0;
  int16_t pvHist[60], acHist[60], dcHist[60]; int pvHn = 0, acHn = 0, dcHn = 0;   // 10-min-Verlauf (W), INT16_MIN = Lücke
  float batHist[60]; int batHn = 0;   // Batteriestrom (A), 10 min, Hintergrund der Batterie auf Screen 1
  char invSt[16] = "--", batSt[14] = "--", batTtg[12] = "";
};
static DashState S;
static AisState AIS, aisR;   // AIS: vom Poll-Task geschrieben / Kopie für das Rendering

struct ChartScale { float mn, mx; int top, bot; bool ok; };   // Skala eines Verlaufsdiagramms (für Schwellen-Linien)
static void fbShift(int dy);
// B&G-Stil: Rahmen und Flächen eckig (der übergebene Radius wird ignoriert). Auf dem 7B (1024×600) kleiner
// Eckradius von 4 px nativ und nur eine Linie: die innere Linie eines Doppelrahmens (1 px eingerückt) entfällt.
static int sqLast[4] = {-99, -99, 0, 0};
// Tagmodus: Box-Rahmen eines Bildes werden gemerkt; im nächsten Bild liegen darunter grauer Grund + weiße Boxflächen
// (wie Venus OS). shortcut: eine Bildlänge Verzug beim Seitenwechsel, solange reicht die gemerkte Geometrie.
struct BoxR { int16_t x, y, w, h; };
static BoxR boxCur[24], boxPrev[24];
static uint8_t nBoxCur = 0, nBoxPrev = 0;
static int boxPage = -1;
static inline void boxNote(int x, int y, int w, int h) {
  if (!gDay || w < 40 || h < 30 || y < 48) return;
  for (int i = 0; i < nBoxCur; i++) {
    const BoxR& b = boxCur[i];
    if (x >= b.x && y >= b.y && x + w <= b.x + b.w && y + h <= b.y + b.h) return;   // schon da oder innen liegend
  }
  if (nBoxCur < 24) boxCur[nBoxCur++] = {(int16_t)x, (int16_t)y, (int16_t)w, (int16_t)h};
}
static inline void sqRect(int x, int y, int w, int h, int r, uint16_t c) {
  boxNote(x, y, w, h);
  if (!is7B) { fb.drawRect(x, y, w, h, c); return; }
  bool inner = x == sqLast[0] + 1 && y == sqLast[1] + 1 && w == sqLast[2] - 2 && h == sqLast[3] - 2;
  sqLast[0] = x; sqLast[1] = y; sqLast[2] = w; sqLast[3] = h;
  if (inner) return;
  if (r > 0 && w >= 8 && h >= 8) fb.s.drawRoundRect(fb.X(x), fb.Y(y), fb.W(x, w), fb.H(y, h), 4, c); else fb.drawRect(x, y, w, h, c);
}
static inline void sqFill(int x, int y, int w, int h, int r, uint16_t c) {
  if (is7B && r > 0 && w >= 8 && h >= 8) fb.s.fillRoundRect(fb.X(x), fb.Y(y), fb.W(x, w), fb.H(y, h), 4, c); else fb.fillRect(x, y, w, h, c);
}

// Weiche, dicke Linie, die den aktuellen Clip-Bereich respektiert. LovyanGFX' drawWideLine setzt intern einen
// eigenen Clip und danach clearClipRect() — beim Streifen-Rendering schrieb danach alles über den Puffer hinaus.
static void fbWideLine(float ax, float ay, float bx, float by, float r, uint16_t c) {
  // in nativen Pixeln rechnen (7B: Endpunkte ×1,28/×1,25), damit die Kantenglättung pixelgenau bleibt
  ax = fb.XF(ax); bx = fb.XF(bx); ay = fb.YF(ay); by = fb.YF(by); r = fb.YF(r);
  int32_t cx, cy, cw, ch;
  fb.s.getClipRect(&cx, &cy, &cw, &ch);
  if (cw <= 0 || ch <= 0) return;
  int x0 = max((int)floorf(fminf(ax, bx) - r - 1), (int)cx), x1 = min((int)ceilf(fmaxf(ax, bx) + r + 1), (int)(cx + cw - 1));
  int y0 = max((int)floorf(fminf(ay, by) - r - 1), (int)cy), y1 = min((int)ceilf(fmaxf(ay, by) + r + 1), (int)(cy + ch - 1));
  if (x0 > x1 || y0 > y1) return;
  const float dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, rr = r + 0.5f;
  for (int y = y0; y <= y1; y++)
    for (int x = x0; x <= x1; x++) {
      float t = l2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      float ex = x - (ax + t * dx), ey = y - (ay + t * dy);
      float a = rr - sqrtf(ex * ex + ey * ey);
      if (a <= 0.02f) continue;
      if (a >= 0.98f) fb.s.drawPixel(x, y, c);
      else fb.s.fillRectAlpha(x, y, 1, 1, (uint8_t)(a * 255), c);
    }
}
static SemaphoreHandle_t sMutex;
static volatile uint32_t lastOkMs = 0;
#define RX_MAX 16384   // Empfangspuffer für /state im internen RAM
static volatile uint32_t dataRev = 0;
static volatile bool ackRequested = false;
static volatile int8_t modeRequest = -1;   // -1 = nichts, 0..2 = Modus an Node-RED senden
static const char* const MODE_NAME[] = {"day", "dusk", "night"};
// Helligkeit je Modus, nur in diesem Display gespeichert (NVS "bri"); Leiste über die Sonne in der Kopfleiste
static uint8_t briLocal[3] = {100, 90, 40};
static uint32_t briOpenMs = 0;            // Leiste sichtbar bis 5 s nach dem letzten Tipp
static bool briDirty = false;
static bool briOpen() { return briOpenMs && millis() - briOpenMs < 5000; }
// Service-Zähler-Dialog (Motor-Screen, Tipp auf HOURS): Stunde mit ▲/▼ wählen, RESET schickt svcAt an Node-RED
static bool svcDlg = false;
static int svcVal = 0, svcMax = 0;
static uint32_t svcDlgMs = 0;
static volatile int svcRequest = -1;
static uint32_t localModeMs = 0;           // lokale Vorschau bis Node-RED bestätigt
static uint8_t localModeVal = 1;
static void briSave() {
  Preferences p; p.begin("bri", false);
  for (int i = 0; i < 3; i++) p.putUChar(MODE_NAME[i], briLocal[i]);
  p.end(); briDirty = false;
}
static void briLoad() {
  Preferences p; p.begin("bri", true);
  for (int i = 0; i < 3; i++) briLocal[i] = constrain(p.getUChar(MODE_NAME[i], briLocal[i]), 10, 100);
  p.end();
}
// ANCHOR UP: 1. Tipp = bestätigen, 2. Tipp innerhalb 4 s = systemweit einholen (Supabase silence_alarm)
enum { AUP_IDLE, AUP_CONFIRM, AUP_BUSY, AUP_ERR };
static volatile uint8_t aupState = AUP_IDLE;
static volatile uint32_t aupUntil = 0;
static volatile bool anchorUpRequested = false;
#define AUP_X0 551
#define AUP_X1 776
#define AUP_Y0 186
#define AUP_Y1 222
static bool showSettings = false;
static bool offMode = false;     // „Off“-Screen: schwarz, nur Uhrzeit schwach; Tipp → Screen 1, Alarm weckt
static bool sosPanPan = false;   // SOS-Screen: false = MAYDAY, true = PAN PAN
static uint8_t sosStep = 0;      // 0 = CALL, 1 = POSITION, 2 = SITUATION
// Anker-Screen: lokale Einstellungen (Vorschau) + ausstehende Aktion an Node-RED
static int aRad = -1, aChain = 0, aBrg = 0;
static bool aBrgManual = false, aLocalInit = false;
static float aZoom = 1.0f;
static char aConfirm[10] = "";          // Aktion, die auf den 2. Tipp wartet
static uint32_t aConfirmUntil = 0;
static uint32_t aSaveAt = 0;             // verzögertes Speichern bei aktivem Anker
static char aSaveKind[8] = "";
static char aMsg[32] = "";
static uint32_t aMsgUntil = 0;
static volatile bool aReqPending = false, aReqBusy = false;
static char aReqBody[160] = "";
static uint32_t settingsOpenedMs = 0;  // QR-Code-Seite mit Link zu den Node-RED-Settings
static uint8_t page = 1;         // 1 = Übersicht, 2 = Victron Energy Flow, 3 = Wetter, 4 = Motor, 5 = Segeln, 6 = AIS, 7 = Anker, 8 = SOS (per Wischen oder Rettungsring-Knopf)
static uint32_t localAckMs = 0;
static const float aisRanges[] = {0.25f, 0.5f, 1, 2, 4, 8, 12, 24};
static int8_t aisRangeIdx = 3;           // 2 NM
static char aisSel[10] = "";             // angetippte MMSI
static volatile bool aisModePending = false;
static char aisModeReq[10] = "";
static int16_t aisPts[30][2]; static int aisPtN = 0; static char aisPtM[30][10];
// Radar (Seite 9): Rundraster vom Pi (/esp-dash/api/radar, mayara → Node-RED), Doppelpuffer im PSRAM
#define RAD_NA 512
#define RAD_NR 192
#define RAD_BYTES (RAD_NA * RAD_NR / 2)
static uint8_t* radBuf[2] = {nullptr, nullptr};   // [0] = Anzeige, [1] = Empfang (getauscht unter sMutex)
static volatile uint32_t radRange = 0, radAge = 0xFFFFFFFF, radRxMs = 0;
static volatile bool radLive = false, radSelB = false;   // vom Pi: gewählter Bereich sendet / HALO B gewählt
static volatile int8_t radSelRequest = -1;                // Tipp auf die Statusecke: 0 = A, 1 = B an Node-RED senden
static uint16_t* radQ = nullptr;   // Viertelkreis-Tabelle: je |dx|,|dy| Richtung im Viertel (obere 8 Bit) + Entfernungsstufe (255 = außerhalb)
static const uint8_t PAGE_ORDER[] = {1, 2, 3, 4, 5, 6, 9, 7, 10, 8};   // Wisch-Reihenfolge: Radar hinter AIS, Wachkalender hinter Anker
static const int NPG = sizeof(PAGE_ORDER);
  // unterdrückt Blinken kurz bis zur Bestätigung von Node-RED

// Modi: 0 Tag (weißer Hintergrund, schwarze Schrift), 1 Dämmerung (schwarz/weiß/grün), 2 Nacht (schwarz/rot,
// Nachtsicht schonen). Alarm blinkt dunkelrot.
static void applyPalette(uint8_t mode) {
  auto c = [](uint8_t r, uint8_t g, uint8_t b) { return lgfx::color565(r, g, b); };
  const bool night = mode == 2;
  gDay = mode == 0;
  C_BLACK = c(0, 0, 0);
  if (gDay) {
    C_BLACK = c(255, 255, 255);
    C_RED_BG = c(208, 0, 0);   C_ONRED = c(255, 255, 255); C_WHITE = c(0, 0, 0);
    C_GREEN = c(0, 150, 60);   C_AMBER = c(205, 125, 0);   C_RED = c(210, 20, 20);
    C_GREY = c(80, 80, 80);    C_DIM = c(125, 125, 125);   C_BORDER = c(200, 200, 200);
    C_BLUE = c(0, 110, 210);
    C_ZG = c(200, 236, 210);   C_ZO = c(252, 226, 180);    C_ZR = c(250, 205, 205);   C_BROWN = c(121, 85, 72);
    C_TFACE = c(246, 246, 246); C_TBEZEL = c(170, 170, 170); C_TTRACK = c(224, 224, 224); C_TVAL = c(0, 120, 200);
    C_TNDL = c(220, 30, 30);   C_TZG = c(0, 160, 70);      C_TPILL = c(236, 236, 236); C_FUELBAR = c(220, 150, 0);
    C_WSUN = c(240, 170, 0);   C_WCLOUD = c(150, 156, 162); C_WCLOUD2 = c(112, 118, 124);
    C_WRAIN = c(0, 110, 210);  C_WMOON = c(120, 118, 96);  C_WMDARK = c(226, 226, 226);
    C_CHFILL = c(232, 232, 232); C_CHLINE = c(150, 150, 150);
    C_CHFILL_AL = c(250, 215, 215); C_CHLINE_AL = c(200, 60, 60);
    // Energy im Tagmodus wie Venus OS (Cerbo GX, gui-v2 hell): weiße Boxen, blaue Ränder/Linien, warmgrauer Grund
    C_BOX = c(255, 255, 255);  C_BOXON = c(255, 255, 255); C_BOXBRD = c(70, 125, 193);
    C_BOXBRDC = c(70, 125, 193); C_FLOW = c(70, 125, 193);  C_FLOWOFF = c(169, 192, 221);
    C_ARROW = c(70, 125, 193); C_ETXT = c(39, 38, 34);     C_ESUB = c(100, 99, 95);
    C_HDR = c(238, 238, 238);  C_ACC = c(215, 38, 45);     C_SEGOFF = c(226, 226, 226);
    C_TWATER = c(30, 120, 210); C_TFUEL = c(220, 140, 0);  C_TDAY = c(220, 160, 40);
    C_ALBG = c(255, 226, 226); C_THR = c(200, 60, 60);
  } else if (!night) {
    C_RED_BG = c(208, 0, 0);   C_ONRED = c(255, 255, 255); C_WHITE = c(255, 255, 255);
    C_GREEN = c(34, 197, 94);  C_AMBER = c(232, 163, 23);  C_RED = c(255, 59, 59);
    C_GREY = c(154, 154, 154); C_DIM = c(106, 106, 106);   C_BORDER = c(42, 42, 42);
    C_BLUE = c(42, 157, 244);
    C_ZG = c(0, 44, 18);       C_ZO = c(54, 34, 0);        C_ZR = c(64, 8, 8);        C_BROWN = c(121, 85, 72);
    C_TFACE = c(16, 16, 16);   C_TBEZEL = c(58, 58, 58);   C_TTRACK = c(28, 28, 28);  C_TVAL = c(79, 195, 247);
    C_TNDL = c(255, 59, 48);   C_TZG = c(0, 200, 83);      C_TPILL = c(17, 17, 17);   C_FUELBAR = c(255, 196, 0);
    C_WSUN = c(255, 196, 0);   C_WCLOUD = c(200, 205, 210); C_WCLOUD2 = c(138, 144, 150);
    C_WRAIN = c(42, 157, 244); C_WMOON = c(232, 228, 200); C_WMDARK = c(42, 42, 42);
    C_CHFILL = c(12, 12, 12);  C_CHLINE = c(74, 74, 74);   // Verläufe gedämpft grau (B&G), das Panel hebt dunkle Töne an
    C_CHFILL_AL = c(40, 6, 8); C_CHLINE_AL = c(150, 40, 44);
    // B&G-Stil: schwarze Felder statt Victron-Blau, Fluss weiß
    C_BOX = c(0, 0, 0);        C_BOXON = c(11, 11, 11);    C_BOXBRD = c(42, 42, 42);
    C_BOXBRDC = c(58, 58, 58); C_FLOW = c(255, 255, 255);  C_FLOWOFF = c(30, 30, 30);
    C_ARROW = c(255, 255, 255); C_ETXT = c(255, 255, 255); C_ESUB = c(154, 154, 154);
    C_HDR = c(11, 11, 11);     C_ACC = c(215, 38, 45);     C_SEGOFF = c(30, 30, 30);
    C_TWATER = c(47, 143, 224); C_TFUEL = c(232, 163, 23); C_TDAY = c(245, 199, 107);
    C_ALBG = c(26, 4, 5);      C_THR = c(122, 28, 28);
  } else {
    C_RED_BG = c(144, 0, 0);   C_ONRED = c(0, 0, 0);       C_WHITE = c(192, 0, 0);
    C_GREEN = c(208, 0, 0);    C_AMBER = c(208, 64, 0);    C_RED = c(255, 32, 32);
    C_GREY = c(150, 0, 0);     C_DIM = c(112, 0, 0);       C_BORDER = c(64, 0, 0);
    C_BLUE = c(176, 0, 0);
    C_ZG = c(20, 0, 0);        C_ZO = c(34, 0, 0);         C_ZR = c(54, 0, 0);        C_BROWN = c(112, 0, 0);
    C_TFACE = c(8, 0, 0);      C_TBEZEL = c(48, 0, 0);     C_TTRACK = c(26, 0, 0);    C_TVAL = c(144, 0, 0);
    C_TNDL = c(224, 0, 0);     C_TZG = c(96, 0, 0);        C_TPILL = c(10, 0, 0);     C_FUELBAR = c(160, 0, 0);
    C_WSUN = c(192, 0, 0);     C_WCLOUD = c(112, 0, 0);     C_WCLOUD2 = c(80, 0, 0);
    C_WRAIN = c(192, 0, 0);    C_WMOON = c(192, 0, 0);      C_WMDARK = c(32, 0, 0);
    C_CHFILL = c(24, 0, 0);    C_CHLINE = c(96, 0, 0);     C_CHFILL_AL = c(48, 0, 0); C_CHLINE_AL = c(150, 0, 0);
    C_BOX = c(26, 0, 0);       C_BOXON = c(74, 0, 0);      C_BOXBRD = c(64, 0, 0);
    C_BOXBRDC = c(96, 0, 0);   C_FLOW = c(160, 0, 0);      C_FLOWOFF = c(32, 0, 0);
    C_ARROW = c(208, 0, 0);    C_ETXT = c(192, 0, 0);      C_ESUB = c(144, 0, 0);
    C_HDR = c(0, 0, 0);        C_ACC = c(112, 0, 0);       C_SEGOFF = c(26, 0, 0);
    C_TWATER = c(160, 0, 0);   C_TFUEL = c(160, 0, 0);     C_TDAY = c(160, 0, 0);
    C_ALBG = c(30, 0, 0);      C_THR = c(160, 0, 0);
  }
}

// ── CH422G IO-Expander + GT911 Touch ────────────────────────────────────────
static uint8_t gtAddr = 0;

static void ch422Write(uint8_t addr, uint8_t val) {
  Wire.beginTransmission(addr);
  Wire.write(val);
  Wire.endTransmission();
}

// 7B: IO-Expander (Adresse 0x24) mit Registern 0x02 Modus, 0x03 Ausgänge, 0x05 PWM (Waveshare io_extension.c).
// Ausgänge: EXIO1 Touch-Reset, EXIO2 Backlight, EXIO3 LCD-Reset, EXIO5 USB_SEL (LOW = USB), EXIO6 LCD_VDD_EN.
static uint8_t exOut = 0;
static void exWrite(uint8_t reg, uint8_t v) {
  Wire.beginTransmission(0x24);
  Wire.write(reg); Wire.write(v);
  Wire.endTransmission();
}
static void exSet(uint8_t v) { exOut = v; exWrite(0x03, v); }

// Helligkeit 10..100 % als echte Hintergrundbeleuchtung (nur 7B; das alte Board dimmt per dimBand())
static void backlightPct(uint8_t pct) {
  static uint8_t last = 0;
  if (!is7B || pct == last) return;
  last = pct;
  exWrite(0x05, (100 - pct) * 255 / 100);   // PWM ist invertiert: 0 = volle Helligkeit, 255 = aus
}

static void backlightOn() {
  if (is7B) exSet(exOut | 0x4E);
  else ch422Write(0x38, 0x0E);   // Backlight + LCD- und Touch-Reset inaktiv, USB_SEL = USB
}

static void boardInit() {
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, 400000);
  // Board erkennen: der CH422G des alten 7"-Boards antwortet auch auf 0x38, der Expander des 7B nur auf 0x24
  Wire.beginTransmission(0x38);
  is7B = Wire.endTransmission() != 0;
  Serial.printf("Board: Waveshare ESP32-S3-Touch-LCD-%s\n", is7B ? "7B (1024x600)" : "7 (800x480)");
  if (is7B) {   // gleiche Reset-Folge wie unten, nur über die Register des 7B-Expanders
    exWrite(0x02, 0xFF);           // alle Pins Ausgang
    exSet(0x40);                   // nur Panel-Versorgung an: LCD-Reset aktiv, Backlight aus, Touch-Reset aktiv
    delay(30);
    exSet(0x48);                   // LCD-Reset loslassen
    delay(120);
    pinMode(PIN_TOUCH_INT, OUTPUT);
    digitalWrite(PIN_TOUCH_INT, LOW);
    delay(100);
    exSet(0x4A);                   // Touch-Reset loslassen (INT=LOW → GT911-Adresse 0x5D)
    delay(200);
    pinMode(PIN_TOUCH_INT, INPUT);
  } else {
    // Sequenz aus dem Waveshare-Demo: Ausgänge aktivieren, Touch-Reset mit INT=LOW
    // (→ GT911-Adresse 0x5D), Backlight + LCD-Reset high.
    // CH422G-Ausgänge: EXIO1 Touch-Reset, EXIO2 Backlight, EXIO3 LCD-Reset, EXIO5 USB_SEL.
    // USB_SEL bleibt LOW (= USB-Buchse am ESP32, nicht CAN): so bleibt der USB-Port für Log und Flashen nutzbar.
    // Sauberer Panel-Reset: LCD-Reset kurz LOW, dann HIGH, Backlight erst nach dem ersten fertigen Bild an.
    // Ohne Reset-Puls startete das Panel manchmal mit verschobenem Spaltenzähler → Pixelfehler vom linken Rand.
    ch422Write(0x24, 0x01);
    ch422Write(0x38, 0x00);          // alles LOW: LCD-Reset aktiv, Backlight aus, Touch-Reset aktiv
    delay(30);
    ch422Write(0x38, 0x08);          // LCD-Reset loslassen (Backlight noch aus)
    delay(120);
    pinMode(PIN_TOUCH_INT, OUTPUT);
    digitalWrite(PIN_TOUCH_INT, LOW);
    delay(100);
    ch422Write(0x38, 0x0A);          // Touch-Reset loslassen (INT=LOW → GT911-Adresse 0x5D)
    delay(200);
    pinMode(PIN_TOUCH_INT, INPUT);
  }

  for (uint8_t a : {0x5D, 0x14}) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission() == 0) { gtAddr = a; break; }
  }
  Serial.printf("GT911 touch: %s (0x%02X)\n", gtAddr ? "gefunden" : "NICHT gefunden", gtAddr);
}

static bool touchRead(int& tx, int& ty) {
  if (!gtAddr) return false;
  Wire.beginTransmission(gtAddr);
  Wire.write(0x81); Wire.write(0x4E);
  if (Wire.endTransmission() != 0) return false;
  if (Wire.requestFrom(gtAddr, (uint8_t)1) != 1) return false;
  uint8_t st = Wire.read();
  if (!(st & 0x80)) return false;  // noch keine neuen Daten
  bool down = (st & 0x0F) > 0;
  if (down) {  // erster Touchpunkt: X/Y ab Register 0x8150
    Wire.beginTransmission(gtAddr);
    Wire.write(0x81); Wire.write(0x50);
    Wire.endTransmission();
    if (Wire.requestFrom(gtAddr, (uint8_t)4) == 4) {
      tx = Wire.read(); tx |= Wire.read() << 8;
      ty = Wire.read(); ty |= Wire.read() << 8;
      if (is7B) { tx = tx * 800 / 1024; ty = ty * 480 / 600; }   // Bedienlogik rechnet in 800x480
    }
  }
  Wire.beginTransmission(gtAddr);  // Status-Register zurücksetzen
  Wire.write(0x81); Wire.write(0x4E); Wire.write(0x00);
  Wire.endTransmission();
  return down;
}

// ── Summer ─────────────────────────────────────────────────────────────────
static void buzzer(bool on) {
  if (BUZZER_PIN < 0) return;
  static int8_t last = -1;
  if (last == (int8_t)on) return;
  last = on;
  digitalWrite(BUZZER_PIN, on == (bool)BUZZER_ACTIVE_HIGH ? HIGH : LOW);
}

// full: an während der roten Blinkphase — short: 80 ms Pieps alle 2 s
static void updateBuzzer(const char* mode, uint32_t now) {
  if (!strcmp(mode, "full")) buzzer((now / 500) % 2);
  else if (!strcmp(mode, "short")) buzzer(now % 2000 < 80);
  else buzzer(false);
}

// ── Netzwerk (eigener Task auf Core 0, blockiert das Rendering nicht) ──────
// JSON-Verarbeitung im internen RAM: größere malloc-Blöcke landen sonst im PSRAM, aus dem das Panel sein Bild liest
struct InternalAllocator : ArduinoJson::Allocator {
  // 7B hat wegen der größeren Puffer weniger internes RAM frei: dann ins PSRAM ausweichen statt den State zu verwerfen
  void* allocate(size_t n) override {
    void* p = heap_caps_malloc(n, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    return p ? p : heap_caps_malloc(n, MALLOC_CAP_SPIRAM);
  }
  void deallocate(void* p) override { heap_caps_free(p); }
  void* reallocate(void* p, size_t n) override {
    void* q = heap_caps_realloc(p, n, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    return q ? q : heap_caps_realloc(p, n, MALLOC_CAP_SPIRAM);
  }
};
static InternalAllocator jsonAlloc;

static void parseState(const char* body, size_t len) {
  JsonDocument doc(&jsonAlloc);
  if (deserializeJson(doc, body, len)) return;
  DashState n;
  n.valid = true;
  strlcpy(n.status, doc["status"] | "warn", sizeof(n.status));
  n.blink = doc["blink"] | false;
  n.acked = doc["acked"] | false;
  n.night = doc["night"] | false;
  {
    const char* md = doc["mode"] | "";
    n.mode = !strcmp(md, "day") ? 0 : !strcmp(md, "dusk") ? 1 : !strcmp(md, "night") ? 2 : (n.night ? 2 : 1);
    n.night = n.mode == 2;
  }
  strlcpy(n.beep, doc["beep"] | "off", sizeof(n.beep));
  strlcpy(n.time, doc["time"] | "--:--", sizeof(n.time));
  strlcpy(n.utc, doc["utc"] | "", sizeof(n.utc));
  strlcpy(n.date, doc["date"] | "", sizeof(n.date));
  strlcpy(n.msg, doc["msg"] | "", sizeof(n.msg));
  JsonObject wpl = doc["wplan"];
  if (!wpl.isNull()) { strlcpy(n.wNow, wpl["now"] | "", sizeof(n.wNow)); strlcpy(n.wNx, wpl["nx"] | "", sizeof(n.wNx)); strlcpy(n.wAt, wpl["at"] | "", sizeof(n.wAt)); n.wSoon = wpl["soon"] | false; }
  JsonObject wc = doc["wcal"];   // nur auf dem Kalender-Screen (?cal=1)
  if (!wc.isNull()) {
    n.wLanes = constrain((int)(wc["lanes"] | 1), 1, 4); n.wNowMin = wc["nowMin"] | -1;
    for (int i = 0; i < 3; i++) strlcpy(n.wDays[i], wc["days"][i] | "", sizeof(n.wDays[i]));
    for (JsonVariant v : wc["ev"].as<JsonArray>()) {
      if (n.wN >= 60) break;
      JsonArray e = v.as<JsonArray>();
      auto& w = n.wEv[n.wN++];
      w.d = constrain((int)(e[0] | 0), 0, 2); w.a = constrain((int)(e[1] | 0), 0, 1440); w.b = constrain((int)(e[2] | 0), 0, 1440);
      long hx = strtol((e[3] | "#888888") + 1, nullptr, 16);
      w.col = lgfx::color565((hx >> 16) & 255, (hx >> 8) & 255, hx & 255);
      strlcpy(w.l, e[4] | "", sizeof(w.l)); w.lane = constrain((int)(e[5] | 0), 0, 3); w.rb = e[6] | -1; w.ra = e[7] | -1;
    }
  }

  JsonObject b = doc["batt"];
  strlcpy(n.battSt, b["st"] | "na", sizeof(n.battSt));
  n.battSoc = b["soc"] | -1;
  n.battV = b["v"] | NAN;
  n.battA = b["a"] | NAN;
  n.battThr = b["thr"] | -1;

  JsonObject f = doc["water"];
  strlcpy(n.waterSt, f["st"] | "na", sizeof(n.waterSt));
  n.waterPct = f["pct"] | -1;
  n.waterL = f["l"] | -1;
  n.waterCap = f["cap"] | -1;
  n.waterThr = f["thr"] | -1;

  JsonObject w = doc["wind"];
  strlcpy(n.windSt, w["st"] | "na", sizeof(n.windSt));
  strlcpy(n.windSrc, w["src"] | "", sizeof(n.windSrc));
  n.windKn = w["kn"] | NAN;
  n.windMax = w["max"] | NAN;
  n.windTr = w["tr"] | NAN;
  n.windThr = w["thr"] | -1;
  n.windWin = w["win"] | 0;
  n.windN = 0;
  for (JsonVariant v : w["hist"].as<JsonArray>()) {
    if (n.windN >= 60) break;
    n.windHist[n.windN++] = v.isNull() ? NAN : v.as<float>();
  }

  JsonObject a = doc["anchor"];
  strlcpy(n.ancSt, a["st"] | "na", sizeof(n.ancSt));
  n.ancAct = a["act"] | false;
  n.ancCloud = a["cloud"] | false;
  n.ancDist = a["dist"] | -1;
  n.ancRad = a["rad"] | -1;

  JsonObject p = doc["baro"];
  strlcpy(n.baroSt, p["st"] | "na", sizeof(n.baroSt));
  n.baroHpa = p["hpa"] | NAN;
  n.baroD = p["d"] | NAN;
  n.baroThr = p["thr"] | -1;
  n.baroWin = p["win"] | 0;
  n.baroN = 0;
  for (JsonVariant v : p["hist"].as<JsonArray>()) {
    if (n.baroN >= 60) break;
    n.baroHist[n.baroN++] = v.isNull() ? NAN : v.as<float>();
  }

  JsonObject am = a["map"];
  n.aChainDb = am["chain"] | NA_I; n.aBrgDb = am["brg"] | NA_I; n.aHdg = am["hdg"] | NA_I; n.aBtoa = am["btoa"] | NA_I;
  n.aDepth = am["depth"] | NAN; n.aScope = am["scope"] | NAN;
  n.aLat = am["lat"] | NAN; n.aLon = am["lon"] | NAN; n.aBlat = am["blat"] | NAN;
  n.aHasLast = !isnan(n.aLat);
  n.aAlarming = am["alarming"] | false; n.aMuted = am["muted"] | false;
  n.aHasBoff = !am["boff"].isNull();
  if (n.aHasBoff) { n.aBoffE = am["boff"][0] | 0; n.aBoffN = am["boff"][1] | 0; }
  n.aTrackN = 0;
  for (JsonVariant v : am["track"].as<JsonArray>()) {
    if (n.aTrackN >= 120) break;
    n.aTrack[n.aTrackN][0] = v[0] | 0; n.aTrack[n.aTrackN][1] = v[1] | 0; n.aTrackN++;
  }

  {
    int i = 0;
    for (JsonObject t : doc["tanks"].as<JsonArray>()) {
      if (i >= 5) break;
      strlcpy(n.tanks[i].name, t["name"] | "", sizeof(n.tanks[i].name));
      strlcpy(n.tanks[i].kind, t["kind"] | "", sizeof(n.tanks[i].kind));
      strlcpy(n.tanks[i].st, t["st"] | "na", sizeof(n.tanks[i].st));
      n.tanks[i].pct = t["pct"] | NA_I; n.tanks[i].l = t["l"] | NA_I; n.tanks[i].cap = t["cap"] | NA_I;
      i++;
    }
    n.nTanks = i;
  }

  {
    JsonObject o = doc["sos"];
    strlcpy(n.sosName, o["name"] | "SUKI", sizeof(n.sosName));
    strlcpy(n.sosCs, o["cs"] | "", sizeof(n.sosCs));
    strlcpy(n.sosMmsi, o["mmsiFmt"] | "", sizeof(n.sosMmsi));
    strlcpy(n.sosPhon, o["csPhon"] | "", sizeof(n.sosPhon));
    strlcpy(n.sosLat, o["lat"] | "", sizeof(n.sosLat));
    strlcpy(n.sosLon, o["lon"] | "", sizeof(n.sosLon));
    strlcpy(n.sosUtc, o["utc"] | "", sizeof(n.sosUtc));
    strlcpy(n.sosDesc, o["desc"] | "", sizeof(n.sosDesc));
    n.sosPob = o["pob"] | 2;
  }

  JsonObject sl = doc["sail"];
  n.sAws = sl["aws"] | NAN; n.sTws = sl["tws"] | NAN; n.sStw = sl["stw"] | NAN; n.sSog = sl["sog"] | NAN;
  n.sAwa = sl["awa"] | NA_I; n.sTwa = sl["twa"] | NA_I; n.sHdg = sl["hdg"] | NA_I;
  n.sAwsMax = sl["awsMax"] | NAN; n.sWin = sl["win"] | 0;
  n.sTwd = sl["twd"] | NA_I; n.sTwCalc = sl["twCalc"] | false;
  n.classicDial = !strcmp(sl["style"] | "tacho", "classic");
  n.closeFrom = sl["cf"] | 30; n.closeTo = sl["ct"] | 50;
  n.sAwsN = 0;
  for (JsonVariant v : sl["awsHist"].as<JsonArray>()) {
    if (n.sAwsN >= 60) break;
    n.sAwsHist[n.sAwsN++] = v.isNull() ? NAN : v.as<float>();
  }
  JsonObject rg = sl["rig"];
  n.rigP = rg["port"] | NAN; n.rigS = rg["sb"] | NAN;
  n.rigWarn = rg["warn"] | 3.2f; n.rigAlarm = rg["alarm"] | 4.2f; n.rigScale = rg["scale"] | 5.0f;
  strlcpy(n.rigPst, rg["pst"] | "na", sizeof(n.rigPst));
  strlcpy(n.rigSst, rg["sst"] | "na", sizeof(n.rigSst));
  {
    JsonArray ak = doc["alarmKeys"].as<JsonArray>();
    n.rigOnlyAlarm = n.engOnlyAlarm = n.stormOnlyAlarm = ak.size() > 0;
    for (JsonVariant k : ak) {
      if (strncmp(k | "", "storm_", 6)) n.stormOnlyAlarm = false;
      if (strncmp(k | "", "rig", 3)) n.rigOnlyAlarm = false;
      if (strcmp(k | "", "engtemp")) n.engOnlyAlarm = false;
    }
  }

  {
    static AisState an;   // statisch: nicht auf dem Stack des Netz-Tasks
    an = AisState();
    JsonObject ai = doc["ais"];
    an.ok = !ai.isNull();
    strlcpy(an.mode, ai["mode"] | "cruising", sizeof(an.mode));
    an.thr = ai["thr"] | NAN; an.cn = ai["cn"] | 0.5f; an.on = ai["on"] | 2.0f;
    an.own = ai["own"] | false; an.n = ai["n"] | 0; an.alarms = ai["alarms"] | 0;
    an.ownCog = ai["ownCog"] | 0; an.ownSog = ai["ownSog"] | NAN;
    an.up = ai["up"] | NA_I; strlcpy(an.upSrc, ai["upSrc"] | "N", sizeof(an.upSrc));
    for (JsonObject t : ai["targets"].as<JsonArray>()) {
      if (an.nt >= 30) break;
      AisT& x = an.t[an.nt++];
      strlcpy(x.m, t["m"] | "", sizeof(x.m));       strlcpy(x.nm, t["nm"] | "", sizeof(x.nm));
      strlcpy(x.cs, t["cs"] | "", sizeof(x.cs));     strlcpy(x.ty, t["ty"] | "", sizeof(x.ty));
      strlcpy(x.dest, t["dest"] | "", sizeof(x.dest)); strlcpy(x.nav, t["nav"] | "", sizeof(x.nav));
      x.e = t["e"] | 0.0f; x.n = t["n"] | 0.0f; x.sog = t["sog"] | NAN; x.d = t["d"] | NAN;
      x.cpa = t["cpa"] | NAN; x.tcpa = t["tcpa"] | NAN;
      x.cog = t["cog"] | NA_I; x.hdg = t["hdg"] | NA_I; x.b = t["b"] | NA_I; x.len = t["len"] | NA_I; x.age = t["age"] | 0;
      const char* st = t["st"] | "ok"; x.st = !strcmp(st, "alarm") ? 2 : !strcmp(st, "warn") ? 1 : 0;
      x.stale = t["stale"] | false;
    }
    JsonArray ak = doc["alarmKeys"].as<JsonArray>();
    an.onlyAlarm = ak.size() > 0;
    for (JsonVariant k : ak) { if (!strncmp(k | "", "ais_", 4)) an.alarmKey = true; else an.onlyAlarm = false; }
    xSemaphoreTake(sMutex, portMAX_DELAY); AIS = an; xSemaphoreGive(sMutex);
  }

  n.stormNote = !doc["storm"]["noteKey"].isNull();
  n.warnAck = doc["wack"] | false;

  JsonObject m = doc["engine"];
  n.mOn = m["on"] | false;
  n.mRpm = m["rpm"] | NA_I;
  n.mMax = m["max"] | 3000;
  n.mRed = m["red"] | 2500;
  n.mG0 = m["g0"] | 1800;
  n.mG1 = m["g1"] | 2200;
  n.mTemp = m["temp"] | NA_I;
  n.mTempLive = m["tempLive"] | false;
  n.mHrs = m["hrs"] | NAN;
  n.mSvcLeft = m["svcLeft"] | NAN; n.mSvcInt = m["svcInt"] | 0;
  n.mLph = m["lph"] | NAN;
  n.mEst = m["est"] | false;
  n.mFuelPct = m["fuelPct"] | NA_I;
  n.mFuelL = m["fuelL"] | NA_I;
  n.mDay = m["day"] | false; n.mDayPct = m["dayPct"] | NA_I; n.mDayL = m["dayL"] | NA_I; n.mTotalL = m["totalL"] | NA_I;
  strlcpy(n.mDaySt, m["daySt"] | "na", sizeof(n.mDaySt));
  n.mRangePlan = m["rangePlan"] | false; n.mPlanLph = m["planLph"] | 4.0f; n.mPlanSog = m["planSog"] | 5.5f;
  n.mFuelCap = m["fuelCap"] | NA_I;
  n.mRangeH = m["rangeH"] | NAN;
  n.mRangeNm = m["rangeNm"] | NA_I;
  n.mSog = m["sog"] | NAN;
  n.mAws = m["aws"] | NAN; n.mAwa = m["awa"] | NA_I; n.mWtemp = m["wtemp"] | NAN;
  n.mTwarn = m["twarn"] | 90; n.mTalarm = m["talarm"] | 95;
  strlcpy(n.mTst, m["tst"] | "na", sizeof(n.mTst));

  JsonObject wx = doc["weather"];
  n.wOk = wx["ok"] | false;
  if (n.wOk) {
    n.wOld = wx["old"] | false;
    strlcpy(n.wUpd, wx["upd"] | "", sizeof(n.wUpd));
    JsonObject c = wx["cur"];
    n.cT = c["t"] | NA_I; n.cWs = c["ws"] | NA_I; n.cWg = c["wg"] | NA_I;
    n.cNight = c["night"] | false;
    strlcpy(n.cIc, c["ic"] | "", sizeof(n.cIc));
    strlcpy(n.cTxt, c["txt"] | "", sizeof(n.cTxt));
    strlcpy(n.cWd, c["wd"] | "", sizeof(n.cWd));
    n.mp = wx["mp"] | NA_I;
    strlcpy(n.mpn, wx["mpn"] | "", sizeof(n.mpn));
    auto rd = [](JsonObject o, WxDay& d) {
      strlcpy(d.dow, o["dow"] | "", sizeof(d.dow));   strlcpy(d.date, o["date"] | "", sizeof(d.date));
      strlcpy(d.ic, o["ic"] | "", sizeof(d.ic));      strlcpy(d.txt, o["txt"] | "", sizeof(d.txt));
      strlcpy(d.wd, o["wd"] | "", sizeof(d.wd));
      strlcpy(d.sr, o["sr"] | "--", sizeof(d.sr));    strlcpy(d.ss, o["ss"] | "--", sizeof(d.ss));
      strlcpy(d.mr, o["mr"] | "--", sizeof(d.mr));    strlcpy(d.ms, o["ms"] | "--", sizeof(d.ms));
      d.max = o["max"] | NA_I; d.min = o["min"] | NA_I; d.ws = o["ws"] | NA_I; d.wg = o["wg"] | NA_I;
      d.pp = o["pp"] | NA_I; d.mp = o["mp"] | NA_I; d.ps = o["ps"] | NAN;
    };
    rd(wx["today"], n.today);
    n.nDays = 0;
    for (JsonObject o : wx["days"].as<JsonArray>()) { if (n.nDays >= 3) break; rd(o, n.days[n.nDays++]); }
    n.nNx = 0;
    for (JsonObject o : wx["next6"].as<JsonArray>()) {
      if (n.nNx >= 3) break;
      WxNext& q = n.nx[n.nNx++];
      strlcpy(q.hrs, o["hrs"] | "", sizeof(q.hrs)); strlcpy(q.ic, o["ic"] | "", sizeof(q.ic)); q.night = o["night"] | false;
    }
    n.dewTd = wx["dew"]["td"] | NA_I;
    strlcpy(n.dewLvl, wx["dew"]["lvl"] | "", sizeof(n.dewLvl));
    n.nParts = 0;
    for (JsonObject o : wx["parts"].as<JsonArray>()) {
      if (n.nParts >= 4) break;
      WxPart& q = n.parts[n.nParts++];
      strlcpy(q.lbl, o["lbl"] | "", sizeof(q.lbl)); strlcpy(q.dl, o["dl"] | "", sizeof(q.dl));
      strlcpy(q.ic, o["ic"] | "", sizeof(q.ic));   strlcpy(q.txt, o["txt"] | "", sizeof(q.txt));
      strlcpy(q.wd, o["wd"] | "", sizeof(q.wd));
      // "now–12" → ASCII-Bindestrich (DejaVu-Fonts in LovyanGFX haben keinen Gedankenstrich)
      const char* h = o["hrs"] | ""; int k = 0;
      for (const char* c = h; *c && k < (int)sizeof(q.hrs) - 1; c++) {
        if ((uint8_t)*c == 0xE2 && c[1] && c[2]) { q.hrs[k++] = '-'; c += 2; } else q.hrs[k++] = *c;
      }
      q.hrs[k] = 0;
      q.night = o["night"] | false;
      q.max = o["max"] | NA_I; q.min = o["min"] | NA_I; q.ws = o["ws"] | NA_I; q.wg = o["wg"] | NA_I;
      q.pp = o["pp"] | NA_I; q.ps = o["ps"] | NAN;
    }
  }

  JsonObject e = doc["energy"];
  n.eOk = e["ok"] | false;
  n.shoreOn = e["shore"]["on"] | false;
  n.shoreW = e["shore"]["w"] | NA_I;
  n.shoreV = e["shore"]["v"] | NA_I;
  strlcpy(n.invSt, e["inv"]["st"] | "--", sizeof(n.invSt));
  n.invW = e["inv"]["w"] | NA_I;
  n.acW = e["ac"]["w"] | NA_I;
  n.pvW = e["pv"]["w"] | NA_I;
  n.pvToday = e["pv"]["today"] | NAN;
  n.pvA = e["pv"]["a"] | NAN; n.pvYest = e["pv"]["yest"] | NAN;
  strlcpy(n.batName, e["bat"]["n"] | "", sizeof(n.batName));
  n.nMppt = 0;
  for (JsonObject m : e["pv"]["mppts"].as<JsonArray>()) {
    if (n.nMppt >= 6) break;
    EMppt& q = n.mppt[n.nMppt++];
    strlcpy(q.n, m["n"] | "", sizeof(q.n)); q.w = m["w"] | NA_I; q.kwh = m["kwh"] | NAN;
  }
  auto rh = [](JsonArray a, int16_t* h, int& hn) {
    hn = 0;
    for (JsonVariant v : a) { if (hn >= 60) break; h[hn++] = v.isNull() ? INT16_MIN : (int16_t)constrain(v.as<int>(), -32000, 32000); }
  };
  rh(e["pv"]["hist"].as<JsonArray>(), n.pvHist, n.pvHn);
  rh(e["ac"]["hist"].as<JsonArray>(), n.acHist, n.acHn);
  rh(e["dc"]["hist"].as<JsonArray>(), n.dcHist, n.dcHn);
  n.batHn = 0;
  for (JsonVariant v : e["bat"]["hist"].as<JsonArray>()) { if (n.batHn >= 60) break; n.batHist[n.batHn++] = v.isNull() ? NAN : v.as<float>(); }
  n.nEbat = 0;
  for (JsonObject b : e["bats"].as<JsonArray>()) {
    if (n.nEbat >= 3) break;
    EBat& q = n.ebat[n.nEbat++];
    strlcpy(q.n, b["n"] | "", sizeof(q.n)); q.soc = b["soc"] | NA_I; q.v = b["v"] | NAN;
  }
  n.batSoc = e["bat"]["soc"] | NA_I;
  n.batV = e["bat"]["v"] | NAN;
  n.batA = e["bat"]["a"] | NAN;
  n.batW = e["bat"]["w"] | NA_I;
  strlcpy(n.batSt, e["bat"]["st"] | "--", sizeof(n.batSt));
  strlcpy(n.batTtg, e["bat"]["ttg"] | "", sizeof(n.batTtg));
  n.dcW = e["dc"]["w"] | NA_I;

  xSemaphoreTake(sMutex, portMAX_DELAY);
  S = n;
  xSemaphoreGive(sMutex);
  lastOkMs = millis();
  dataRev++;
}

static void netTask(void*) {
  // WLAN-Verwaltung (SukiWifi.h): Netze + DHCP/feste IP aus dem NVS, Einstellungen per Node-RED-Settings-Seite
  sw::syncExtra = ota::syncExtra; sw::syncReply = ota::syncReply;   // Firmware-Version melden, Update-Angebot lesen
  sw::begin(is7B ? "mini7b" : "mini", is7B ? "SUKI-MiniDash7B" : "SUKI-MiniDash");
  uint32_t lastPoll = 0, lastRad = 0;
  for (;;) {
    sw::loop();
    ota::validate(lastOkMs != 0);   // neue Firmware erst bestätigen, wenn Node-RED erreicht wurde
    if (!sw::connected()) {
      vTaskDelay(pdMS_TO_TICKS(50));
      continue;
    }
    sw::sync(dashUrl());

    if (ota::due() && page != 8 && lastOkMs && millis() - lastOkMs < 10000) {
      // nie während eines Alarms; ein quittierter Alarm hält nur das automatische Update auf, nicht „Update now“
      xSemaphoreTake(sMutex, portMAX_DELAY);
      bool calm = S.valid && !S.blink && (strcmp(S.status, "alarm") || ota::offerForce);
      xSemaphoreGive(sMutex);
      if (calm) ota::run(dashUrl(), dataRev);
    }

    if (ackRequested) {
      HTTPClient http;
      http.setConnectTimeout(1500);
      http.setTimeout(2000);
      if (http.begin(dashUrl() + "/ack")) {
        http.addHeader("Content-Type", "application/json");
        int code = http.POST("{}");
        Serial.printf("ack -> %d\n", code);
        http.end();
      }
      ackRequested = false;
      lastPoll = 0;  // sofort neuen State holen
    }

    if (anchorUpRequested) {
      HTTPClient http;
      http.setConnectTimeout(2000);
      http.setTimeout(10000);  // Node-RED → Supabase Edge Function
      int code = -1;
      if (http.begin(dashUrl() + "/anchor-up")) {
        http.addHeader("Content-Type", "application/json");
        code = http.POST("{}");
        http.end();
      }
      Serial.printf("anchor-up -> %d\n", code);
      if (code == 200) { aupState = AUP_IDLE; }
      else { aupState = AUP_ERR; aupUntil = millis() + 5000; }
      anchorUpRequested = false;
      dataRev++;
      lastPoll = 0;
    }

    if (aReqPending) {
      aReqBusy = true;
      HTTPClient http;
      http.setConnectTimeout(2000);
      http.setTimeout(10000);
      int code = -1;
      if (http.begin(dashUrl() + "/anchor")) {
        http.addHeader("Content-Type", "application/json");
        code = http.POST(aReqBody);
        http.end();
      }
      Serial.printf("anchor %s -> %d\n", aReqBody, code);
      strlcpy(aMsg, code == 200 ? "Saved" : "Failed", sizeof(aMsg));
      aMsgUntil = millis() + 4000;
      aReqPending = false; aReqBusy = false;
      aLocalInit = false;  // lokale Werte nach Bestätigung neu aus der DB übernehmen
      dataRev++;
      lastPoll = 0;
    }

    if (aisModePending) {
      HTTPClient http;
      http.setConnectTimeout(1500);
      http.setTimeout(2000);
      if (http.begin(dashUrl() + "/config")) {
        http.addHeader("Content-Type", "application/json");
        char body[40]; snprintf(body, sizeof(body), "{\"aisMode\":\"%s\"}", aisModeReq);
        Serial.printf("aisMode -> %d\n", http.POST(body));
        http.end();
      }
      aisModePending = false;
      lastPoll = millis() - 800;
    }

    if (radSelRequest >= 0) {   // HALO A/B wählen
      HTTPClient http;
      http.setConnectTimeout(1500);
      http.setTimeout(2000);
      if (http.begin(dashUrl() + "/config")) {
        http.addHeader("Content-Type", "application/json");
        Serial.printf("radarSel -> %d\n", http.POST(radSelRequest ? "{\"radarSel\":\"B\"}" : "{\"radarSel\":\"A\"}"));
        http.end();
      }
      radSelRequest = -1;
      lastRad = 0;   // gleich das Bild des neuen Bereichs holen
    }

    if (svcRequest >= 0) {
      HTTPClient http;
      http.setConnectTimeout(1500);
      http.setTimeout(2000);
      if (http.begin(dashUrl() + "/config")) {
        http.addHeader("Content-Type", "application/json");
        char body[32]; snprintf(body, sizeof(body), "{\"svcAt\":%d}", (int)svcRequest);
        Serial.printf("svcAt -> %d\n", http.POST(body));
        http.end();
      }
      svcRequest = -1;
      lastPoll = millis() - 800;
    }

    if (modeRequest >= 0) {
      HTTPClient http;
      http.setConnectTimeout(1500);
      http.setTimeout(2000);
      if (http.begin(dashUrl() + "/config")) {
        http.addHeader("Content-Type", "application/json");
        int code = http.POST(String("{\"mode\":\"") + MODE_NAME[modeRequest] + "\"}");
        Serial.printf("mode %s -> %d\n", MODE_NAME[modeRequest], code);
        http.end();
      }
      modeRequest = -1;
      lastPoll = millis() - 800;  // State nach Node-RED-Tick holen
    }

    if (millis() - lastPoll >= 1000) {
      lastPoll = millis();
      // eine dauerhafte Verbindung (Keep-Alive) statt jede Sekunde neu verbinden — spart den TCP-Aufbau
      static HTTPClient http;
      static bool init = false;
      if (!init) { http.setReuse(true); http.setConnectTimeout(1500); http.setTimeout(2000); init = true; }
      static char* rx = (char*)heap_caps_malloc(RX_MAX, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
      if (http.begin(dashUrl() + (page == 6 || page == 9 ? "/state" : page == 10 ? "/state?ais=0&cal=1" : "/state?ais=0"))) {   // AIS-Zielliste nur auf AIS- und Radar-Screen
        int code = http.GET();
        if (code == 200) {
          int n = http.getSize();
          WiFiClient* st = http.getStreamPtr();
          if (rx && n > 0 && n < RX_MAX) {
            int got = 0;
            uint32_t t1 = millis();
            while (got < n && millis() - t1 < 2000) {
              int a = st->available();
              if (a > 0) got += st->readBytes(rx + got, min(a, n - got));
              else vTaskDelay(1);
            }
            if (got == n) parseState(rx, n);
          } else {
            String b = http.getString();   // ohne Content-Length oder zu groß: Fallback
            parseState(b.c_str(), b.length());
          }
        }
        else Serial.printf("state -> %d\n", code);
        http.end();
      }
    }
    // Radar-Raster (nur auf dem Radar-Screen, 1×/s): 20 Byte Kopf + 49152 Byte, in den Empfangspuffer, dann tauschen
    if (page == 9 && millis() - lastRad >= 1000) {
      lastRad = millis();
      if (!radBuf[0]) {
        radBuf[0] = (uint8_t*)heap_caps_calloc(1, RAD_BYTES, MALLOC_CAP_SPIRAM);
        radBuf[1] = (uint8_t*)heap_caps_calloc(1, RAD_BYTES, MALLOC_CAP_SPIRAM);
      }
      HTTPClient http;
      http.setConnectTimeout(1500);
      http.setTimeout(3000);
      if (radBuf[0] && radBuf[1] && http.begin(dashUrl() + "/radar")) {
        int code = http.GET();
        if (code == 200 && http.getSize() == 20 + RAD_BYTES) {
          WiFiClient* st = http.getStreamPtr();
          auto readFull = [&](uint8_t* dst, int n) {
            int got = 0; uint32_t t1 = millis();
            while (got < n && millis() - t1 < 3000) {
              int a = st->available();
              if (a > 0) got += st->readBytes(dst + got, min(a, n - got)); else vTaskDelay(1);
            }
            return got == n;
          };
          uint8_t hdr[20];
          if (readFull(hdr, 20) && !memcmp(hdr, "RDR2", 4) && (hdr[8] | hdr[9] << 8) == RAD_NA && (hdr[10] | hdr[11] << 8) == RAD_NR &&
              readFull(radBuf[1], RAD_BYTES)) {
            xSemaphoreTake(sMutex, portMAX_DELAY);
            uint8_t* t = radBuf[0]; radBuf[0] = radBuf[1]; radBuf[1] = t;
            radRange = hdr[4] | hdr[5] << 8 | hdr[6] << 16 | (uint32_t)hdr[7] << 24;
            radAge = hdr[12] | hdr[13] << 8 | hdr[14] << 16 | (uint32_t)hdr[15] << 24;
            radRxMs = millis(); radSelB = hdr[16] == 1; radLive = hdr[17] == 1;
            xSemaphoreGive(sMutex);
            dataRev++;
          }
        } else if (code != 200) Serial.printf("radar -> %d\n", code);
        http.end();
      }
    }
    vTaskDelay(pdMS_TO_TICKS(50));
  }
}

// ── Zeichnen ────────────────────────────────────────────────────────────────
static uint16_t stColor(const char* st, bool red) {
  if (red) return C_ONRED;
  if (!strcmp(st, "alarm")) return C_RED;
  if (!strcmp(st, "ok")) return C_GREEN;
  if (!strcmp(st, "off")) return C_WHITE;
  return C_AMBER;
}

// Großer Wert + kleine Einheit, gemeinsam horizontal zentriert auf Grundlinie
static bool gTransp = false;  // Texte ohne Hintergrund (über Diagrammen)

// Großer Wert + Einheit; passt er nicht in maxW (z. B. zweistelliger Wind "12.3 kn"), eine Schriftgröße kleiner
static void bigValue(const char* val, const char* unit, int cx, int baseY, uint16_t col, uint16_t bg, int maxW = 224) {
  static const lgfx::IFont* sizes[] = {&fB72, &fB56, &fonts::DejaVu40};
  fb.setFont(&fonts::DejaVu24);
  int wu = unit && *unit ? fb.textWidth(unit) + 6 : 0;
  const lgfx::IFont* f = sizes[0];
  int wv = 0;
  for (auto cand : sizes) { f = cand; fb.setFont(f); wv = fb.textWidth(val); if (wv + wu <= maxW) break; }
  int x = cx - (wv + wu) / 2;
  fb.setTextDatum(textdatum_t::baseline_left);
  if (gTransp) fb.setTextColor(col); else fb.setTextColor(col, bg);
  fb.setFont(f);
  fb.drawString(val, x, baseY);
  if (wu) {
    fb.setFont(&fonts::DejaVu24);
    fb.drawString(unit, x + wv + 6, baseY);
  }
}

static void centerText(const char* s, int cx, int y, const lgfx::IFont* font, uint16_t col, uint16_t bg) {
  fb.setFont(font);
  fb.setTextDatum(textdatum_t::middle_center);
  if (gTransp) fb.setTextColor(col); else fb.setTextColor(col, bg);
  fb.drawString(s, cx, y);
}

// Kleine Feldbeschriftung links oben, optional rechts eine Einheit / Schwelle (B&G-Stil)
static void homeLabel(int x, int y, const char* l, const char* r, int rx, uint16_t bg, uint16_t rc = 0) {
  fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(C_GREY, bg);
  fb.drawString(l, x, y);
  if (r && *r) { fb.setTextDatum(textdatum_t::middle_right); fb.setTextColor(rc ? rc : C_DIM, bg); fb.drawString(r, rx, y); }
}
// Durchgehender Tank-Balken 237 × 9 px: dunkle Spur, Füllung exakt nach %
static void segBar(int x, int y, int pct, uint16_t on, int w = 237) {
  const int f = pct == NA_I ? 0 : (constrain(pct, 0, 100) * w + 50) / 100;
  if (f > 0) fb.fillRect(x, y, f, 9, on);
  if (f < w) fb.fillRect(x + f, y, w - f, 9, C_SEGOFF);
}
// Feld im Alarm: dunkelrot hinterlegt + 3 px roter Innenrahmen
static void alarmInset(int x, int y, int w, int h) { for (int i = 0; i < 3; i++) fb.drawRect(x + i, y + i, w - 2 * i, h - 2 * i, C_ACC); }

// Screen 1 links (x 0 … 266, y 48 … 456): Batterie groß mit Stromverlauf, darunter alle Tanks als Balken
static void supplyTile(const DashState& s, bool online, bool red, uint16_t bg) {
  const int x = 12, y = 56, w = 249, h = 392;
  bool hiTank = false;
  for (int i = 0; i < s.nTanks; i++) if (!strcmp(s.tanks[i].st, "high")) hiTank = true;
  bool al = online && (!strcmp(s.battSt, "alarm") || !strcmp(s.waterSt, "alarm") || hiTank);
  const uint16_t tb = al ? C_ALBG : bg;
  if (al) fb.fillRect(x, y, w, h, tb);
  char b[24], b2[24];
  if (online) histChart(s.batHist, s.batHn, x + 1, w - 2, y + 96, y + 147, 3, false, false, tb);
  char thr[12] = "";
  if (s.battThr >= 0) snprintf(thr, sizeof(thr), "< %d %%", s.battThr);
  homeLabel(x + 14, y + 16, "BATTERY", thr, x + w - 14, tb);
  gTransp = true;
  if (online && s.battSoc >= 0) snprintf(b, sizeof(b), "%d", s.battSoc); else strcpy(b, "--");
  uint16_t sc = !online ? C_AMBER : !strcmp(s.battSt, "ok") ? C_WHITE : stColor(s.battSt, false);
  fb.setFont(&fB56); fb.setTextDatum(textdatum_t::baseline_left); fb.setTextColor(sc);
  fb.drawString(b, x + 14, y + 86);
  int wv = fb.textWidth(b);
  fb.setFont(&fonts::DejaVu18); fb.setTextColor(C_GREY); fb.drawString("%", x + 18 + wv, y + 86);
  if (online && !isnan(s.battV)) snprintf(b, sizeof(b), "%.2f V", s.battV); else strcpy(b, "-- V");
  if (online && !isnan(s.battA)) snprintf(b2, sizeof(b2), "%s%.1f A", s.battA > 0 ? "+" : "", s.battA); else strcpy(b2, "-- A");
  fb.setTextDatum(textdatum_t::middle_right);
  fb.setTextColor(C_WHITE); fb.drawString(b, x + w - 14, y + 48);
  fb.setTextColor(!online || isnan(s.battA) ? C_GREY : s.battA >= 0 ? C_GREEN : C_AMBER); fb.drawString(b2, x + w - 14, y + 74);
  gTransp = false;
  fb.drawFastHLine(x + 1, y + 148, w - 2, C_BORDER);
  homeLabel(x + 14, y + 168, "TANKS", nullptr, 0, tb);
  // 4 Tanks (Abstand 52 px) oder 5 mit Tagestank (42 px)
  const int nT = s.nTanks > 4 ? 5 : 4, step = nT > 4 ? 42 : 52;
  static const char* defNames[] = {"WATER", "DIESEL", "BLACK MAIN", "BLACK GUEST"};
  for (int i = 0; i < nT; i++) {
    const TankV& t = s.tanks[i];
    const char* st = !strcmp(t.kind, "water") ? s.waterSt : t.st;   // Frischwasser nutzt den echten Wasser-Alarm
    bool hi = online && (!strcmp(st, "alarm") || !strcmp(st, "high")), wr = online && !strcmp(st, "warn");
    bool day = strstr(t.name, "DAY TANK") != nullptr;
    int ty = y + 196 + i * step;
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(day ? C_TFUEL : C_GREY, tb);
    fb.drawString(t.name[0] ? t.name : (i < 4 ? defNames[i] : ""), x + 14, ty);
    if (online && t.pct != NA_I) snprintf(b, sizeof(b), "%d %%", t.pct); else strcpy(b, "--");
    fb.setFont(&fonts::DejaVu18); fb.setTextDatum(textdatum_t::middle_right);
    fb.setTextColor(hi ? C_RED : wr ? C_AMBER : C_WHITE, tb);
    fb.drawString(b, x + w - 14, ty);
    int wp = fb.textWidth(b);
    if (online && t.l != NA_I && t.cap != NA_I) {
      snprintf(b2, sizeof(b2), "%d / %d l", t.l, t.cap);
      fb.setFont(&fonts::DejaVu12); fb.setTextColor(C_DIM, tb);
      fb.drawString(b2, x + w - 22 - wp, ty + 1);
    }
    uint16_t on = hi ? C_ACC : wr ? C_AMBER : day ? C_TDAY : !strcmp(t.kind, "fuel") ? C_TFUEL : !strcmp(t.kind, "black") ? C_BROWN : C_TWATER;
    segBar(x + 14, ty + 14, online ? t.pct : NA_I, on, w - 28);
  }
  if (al) alarmInset(x, y, w, h);
  sqRect(x, y, w, h, 14, C_BORDER);
}

// ── Screen 2: Victron Energy Flow ──────────────────────────────────────────
//   Shore ──► Inverter ──► AC Loads
//                 ↕
//   Solar ──► Battery  ──► DC Loads
static void eBox(int x, int y, const char* label, bool on, bool center, bool red, uint16_t bg, int h = 132) {
  const int w = 220;
  if (!red) sqFill(x, y, w, h, 8, on ? C_BOXON : C_BOX);
  sqRect(x, y, w, h, 8, red ? C_ONRED : (center ? C_BOXBRDC : C_BOXBRD));
  fb.setFont(&fonts::DejaVu18);
  fb.setTextDatum(textdatum_t::top_left);
  fb.setTextColor(red ? C_ONRED : gDay ? C_ETXT : C_ESUB, red ? bg : (on ? C_BOXON : C_BOX));
  fb.drawString(label, x + 14, y + 12);
}

static void eText(int x, int y, const char* val, const char* unit, const lgfx::IFont* font, bool on, bool red, uint16_t bg) {
  uint16_t b = red ? bg : (on ? C_BOXON : C_BOX);
  fb.setTextDatum(textdatum_t::baseline_left);
  fb.setFont(font);
  (void)b; fb.setTextColor(red ? C_ONRED : C_ETXT);   // transparent: Diagramm darunter bleibt sichtbar
  fb.drawString(val, x, y);
  if (unit && *unit) {
    int wv = fb.textWidth(val);
    const bool venus = gDay && !red;   // Venus OS: Einheit gleich groß, grau
    if (!venus) fb.setFont(&fonts::DejaVu18);
    fb.setTextColor(red ? C_ONRED : venus ? lgfx::color565(125, 125, 122) : C_ESUB);
    fb.drawString(unit, x + wv + (venus ? 2 : 6), y);
  }
}

static void eSub(int x, int y, const char* txt, bool on, bool red, uint16_t bg) {
  fb.setTextDatum(textdatum_t::baseline_left);
  fb.setFont(&fonts::DejaVu18);
  (void)bg; (void)on; fb.setTextColor(red ? C_ONRED : C_ESUB);
  fb.drawString(txt, x, y);
}

// Verbindungslinie mit wanderndem Pfeil (dir: 0 = rechts, 1 = hoch, 2 = runter)
static void eConn(int x0, int y0, int len, bool vertical, bool on, int dir, bool red, uint32_t now) {
  uint16_t lc = red ? C_ONRED : (on ? C_FLOW : C_FLOWOFF);
  if (vertical) fb.fillRect(x0 - 1, y0, 3, len, lc);
  else fb.fillRect(x0, y0 - 1, len, 3, lc);
  if (!on) return;
  (void)now;
  int p = len / 2 - 5;   // feste Pfeilposition (Animation entfernt: jedes Bild weniger spart Speicherverkehr)
  uint16_t ac = red ? C_ONRED : C_ARROW;
  if (!vertical) fb.fillTriangle(x0 + p, y0 - 6, x0 + p, y0 + 6, x0 + p + 10, y0, ac);
  else if (dir == 2) fb.fillTriangle(x0 - 6, y0 + p, x0 + 6, y0 + p, x0, y0 + p + 10, ac);
  else { int q = len - p; fb.fillTriangle(x0 - 6, y0 + q, x0 + 6, y0 + q, x0, y0 + q - 10, ac); }
}

// 10-min-Verlauf als Hintergrund einer Energy-Box (Skala ab 0 W, mind. 10 W), Farben passend zur Boxfarbe
static void eChart(const int16_t* h, int n, int x, int y, int w, int top, int bot, bool on, bool night, bool red, bool soft = false) {
  if (n < 2) return;
  int mx = 10;
  for (int i = 0; i < n; i++) if (h[i] != INT16_MIN) mx = max(mx, (int)h[i]);
  float sc = (bot - top) / (mx * 1.1f);
  // B&G-Stil: gedämpftes Grau (aktiv etwas heller), nachts dunkelrot
  uint16_t fillC = night ? (on ? lgfx::color565(60, 0, 0) : lgfx::color565(30, 0, 0)) : (on ? lgfx::color565(22, 22, 22) : lgfx::color565(14, 14, 14));
  uint16_t lineC = red ? C_ONRED : night ? lgfx::color565(130, 0, 0) : (on ? lgfx::color565(110, 110, 110) : lgfx::color565(74, 74, 74));
  if (soft && !red) { fillC = night ? lgfx::color565(40, 0, 0) : lgfx::color565(14, 14, 14); lineC = night ? lgfx::color565(100, 0, 0) : lgfx::color565(74, 74, 74); }
  if (gDay && !red) {   // Tagmodus wie Venus OS: hellblaue Fläche, blaue Linie
    fillC = soft || !on ? lgfx::color565(222, 232, 243) : lgfx::color565(195, 212, 229);
    lineC = soft || !on ? lgfx::color565(123, 162, 208) : lgfx::color565(70, 125, 193);
  }
  int px = -1, py = -1;
  for (int i = 0; i < n; i++) {
    if (h[i] == INT16_MIN) continue;
    int qx = x + 2 + i * (w - 5) / (n - 1), qy = bot - (int)(max(0, (int)h[i]) * sc);
    if (px >= 0) {
      if (!red) for (int xx = px; xx <= qx; xx++) { int yy = py + (qy - py) * (xx - px) / max(1, qx - px); fb.drawFastVLine(xx, yy, bot - yy, fillC); }
      fbWideLine(px, py, qx, qy, 1, lineC);
    }
    px = qx; py = qy;
  }
}

static void energyPage(const DashState& s, bool online, bool red, uint16_t bg, uint32_t now) {
  char v[24], u[24];
  const bool ok = online && s.eOk;
  auto W = [&](int w) { if (ok && w != NA_I) snprintf(v, sizeof(v), "%d", w); else strcpy(v, "--"); };
  bool solarOn = ok && s.pvW != NA_I && s.pvW > 5;
  bool acOn = ok && s.acW != NA_I && s.acW > 5;
  bool dcOn = ok && s.dcW != NA_I && s.dcW > 5;
  bool shoreOn = ok && s.shoreOn;
  bool charging = ok && s.invW != NA_I && s.invW > 5;
  bool inverting = ok && s.invW != NA_I && s.invW < -5;

  // obere Reihe flach (wenig Inhalt), untere Reihe hoch: Platz für MPPT-Liste und weitere Batterien (wie Pro App)
  const int X1 = 20, X2 = 290, X3 = 560, Y1 = 58, Y2 = 226, H1 = 138, H2 = 222;
  const bool venus = gDay && !red;   // Tagmodus: Farbschema Venus OS (Cerbo GX)
  if (venus) fb.fillRect(0, 48, 800, 408, lgfx::color565(230, 229, 225));
  auto small = [&](const char* t, int x, int y, textdatum_t d, bool on, bool bright) {   // DejaVu12, Grundlinie y
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(d);
    (void)on; fb.setTextColor(red ? C_ONRED : (bright ? C_ETXT : C_ESUB)); fb.drawString(t, x, y);
  };

  eBox(X1, Y1, "Shore", shoreOn, false, red, bg, H1);
  if (shoreOn) {
    W(s.shoreW); eText(X1 + 14, Y1 + 74, v, "W", &fonts::DejaVu40, true, red, bg);
    if (s.shoreV != NA_I) { snprintf(u, sizeof(u), "%d V", s.shoreV); eSub(X1 + 14, Y1 + 98, u, true, red, bg); }
  } else {
    eText(X1 + 14, Y1 + 72, ok ? "Disconnected" : "--", nullptr, &fonts::DejaVu24, false, red, bg);
  }

  eBox(X2, Y1, "Inverter / Charger", false, true, red, bg, H1);
  fb.setFont(&fonts::DejaVu40);
  const char* st = ok ? s.invSt : "--";
  eText(X2 + 14, Y1 + 74, st, nullptr, fb.textWidth(st) > 192 ? (const lgfx::IFont*)&fonts::DejaVu24 : &fonts::DejaVu40, false, red, bg);
  if (ok && s.invW != NA_I && s.invW != 0) { snprintf(u, sizeof(u), "%d W DC", abs(s.invW)); eSub(X2 + 14, Y1 + 98, u, false, red, bg); }

  eBox(X3, Y1, "AC Loads", acOn, false, red, bg, H1);
  if (ok) eChart(s.acHist, s.acHn, X3, Y1, 220, Y1 + 44, Y1 + H1 - 2, acOn, s.night, red);
  W(s.acW); eText(X3 + 14, Y1 + 74, v, "W", &fonts::DejaVu40, acOn, red, bg);

  // Solar: Leistung + Strom, Ertrag heute/gestern, darunter jeder MPPT mit Name, W, kWh heute
  eBox(X1, Y2, "Solar yield", solarOn, false, red, bg, H2);
  if (ok) eChart(s.pvHist, s.pvHn, X1, Y2, 220, Y2 + 104, Y2 + H2 - 2, solarOn, s.night, red, true);   // unter Tagesertrag, hinter der MPPT-Liste, gedämpft
  W(s.pvW); eText(X1 + 14, Y2 + 70, v, "W", &fonts::DejaVu40, solarOn, red, bg);
  if (ok && !isnan(s.pvA) && s.pvA > 0.05f) {
    snprintf(u, sizeof(u), "%.1f A", s.pvA);
    fb.setFont(&fonts::DejaVu18); fb.setTextDatum(textdatum_t::baseline_right);
    fb.setTextColor(red ? C_ONRED : C_ETXT); fb.drawString(u, X1 + 206, Y2 + 66);
  }
  if (ok && !isnan(s.pvToday)) {
    if (!isnan(s.pvYest)) snprintf(u, sizeof(u), "Today %.2f - Yest. %.2f kWh", s.pvToday, s.pvYest);
    else snprintf(u, sizeof(u), "Today %.2f kWh", s.pvToday);
    small(u, X1 + 14, Y2 + 90, textdatum_t::baseline_left, solarOn, false);
  }
  if (ok && s.nMppt) {
    fb.drawFastHLine(X1 + 14, Y2 + 97, 192, red ? C_ONRED : C_BOXBRD);
    for (int i = 0; i < s.nMppt && i < 5; i++) {
      const EMppt& m = s.mppt[i];
      int y = Y2 + 111 + i * 13;
      small(m.n, X1 + 14, y, textdatum_t::baseline_left, solarOn, false);
      if (m.w != NA_I) snprintf(u, sizeof(u), "%d W", m.w); else strcpy(u, "--");
      small(u, X1 + 150, y, textdatum_t::baseline_right, solarOn, true);
      if (!isnan(m.kwh)) snprintf(u, sizeof(u), "%.2f kWh", m.kwh); else strcpy(u, "--");
      small(u, X1 + 206, y, textdatum_t::baseline_right, solarOn, false);
    }
  }

  // Batterie: SOC, Status + Restlaufzeit rechts, V/A/W, darunter weitere Batterien
  eBox(X2, Y2, "Battery", false, true, red, bg, H2);
  if (venus && ok && s.batSoc != NA_I) {   // Venus OS: Box füllt sich hellblau von unten mit dem Ladestand
    int fh = (H2 - 2) * constrain(s.batSoc, 0, 100) / 100;
    if (fh > 0) fb.fillRect(X2 + 1, Y2 + H2 - 1 - fh, 218, fh, lgfx::color565(123, 162, 208));
  } else if (ok) histChart(s.batHist, s.batHn, X2 + 1, 218, Y2 + 150, Y2 + H2 - 2, 2, false, red, C_BOX);   // Batteriestrom, Nulllinie
  if (ok && s.batName[0]) small(s.batName, X2 + 206, Y2 + 26, textdatum_t::baseline_right, false, false);
  if (ok && s.batSoc != NA_I) snprintf(v, sizeof(v), "%d", s.batSoc); else strcpy(v, "--");
  eText(X2 + 14, Y2 + 70, v, "%", &fonts::DejaVu40, false, red, bg);
  if (ok) {
    eSub(X2 + 14, Y2 + 92, s.batSt, false, red, bg);   // Status unter dem Ladestand (wie Venus OS)
    if (s.batTtg[0]) small(s.batTtg, X2 + 206, Y2 + 92, textdatum_t::baseline_right, false, false);
    char a[10], w[10];
    if (!isnan(s.batA)) snprintf(a, sizeof(a), "%.1f", s.batA); else strcpy(a, "--");
    if (s.batW != NA_I) snprintf(w, sizeof(w), "%d", s.batW); else strcpy(w, "--");
    snprintf(u, sizeof(u), "%.2fV %sA %sW", isnan(s.batV) ? 0.0f : s.batV, a, w);
    eSub(X2 + 14, Y2 + 116, u, false, red, bg);
    if (s.nEbat) fb.drawFastHLine(X2 + 14, Y2 + 125, 192, red ? C_ONRED : C_BOXBRD);
    for (int i = 0; i < s.nEbat && i < 5; i++) {
      const EBat& q = s.ebat[i];
      int y = Y2 + 141 + i * 16;
      small(q.n, X2 + 14, y, textdatum_t::baseline_left, false, false);
      char sv[24] = "";
      if (q.soc != NA_I && !isnan(q.v)) snprintf(sv, sizeof(sv), "%d %% - %.2f V", q.soc, q.v);
      else if (!isnan(q.v)) snprintf(sv, sizeof(sv), "%.2f V", q.v);
      small(sv, X2 + 206, y, textdatum_t::baseline_right, false, true);
    }
  }

  eBox(X3, Y2, "DC Loads", dcOn, false, red, bg, H2);
  if (ok) eChart(s.dcHist, s.dcHn, X3, Y2, 220, Y2 + 70, Y2 + H2 - 2, dcOn, s.night, red);
  W(s.dcW); eText(X3 + 14, Y2 + 70, v, "W", &fonts::DejaVu40, dcOn, red, bg);

  eConn(240, Y1 + H1 / 2, 50, false, shoreOn, 0, red, now);
  eConn(510, Y1 + H1 / 2, 50, false, acOn, 0, red, now);
  eConn(240, Y2 + 70, 50, false, solarOn, 0, red, now);
  eConn(510, Y2 + 70, 50, false, dcOn, 0, red, now);
  eConn(400, Y1 + H1, Y2 - Y1 - H1, true, charging || inverting, inverting ? 1 : 2, red, now);
}

// ── Settings-Seite: QR-Code zur Node-RED-Einstellungsseite ─────────────────
static void settingsPage(bool red, uint16_t bg) {
  if (sw::apActive() && !sw::connected()) {   // kein Netz → Einrichtungs-WLAN
    centerText("WIFI SETUP", 400, 96, &fonts::DejaVu24, red ? C_ONRED : C_WHITE, bg);
    centerText("1. Scan: join the setup WiFi  2. Enter your network", 400, 128, &fonts::DejaVu18, red ? C_ONRED : C_GREY, bg);
    const int qs = 200, qx = 400 - qs / 2, qy = 150;
    fb.fillRect(qx - 10, qy - 10, qs + 20, qs + 20, lgfx::color565(255, 255, 255));
    fb.qrcode(sw::apQr().c_str(), qx, qy, qs, 4);
    char b[80];
    snprintf(b, sizeof(b), "WiFi %s  ·  password %s  ·  http://192.168.4.1", sw::apSsid(), sw::AP_PASS);
    centerText(b, 400, 380, &fonts::DejaVu18, red ? C_ONRED : C_DIM, bg);
    return;
  }
  String url = dashUrl();
  if (url.endsWith("/api")) url = url.substring(0, url.length() - 4);
  url += "/settings";
  centerText("SETTINGS", 400, 96, &fonts::DejaVu24, red ? C_ONRED : C_WHITE, bg);
  centerText("Scan with your phone (boat WiFi)", 400, 128, &fonts::DejaVu18, red ? C_ONRED : C_GREY, bg);
  const int qs = 220, qx = 400 - qs / 2, qy = 146;
  fb.fillRect(qx - 10, qy - 10, qs + 20, qs + 20, lgfx::color565(255, 255, 255));  // Ruhezone
  fb.qrcode(url.c_str(), qx, qy, qs, 4);
  centerText(url.c_str(), 400, 380, &fonts::DejaVu18, red ? C_ONRED : C_DIM, bg);
  String st = String(sw::status()) + "  ·  FW " + FW_VERSION;   // eigenes WLAN: SSID · IP · dBm + Firmware-Version
  centerText(st.c_str(), 400, 402, &fonts::DejaVu18, red ? C_ONRED : C_DIM, bg);
}

// Verlauf als Hintergrund-Fläche (60 Punkte). Baro: Skala mind. 1 hPa um den Mittelwert.
// zero (Wind): Skala ab 0, mindestens bis 10 kn, damit Böen in echter Größe erscheinen.
// zero: 0 = Skala aus den Daten (Baro), 1 = ab 0 (Wind), 2 = symmetrisch um 0 mit Nulllinie (Batteriestrom)
static ChartScale histChart(const float* hist, int n, int x0, int cw, int top, int bot, int zero, bool al, bool red, uint16_t bg) {
  ChartScale sc = {0, 0, top, bot, false};
  if (n < 2) return sc;
  float mn = 1e9, mx = -1e9;
  for (int i = 0; i < n; i++) if (!isnan(hist[i])) { mn = min(mn, hist[i]); mx = max(mx, hist[i]); }
  if (mx < mn) return sc;
  const bool sym = zero >= 2;   // 3 = symmetrisch, Fläche aber bis zur Unterkante
  if (sym) { float m = max(1.0f, max(fabsf(mn), fabsf(mx))) * 1.1f; mn = -m; mx = m; }
  else if (zero) { mn = 0; mx = max(10.0f, mx * 1.1f); }
  else if (mx - mn < 1) { float c = (mx + mn) / 2; mn = c - 0.5f; mx = c + 0.5f; }
  int zl = bot - (int)((0 - mn) / (mx - mn) * (bot - top)), base = zero == 2 ? zl : bot;
  uint16_t fillC = al ? C_CHFILL_AL : C_CHFILL;
  uint16_t lineC = red ? C_ONRED : (al ? C_CHLINE_AL : C_CHLINE);
  int px = -1, py = -1;
  for (int i = 0; i < n; i++) {
    if (isnan(hist[i])) continue;
    int qx = x0 + i * (cw - 1) / (n - 1);
    int qy = bot - (int)((hist[i] - mn) / (mx - mn) * (bot - top));
    if (px >= 0) {
      if (!red)
        for (int xx = px; xx <= qx; xx++) {  // Fläche zwischen Linie und Grundlinie
          int yy = py + (qy - py) * (xx - px) / max(1, qx - px);
          if (yy < base) fb.drawFastVLine(xx, yy, base - yy, fillC); else fb.drawFastVLine(xx, base, yy - base + 1, fillC);
        }
      fbWideLine(px, py, qx, qy, 1, lineC);
    }
    px = qx; py = qy;
  }
  if (sym) for (int x = x0; x < x0 + cw; x += 6) fb.drawFastHLine(x, zl, 2, C_BORDER);
  sc.mn = mn; sc.mx = mx; sc.ok = true;
  return sc;
}
// Schwellwert als gestrichelte rote Linie, nur wenn er im sichtbaren Bereich des Verlaufs liegt
static void thrLine(const ChartScale& sc, float thr, int x0, int w) {
  if (!sc.ok || thr < sc.mn || thr > sc.mx) return;
  int y = sc.bot - (int)((thr - sc.mn) / (sc.mx - sc.mn) * (sc.bot - sc.top));
  for (int x = x0; x < x0 + w; x += 10) fb.drawFastHLine(x, y, 6, C_THR);
}

// ── Screen 3: Wetter ────────────────────────────────────────────────────────
// Icons aus Grundformen auf 64er-Raster (wie die SVGs im Simulator), k = Pixel pro Einheit
static void wxCloud(int ox, int oy, float k, uint16_t c) {
  fb.fillCircle(ox + 25 * k, oy + 36 * k, 11 * k, c);
  fb.fillCircle(ox + 38 * k, oy + 30 * k, 14 * k, c);
  sqFill(ox + 14 * k, oy + 36 * k, 40 * k, 13 * k, 6.5f * k, c);
}
static void wxSun(int cx, int cy, float r, float k, uint16_t c) {
  fb.fillCircle(cx, cy, r, c);
  for (int i = 0; i < 8; i++) {
    float a = i * PI / 4;
    fbWideLine(cx + cosf(a) * r * 1.45f, cy + sinf(a) * r * 1.45f, cx + cosf(a) * r * 1.95f, cy + sinf(a) * r * 1.95f,
                    max(1.0f, 1.7f * k), c);
  }
}
static void wxCrescent(int ox, int oy, float k, uint16_t c, uint16_t bg) {
  fb.fillCircle(ox + 30 * k, oy + 34 * k, 19 * k, c);
  fb.fillCircle(ox + 41 * k, oy + 27 * k, 16 * k, bg);
}
static void wxIcon(const char* ic, bool night, int cx, int cy, int size, bool red, uint16_t bg) {
  float k = size / 64.0f;
  int ox = cx - size / 2, oy = cy - size / 2;
  uint16_t sun = red ? C_ONRED : C_WSUN, cl = red ? C_ONRED : C_WCLOUD, cl2 = red ? C_ONRED : C_WCLOUD2;
  uint16_t rain = red ? C_ONRED : C_WRAIN, moon = red ? C_ONRED : C_WMOON;
  if (!strcmp(ic, "sun")) {
    if (night) wxCrescent(ox, oy, k, moon, bg); else wxSun(cx, cy, 12 * k, k, sun);
  } else if (!strcmp(ic, "partly")) {
    if (night) wxCrescent(ox - 8 * k, oy - 10 * k, k * 0.8f, moon, bg); else wxSun(ox + 22 * k, oy + 22 * k, 8 * k, k, sun);
    wxCloud(ox + 6 * k, oy + 6 * k, k * 0.9f, cl);
  } else if (!strcmp(ic, "cloud")) {
    fb.fillCircle(ox + (38 * 0.75f - 6) * k, oy + (30 * 0.75f - 4) * k, 14 * 0.75f * k, cl2);
    fb.fillCircle(ox + (25 * 0.75f - 6) * k, oy + (36 * 0.75f - 4) * k, 11 * 0.75f * k, cl2);
    wxCloud(ox + 4 * k, oy + 4 * k, k, cl);
  } else if (!strcmp(ic, "rain") || !strcmp(ic, "storm") || !strcmp(ic, "snow")) {
    wxCloud(ox, oy - 8 * k, k, cl);
    if (!strcmp(ic, "rain")) {
      for (int i = 0; i < 3; i++)
        fbWideLine(ox + (24 + 10 * i) * k, oy + 48 * k, ox + (20 + 10 * i) * k, oy + 58 * k, max(1.0f, 1.7f * k), rain);
    } else if (!strcmp(ic, "storm")) {
      fb.fillTriangle(ox + 34 * k, oy + 42 * k, ox + 24 * k, oy + 54 * k, ox + 32 * k, oy + 54 * k, sun);
      fb.fillTriangle(ox + 32 * k, oy + 49 * k, ox + 28 * k, oy + 63 * k, ox + 42 * k, oy + 49 * k, sun);
      fb.fillTriangle(ox + 34 * k, oy + 42 * k, ox + 38 * k, oy + 42 * k, ox + 32 * k, oy + 54 * k, sun);
    } else {
      fb.fillCircle(ox + 22 * k, oy + 52 * k, 3 * k, rain);
      fb.fillCircle(ox + 33 * k, oy + 57 * k, 3 * k, rain);
      fb.fillCircle(ox + 44 * k, oy + 52 * k, 3 * k, rain);
    }
  } else if (!strcmp(ic, "fog")) {
    fbWideLine(ox + 12 * k, oy + 24 * k, ox + 52 * k, oy + 24 * k, 2 * k, cl);
    fbWideLine(ox + 8 * k, oy + 34 * k, ox + 48 * k, oy + 34 * k, 2 * k, cl);
    fbWideLine(ox + 16 * k, oy + 44 * k, ox + 56 * k, oy + 44 * k, 2 * k, cl);
  } else {
    wxCloud(ox, oy, k, cl);
  }
}
// Mondphase (met.no: 0 Neumond, 90 erstes Viertel, 180 Vollmond, 270 letztes Viertel)
static void moonPhase(int cx, int cy, int R, int phase, bool red) {
  fb.fillCircle(cx, cy, R, red ? C_RED_BG : C_WMDARK);
  if (red) fb.drawCircle(cx, cy, R, C_ONRED);
  if (phase == NA_I) return;
  float c = cosf(phase * PI / 180);
  bool wax = phase < 180;
  for (int y = -R; y <= R; y++) {
    float w = sqrtf((float)(R * R - y * y)), t = w * c;
    int x0 = wax ? cx + t : cx - w, x1 = wax ? cx + w : cx - t;
    if (x1 > x0) fb.drawFastHLine(x0, cy + y, x1 - x0 + 1, red ? C_ONRED : C_WMOON);
  }
}
// Zahl + Grad-Kringel (DejaVu-Fonts haben kein °); gibt x-Ende zurück
static int drawDeg(int x, int baseY, int t, const lgfx::IFont* font, int cap, uint16_t col, uint16_t bg) {
  char b[8];
  if (t == NA_I) strcpy(b, "--"); else snprintf(b, sizeof(b), "%d", t);
  fb.setFont(font);
  fb.setTextDatum(textdatum_t::baseline_left);
  fb.setTextColor(col, bg);
  fb.drawString(b, x, baseY);
  int w = fb.textWidth(b), rr = max(2, cap / 7);
  fb.drawCircle(x + w + rr + 2, baseY - cap + rr, rr, col);
  if (rr > 3) fb.drawCircle(x + w + rr + 2, baseY - cap + rr, rr - 1, col);
  return x + w + 2 * rr + 4;
}
// "↑ 07:01  ↓ 18:38" mit gezeichneten Pfeilen
static void riseSet(int x, int midY, const char* up, const char* dn, const lgfx::IFont* font, uint16_t col, uint16_t bg) {
  fb.setFont(font);
  fb.setTextDatum(textdatum_t::middle_left);
  fb.setTextColor(col, bg);
  fb.fillTriangle(x, midY + 3, x + 10, midY + 3, x + 5, midY - 6, col);
  fb.drawString(up, x + 14, midY);
  int x2 = x + 14 + fb.textWidth(up) + 12;
  fb.fillTriangle(x2, midY - 5, x2 + 10, midY - 5, x2 + 5, midY + 4, col);
  fb.drawString(dn, x2 + 14, midY);
}

// Kleine Zeilen-Icons: Wind (drei Linien mit Kringel) und Regentropfen
static void iconWind(int cx, int cy, int sz, uint16_t c) {
  int h = sz / 2;
  fbWideLine(cx - h, cy - h / 2, cx + h / 4, cy - h / 2, 1, c);
  fb.drawCircle(cx + h / 4, cy - h / 2 - h / 4, h / 4, c);
  fbWideLine(cx - h, cy, cx + h / 2, cy, 1, c);
  fb.drawCircle(cx + h / 2, cy + h / 4, h / 4, c);
  fbWideLine(cx - h, cy + h / 2, cx - h / 4, cy + h / 2, 1, c);
}
static void iconDrop(int cx, int cy, int sz, uint16_t c) {
  int r = sz / 3;
  fb.fillCircle(cx, cy + r / 2, r, c);
  fb.fillTriangle(cx - r, cy + r / 3, cx + r, cy + r / 3, cx, cy - sz / 2, c);
}
// Wert groß + Zusatz klein grau, z. B. "3 kn S" + "gust 9 - max 8"
static void valueSmall(int x, int midY, const char* big, const char* small, uint16_t fg, uint16_t grey, uint16_t bg) {
  fb.setTextDatum(textdatum_t::middle_left);
  fb.setFont(&fonts::DejaVu24);
  fb.setTextColor(fg, bg);
  fb.drawString(big, x, midY);
  if (small && *small) {
    int w = fb.textWidth(big);
    fb.setFont(&fonts::DejaVu18);
    fb.setTextColor(grey, bg);
    fb.drawString(small, x + w + 10, midY + 2);
  }
}

static void weatherPage(const DashState& s, bool online, bool red, uint16_t bg) {
  char b[48], b2[48];
  const uint16_t brd = red ? C_ONRED : C_BORDER, fg = red ? C_ONRED : C_WHITE;
  const uint16_t grey = red ? C_ONRED : C_GREY, dim = red ? C_ONRED : C_DIM;
  const uint16_t windC = red ? C_ONRED : C_ESUB, dropC = red ? C_ONRED : C_WRAIN;
  auto upper = [](const char* in, char* out, size_t n) { strlcpy(out, in, n); for (char* q = out; *q; q++) *q = toupper(*q); };
  auto small2 = [&](int x, int midY, const char* big, const char* sm) {   // Wert DejaVu18 + Zusatz DejaVu12
    fb.setTextDatum(textdatum_t::middle_left); fb.setFont(&fonts::DejaVu18); fb.setTextColor(fg, bg);
    fb.drawString(big, x, midY);
    if (sm && *sm) { int w = fb.textWidth(big); fb.setFont(&fonts::DejaVu12); fb.setTextColor(grey, bg); fb.drawString(sm, x + w + 8, midY + 1); }
  };
  // ── Heute (kompakt)
  for (int i = 0; i < 2; i++) sqRect(12 + i, 56 + i, 776 - 2 * i, 136 - 2 * i, 14 - i, brd);
  fbShift(-11);   // Inhalt der Heute-Box (feste y-Werte) in die neue Box schieben
  if (!online || !s.wOk) {
    centerText(online ? "No weather data" : "--", 400, 135, &fonts::DejaVu24, grey, bg);
  } else {
    const WxDay& t = s.today;
    wxIcon(s.cIc, s.cNight, 64, 126, 92, red, bg);
    snprintf(b, sizeof(b), "updated %s", s.wUpd);
    centerText(b, 64, 186, &fonts::DejaVu12, red ? C_ONRED : (s.wOld ? C_AMBER : C_DIM), bg);
    char dow[4]; upper(t.dow, dow, sizeof(dow));
    snprintf(b, sizeof(b), "TODAY - %s %s", dow, t.date);
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(grey, bg);
    fb.drawString(b, 128, 90);
    drawDeg(126, 156, s.cT, &fB56, 40, fg, bg);
    fb.fillTriangle(128, 183, 136, 183, 132, 176, grey);
    int xe = drawDeg(140, 185, t.max, &fonts::DejaVu18, 13, grey, bg);
    fb.fillTriangle(xe + 6, 176, xe + 14, 176, xe + 10, 183, grey);
    xe = drawDeg(xe + 18, 185, t.min, &fonts::DejaVu18, 13, grey, bg);
    fb.setFont(&fonts::DejaVu18); fb.setTextDatum(textdatum_t::baseline_left); fb.setTextColor(fg, bg);
    drawFit(s.cTxt, xe + 12, 185, 430 - xe - 12);
    fb.drawFastVLine(442, 86, 98, brd);
    const int ix = 470, tx = 492;
    iconWind(ix, 92, 20, windC);
    snprintf(b, sizeof(b), "%d kn %s", s.cWs, s.cWd); snprintf(b2, sizeof(b2), "gust %d - max %d", s.cWg, t.ws);
    small2(tx, 92, b, b2);
    iconDrop(ix, 120, 18, dropC);
    snprintf(b, sizeof(b), "%d %%", t.pp);
    if (!isnan(t.ps)) snprintf(b2, sizeof(b2), "%.1f mm", t.ps); else b2[0] = 0;
    small2(tx, 120, b, b2);
    wxSun(ix, 148, 5, 0.42f, red ? C_ONRED : C_WSUN);
    riseSet(tx, 148, t.sr, t.ss, &fonts::DejaVu18, fg, bg);
    moonPhase(ix, 176, 9, s.mp, red);
    riseSet(tx, 176, t.mr, t.ms, &fonts::DejaVu18, fg, bg);
  }
  fbShift(0);
  // ── Tagesverlauf: 4 Abschnitte ab dem aktuellen, der laufende mit hellerem Rahmen
  for (int i = 0; i < 4; i++) {
    const int x = 12 + i * 197, y = 214;   // Rahmen 200 … 340, Inhalt mittig
    bool now = i == 0 && online && s.wOk && s.nParts > 0;
    uint16_t pb = red ? C_ONRED : now ? C_GREY : C_BORDER;
    for (int j = 0; j < 2; j++) sqRect(x + j, 200 + j, 185 - 2 * j, 140 - 2 * j, 12 - j, pb);
    if (!online || !s.wOk || i >= s.nParts) continue;
    const WxPart& q = s.parts[i];
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(fg, bg);
    fb.drawString(q.lbl, x + 12, y + 16);
    if (q.dl[0]) snprintf(b, sizeof(b), "%s %s", q.dl, q.hrs); else strlcpy(b, q.hrs, sizeof(b));
    fb.setTextDatum(textdatum_t::middle_right); fb.setTextColor(grey, bg);
    fb.drawString(b, x + 173, y + 16);
    wxIcon(q.ic, q.night, x + 32, y + 58, 46, red, bg);
    int xe = drawDeg(x + 62, y + 58, q.max, &fonts::DejaVu24, 17, fg, bg);
    if (q.min != q.max) drawDeg(xe + 2, y + 58, q.min, &fonts::DejaVu12, 9, grey, bg);
    iconWind(x + 69, y + 76, 13, windC);
    snprintf(b, sizeof(b), "%d kn %s", q.ws, q.wd);
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(fg, bg);
    fb.drawString(b, x + 79, y + 76);
    snprintf(b2, sizeof(b2), "G%d", q.wg);
    fb.setTextColor(dim, bg);
    fb.drawString(b2, x + 79 + fb.textWidth(b) + 5, y + 76);
    iconDrop(x + 17, y + 97, 11, dropC);
    if (!isnan(q.ps) && q.ps > 0) snprintf(b, sizeof(b), "%d %% - %.1f mm - %s", q.pp, q.ps, q.txt);
    else snprintf(b, sizeof(b), "%d %% - %s", q.pp, q.txt);
    fb.setTextColor(grey, bg); fb.setTextDatum(textdatum_t::middle_left);
    drawFit(b, x + 27, y + 97, 148);
  }
  // ── Nächste 3 Tage (kompakt): Icon, Datum, Max/Min, Wind, Regen
  for (int i = 0; i < 3; i++) {
    const int x = 12 + i * 264, y = 365;   // Rahmen 348 … 448, Inhalt mittig
    for (int j = 0; j < 2; j++) sqRect(x + j, 348 + j, 248 - 2 * j, 100 - 2 * j, 12 - j, brd);
    if (!online || !s.wOk || i >= s.nDays) continue;
    const WxDay& d = s.days[i];
    char dow[4]; upper(d.dow, dow, sizeof(dow));
    wxIcon(d.ic, false, x + 30, y + 33, 40, red, bg);
    snprintf(b, sizeof(b), "%s %s", dow, d.date);
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(grey, bg);
    fb.drawString(b, x + 58, y + 17);
    int xe = drawDeg(x + 162, y + 25, d.max, &fonts::DejaVu18, 13, fg, bg);
    drawDeg(xe, y + 25, d.min, &fonts::DejaVu12, 9, grey, bg);
    iconWind(x + 65, y + 46, 13, windC);
    snprintf(b, sizeof(b), "%d kn %s", d.ws, d.wd);
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(fg, bg);
    fb.drawString(b, x + 75, y + 46);
    int wx2 = x + 75 + fb.textWidth(b) + 5;
    snprintf(b2, sizeof(b2), "G%d", d.wg);
    fb.setTextColor(dim, bg); fb.drawString(b2, wx2, y + 46);
    wx2 += fb.textWidth(b2) + 12;
    iconDrop(wx2, y + 46, 11, dropC);
    if (d.pp != NA_I) snprintf(b, sizeof(b), "%d %%", d.pp); else strcpy(b, "--");
    fb.setTextColor(fg, bg); fb.drawString(b, wx2 + 9, y + 46);
  }
}

// ── Screen 4: Motor ─────────────────────────────────────────────────────────
// Drehzahlmesser: 240°-Bogen (150° … 390°, 0° = 3 Uhr, im Uhrzeigersinn), 0 … mMax
static void thickArc(int cx, int cy, int r, float a0, float a1, int w, uint16_t c) {
  if (a1 <= a0) return;
  float step = 2;
  float pa = a0 * PI / 180;
  for (float a = a0 + step; ; a += step) {
    if (a > a1) a = a1;
    float t = a * PI / 180;
    fbWideLine(cx + cosf(pa) * r, cy + sinf(pa) * r, cx + cosf(t) * r, cy + sinf(t) * r, w / 2.0f, c);
    pa = t;
    if (a >= a1) break;
  }
}
// 4-Bit-Alpha-Bitmap mit Kantenglättung auf einfarbigen Hintergrund zeichnen
static void drawAlpha4(const uint8_t* bmp, int w, int h, int x0, int y0, uint16_t fg, uint16_t bg) {
  auto ch = [](uint16_t c, int sh, int mask) { return (c >> sh) & mask; };
  // native Zielfläche, auf den Clip (= aktuellen Streifen) beschnitten; Quelle per nächstem Nachbarn (Alpha ist schon geglättet)
  int nx0 = fb.X(x0), ny0 = fb.Y(y0), nw = fb.W(x0, w), nh = fb.H(y0, h);
  int32_t cx, cy, cw, chh;
  fb.s.getClipRect(&cx, &cy, &cw, &chh);
  int ya = max(ny0, (int)cy), yb = min(ny0 + nh, (int)(cy + chh));
  int xa = max(nx0, (int)cx), xb = min(nx0 + nw, (int)(cx + cw));
  for (int ny = ya; ny < yb; ny++) {
    int y = (ny - ny0) * h / nh;
    for (int nx = xa; nx < xb; nx++) {
      int i = y * w + (nx - nx0) * w / nw;
      uint8_t a = (pgm_read_byte(&bmp[i >> 1]) >> ((i & 1) ? 0 : 4)) & 0x0F;
      if (!a) continue;
      uint16_t c = fg;
      if (a < 15) {
        int r = (ch(fg, 11, 31) * a + ch(bg, 11, 31) * (15 - a)) / 15;
        int g = (ch(fg, 5, 63) * a + ch(bg, 5, 63) * (15 - a)) / 15;
        int b = (ch(fg, 0, 31) * a + ch(bg, 0, 31) * (15 - a)) / 15;
        c = (r << 11) | (g << 5) | b;
      }
      fb.s.drawPixel(nx, ny, c);
    }
  }
}

static void tacho(const DashState& s, bool online, bool red, uint16_t bg) {
  // Sportlicher Rundinstrument-Look: dunkles Zifferblatt, Außenband mit grünem (Reise-) und
  // rotem Bereich, breiter Fortschrittsbogen innen, spitzer roter Zeiger, Digitalanzeige im Feld
  const int cx = 200, cy = 252, R = 140;
  const int maxR = s.mMax > 0 ? s.mMax : 3000;
  auto ang = [&](float v) { return 150.0f + 240.0f * constrain(v / maxR, 0.0f, 1.0f); };
  auto P = [&](float r, float a, int& x, int& y) { float t = a * PI / 180; x = cx + cosf(t) * r; y = cy + sinf(t) * r; };
  uint16_t on1 = red ? C_ONRED : 0;
  if (!red) fb.fillCircle(cx, cy, R + 4, C_TFACE);
  fb.drawCircle(cx, cy, R + 4, red ? C_ONRED : C_TBEZEL);
  fb.drawCircle(cx, cy, R + 3, red ? C_ONRED : C_TBEZEL);
  uint16_t face = red ? bg : C_TFACE;
  if (s.mG1 > s.mG0) thickArc(cx, cy, R - 4, ang(s.mG0), ang(s.mG1), 8, red ? on1 : C_TZG);
  thickArc(cx, cy, R - 4, ang(s.mRed), 390, 8, red ? on1 : C_RED);
  if (!red) thickArc(cx, cy, R - 20, 150, 390, 14, C_TTRACK);
  bool on = online && s.mOn && s.mRpm != NA_I;
  if (on && s.mRpm > 0) thickArc(cx, cy, R - 20, 150, ang(s.mRpm), 14, red ? on1 : (s.mRpm >= s.mRed ? C_TNDL : C_TVAL));
  char b[12];
  for (int v = 0; v <= maxR; v += 100) {
    bool mj = v % 500 == 0;
    int x0, y0, x1, y1;
    P(R - (mj ? 46 : 34), ang(v), x0, y0);
    P(R - 30, ang(v), x1, y1);
    fbWideLine(x0, y0, x1, y1, mj ? 2.0f : 0.7f, red ? C_ONRED : (mj ? C_WHITE : C_DIM));
    if (mj) {
      int nx, ny; P(R - 60, ang(v), nx, ny);
      snprintf(b, sizeof(b), "%d", v / 100);
      centerText(b, nx, ny, &fonts::DejaVu18, red ? C_ONRED : C_WHITE, face);
    }
  }
  centerText("RPM x 100", cx, cy + 30, &fonts::DejaVu12, red ? C_ONRED : C_DIM, face);
  drawAlpha4(LOGO_VP, LOGO_VP_W, LOGO_VP_H, cx - LOGO_VP_W / 2, cy + 58, red ? C_ONRED : C_GREY, face);
  // Zeiger
  float na = ang(on ? s.mRpm : 0);
  int tx, ty, lx, ly, rx, ry, bx, by;
  P(R - 26, na, tx, ty); P(7, na - 90, lx, ly); P(7, na + 90, rx, ry); P(22, na + 180, bx, by);
  uint16_t ndl = red ? C_ONRED : C_TNDL;
  fb.fillTriangle(tx, ty, lx, ly, rx, ry, ndl);
  fb.fillTriangle(bx, by, lx, ly, rx, ry, ndl);
  fb.fillCircle(cx, cy, 10, red ? bg : C_TPILL);
  fb.drawCircle(cx, cy, 10, ndl); fb.drawCircle(cx, cy, 9, ndl);
  // Digitalanzeige
  const int px = cx - 74, py = cy + 88;
  if (!red) sqFill(px, py, 148, 56, 12, C_TPILL);
  sqRect(px, py, 148, 56, 12, red ? C_ONRED : C_BORDER);
  if (on) snprintf(b, sizeof(b), "%d", s.mRpm); else strcpy(b, "--");
  fb.setFont(&fonts::DejaVu40); fb.setTextDatum(textdatum_t::baseline_center);
  fb.setTextColor(red ? C_ONRED : C_WHITE, red ? bg : C_TPILL);
  fb.drawString(b, cx, py + 40);
  centerText(on ? "RPM" : "ENGINE OFF", cx, py + 50, &fonts::DejaVu12, red ? C_ONRED : C_GREY, red ? bg : C_TPILL);
}
static void engTile(int x, int y, int w, const char* label, bool red, uint16_t bg, int h = 124) {
  for (int i = 0; i < 2; i++) sqRect(x + i, y + i, w - 2 * i, h - 2 * i, 14 - i, red ? C_ONRED : C_BORDER);
  fb.setFont(&fonts::DejaVu18); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(red ? C_ONRED : C_GREY, bg);
  fb.drawString(label, x + 16, y + 20);
}
static void engValue(int x, int y, const char* v, const char* unit, const char* sub, bool red, uint16_t bg, int maxW = 157) {
  fb.setFont(&fonts::DejaVu18);
  int wu = unit && *unit ? fb.textWidth(unit) + 6 : 0;
  fb.setFont(&fonts::DejaVu40);
  if (fb.textWidth(v) + wu > maxW) fb.setFont(&fonts::DejaVu24);   // z. B. "12345.6 h" → kleiner
  fb.setTextDatum(textdatum_t::baseline_left); fb.setTextColor(red ? C_ONRED : C_WHITE, bg);
  fb.drawString(v, x, y + 66);
  if (unit && *unit) {
    int w = fb.textWidth(v);
    fb.setFont(&fonts::DejaVu18); fb.setTextColor(red ? C_ONRED : C_GREY, bg);
    fb.drawString(unit, x + w + 6, y + 66);
  }
  if (sub && *sub) {
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(red ? C_ONRED : C_DIM, bg);
    fb.drawString(sub, x, y + 86);
  }
}
// Eckwert in den Ecken der Rundinstrumente (SailSteer, Drehzahlmesser): kleines Label + Wert (+ Einheit), ausgerichtet links oder rechts
static void cornerValue(int x, int y, bool right, const char* lbl, const char* val, const char* unit, bool red, uint16_t bg, bool deg = false) {
  fb.setFont(&fonts::DejaVu18);
  fb.setTextDatum(right ? textdatum_t::top_right : textdatum_t::top_left);
  fb.setTextColor(red ? C_ONRED : C_GREY, bg);
  fb.drawString(lbl, x, y);
  fb.setFont(&fonts::DejaVu40);
  int wv = fb.textWidth(val);
  fb.setFont(&fonts::DejaVu18);
  int wu = unit && *unit ? fb.textWidth(unit) + 2 : 0;
  if (deg) wv += 12;  // Platz für den Grad-Kringel
  int x0 = right ? x - wv - wu : x;
  const int by = y + 52;   // Grundlinie des Werts
  fb.setFont(&fonts::DejaVu40); fb.setTextDatum(textdatum_t::baseline_left); fb.setTextColor(red ? C_ONRED : C_WHITE, bg);
  fb.drawString(val, x0, by);
  if (deg) { fb.drawCircle(x0 + wv - 6, by - 25, 4, red ? C_ONRED : C_WHITE); fb.drawCircle(x0 + wv - 6, by - 25, 3, red ? C_ONRED : C_WHITE); }
  if (wu) { fb.setFont(&fonts::DejaVu18); fb.setTextColor(red ? C_ONRED : C_GREY, bg); fb.drawString(unit, x0 + wv + 2, by); }
}

static void btn(int x, int y, int w, int h, const char* lbl, uint16_t brd, uint16_t txt, uint16_t fill, bool red, uint16_t bg);
// Dialog „Service-Zähler zurücksetzen“ über dem Motor-Screen (Koordinaten gleich in svcTouch)
static void svcDialog(bool red, uint16_t bg) {
  const uint16_t fill = red ? bg : C_HDR, brd = red ? C_ONRED : C_GREY;
  sqFill(200, 96, 400, 288, 14, fill);
  for (int i = 0; i < 2; i++) sqRect(200 + i, 96 + i, 400 - 2 * i, 288 - 2 * i, 14 - i, brd);
  centerText("RESET SERVICE COUNTER?", 400, 136, &fonts::DejaVu24, red ? C_ONRED : C_WHITE, fill);
  centerText("Service done at engine hours", 400, 170, &fonts::DejaVu18, red ? C_ONRED : C_GREY, fill);
  char b[16]; snprintf(b, sizeof(b), "%d h", svcVal);
  centerText(b, 400, 222, &fonts::DejaVu40, red ? C_ONRED : C_WHITE, fill);
  btn(236, 194, 64, 56, "", C_GREY, C_WHITE, C_TPILL, red, fill);
  btn(500, 194, 64, 56, "", C_GREY, C_WHITE, C_TPILL, red, fill);
  uint16_t ac = red ? C_ONRED : C_WHITE;
  fb.fillTriangle(268, 230, 257, 214, 279, 214, ac);   // ▼
  fb.fillTriangle(532, 214, 521, 230, 543, 230, ac);   // ▲
  btn(220, 308, 174, 56, "CANCEL", C_GREY, C_WHITE, C_TPILL, red, fill);
  btn(406, 308, 174, 56, "RESET", C_GREEN, C_GREEN, C_TPILL, red, fill);
}
static void svcTouch(int x, int y) {
  if (y >= 190 && y < 254 && x >= 226 && x < 310) svcVal = max(0, svcVal - 1);
  else if (y >= 190 && y < 254 && x >= 490 && x < 574) svcVal = min(svcMax, svcVal + 1);
  else if (y >= 300 && y < 372 && x >= 210 && x < 400) svcDlg = false;
  else if (y >= 300 && y < 372 && x >= 400 && x < 590) { svcRequest = svcVal; svcDlg = false; }
  else if (x < 200 || x >= 600 || y < 96 || y >= 384) svcDlg = false;   // Tipp daneben = abbrechen
}

static void enginePage(const DashState& s, bool online, bool red, uint16_t bg) {
  for (int i = 0; i < 2; i++) sqRect(12 + i, 56 + i, 376 - 2 * i, 392 - 2 * i, 14 - i, red ? C_ONRED : C_BORDER);
  tacho(s, online, red, bg);
  char v[16], sub[72], u[8];
  // Ecken am Drehzahlmesser: SOG oben links, AWS oben rechts, Wassertemperatur unten links, AWA unten rechts
  if (online && !isnan(s.mSog)) snprintf(v, sizeof(v), "%.1f", s.mSog); else strcpy(v, "--");
  cornerValue(26, 64, false, "SOG", v, "kn", red, bg);
  if (online && !isnan(s.mAws)) snprintf(v, sizeof(v), "%.1f", s.mAws); else strcpy(v, "--");
  cornerValue(374, 64, true, "AWS", v, "kn", red, bg);
  if (online && s.mAwa != NA_I) { snprintf(v, sizeof(v), "%d", abs(s.mAwa)); strcpy(u, s.mAwa < 0 ? "P" : s.mAwa > 0 ? "S" : ""); }
  else { strcpy(v, "--"); u[0] = 0; }
  cornerValue(374, 384, true, "AWA", v, u, red, bg, online && s.mAwa != NA_I);
  if (online && !isnan(s.mWtemp)) snprintf(v, sizeof(v), "%.1f", s.mWtemp); else strcpy(v, "--");
  cornerValue(26, 384, false, "WATER", v, "C", red, bg, online && !isnan(s.mWtemp));
  // TEMP mit Alarm: Warnung orange, Alarm = Box blinkt (unabhängig vom Quittieren, solange zu heiß)
  {
    bool al = online && !strcmp(s.mTst, "alarm"), wr = online && !strcmp(s.mTst, "warn");
    bool flash = al && !red && (millis() / 500) % 2;
    uint16_t tbg = flash ? C_RED_BG : bg;
    const int ty0 = 56, th = 124;
    if (flash) sqFill(400, ty0, 189, th, 14, C_RED_BG);
    engTile(400, ty0, 189, "TEMP", red, tbg);
    if (al || wr) for (int i = 0; i < (al ? 4 : 3); i++) sqRect(400 + i, ty0 + i, 189 - 2 * i, th - 2 * i, 14 - i, red ? C_ONRED : al ? C_RED : C_AMBER);
    snprintf(v, sizeof(v), "max %d C", s.mTalarm);
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_right); fb.setTextColor(red || flash ? C_ONRED : C_DIM, tbg);
    fb.drawString(v, 400 + 189 - 16, ty0 + 20);
    engValue(416, ty0 + 12, "", "", online && s.mTemp != NA_I ? (s.mTempLive ? "coolant" : "last known") : "", red || flash, tbg);
    uint16_t tc = red || flash ? C_ONRED : al ? C_RED : wr ? C_AMBER : C_WHITE;
    int xe = drawDeg(416, ty0 + 78, online ? s.mTemp : NA_I, &fonts::DejaVu40, 29, tc, tbg);
    fb.setFont(&fonts::DejaVu18); fb.setTextDatum(textdatum_t::baseline_left); fb.setTextColor(red || flash ? C_ONRED : C_GREY, tbg);
    fb.drawString("C", xe, ty0 + 78);
  }
  engTile(599, 56, 189, "HOURS", red, bg);
  if (online && !isnan(s.mHrs)) snprintf(v, sizeof(v), "%.1f", s.mHrs); else strcpy(v, "--");
  {
    // Service-Zähler: Balken füllt sich bis zum Intervall, Farbe über die Boxbreite grün → orange, überfällig = rot
    bool svOk = online && !isnan(s.mSvcLeft) && s.mSvcInt > 0, over = svOk && s.mSvcLeft < 0;
    if (!svOk) strcpy(sub, online && !isnan(s.mHrs) ? "tap to set service" : "engine hours");
    else if (!over) snprintf(sub, sizeof(sub), "service in %d h", (int)lroundf(s.mSvcLeft));
    else snprintf(sub, sizeof(sub), "OVERDUE +%d h", (int)lroundf(-s.mSvcLeft));
    engValue(615, 64, v, "h", "", red, bg);
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left);
    fb.setTextColor(red ? C_ONRED : over ? C_RED : C_DIM, bg);
    fb.drawString(sub, 615, 148);
    if (svOk) {
      const int bx = 615, by = 162, bw = 157, bh = 8;
      int fw = (int)(bw * constrain((s.mSvcInt - s.mSvcLeft) / s.mSvcInt, 0.0f, 1.0f));
      if (!red) sqFill(bx, by, bw, bh, 4, C_TPILL); else sqRect(bx, by, bw, bh, 4, C_ONRED);
      if (red) { if (fw > 0) sqFill(bx, by, max(fw, 8), bh, 4, C_ONRED); }
      else if (over) sqFill(bx, by, bw, bh, 4, C_RED);
      else for (int i = 0; i < fw; i++) {
        // Farbe hängt an der x-Position (nicht am Füllstand): links grün, am Boxende orange
        uint32_t a = C_GREEN, b = C_AMBER; int t = i * 256 / bw;
        uint16_t c = ((((a >> 11) * (256 - t) + (b >> 11) * t) >> 8) << 11) | (((((a >> 5) & 63) * (256 - t) + ((b >> 5) & 63) * t) >> 8) << 5) | ((((a & 31) * (256 - t) + (b & 31) * t) >> 8));
        fb.drawFastVLine(bx + i, by, bh, c);
      }
    }
  }
  engTile(400, 188, 189, "FUEL RATE", red, bg);
  if (online && !isnan(s.mLph)) snprintf(v, sizeof(v), "%.1f", s.mLph); else strcpy(v, "--");
  engValue(416, 200, v, "l/h", !isnan(s.mLph) ? (s.mEst ? "estimated from rpm" : "sensor") : (s.mOn ? "" : "engine off"), red, bg);
  // DIESEL: Haupttank und Tagestank untereinander (Prozent, Liter, Balken), Summe oben rechts
  engTile(599, 188, 189, "DIESEL", red, bg);
  if (online && s.mTotalL != NA_I) {
    snprintf(sub, sizeof(sub), "%d L TOTAL", s.mTotalL);
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_right); fb.setTextColor(red ? C_ONRED : C_DIM, bg);
    fb.drawString(sub, 772, 208);
  }
  auto fuelRow = [&](int y, const char* lbl, uint16_t lc, int pct, int l, uint16_t vc, uint16_t barC) {
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::baseline_left); fb.setTextColor(red ? C_ONRED : lc, bg);
    fb.drawString(lbl, 615, y);
    if (online && l != NA_I) snprintf(sub, sizeof(sub), "%d l", l); else strcpy(sub, "");
    fb.setTextDatum(textdatum_t::baseline_right); fb.setTextColor(red ? C_ONRED : C_GREY, bg);
    fb.drawString(sub, 772, y);
    if (online && pct != NA_I) snprintf(v, sizeof(v), "%d %%", pct); else strcpy(v, "--");
    fb.setFont(&fonts::DejaVu24); fb.setTextColor(red ? C_ONRED : vc, bg);
    fb.drawString(v, 724, y + 2);
    sqFill(615, y + 8, 157, 6, 0, red ? C_ONRED : C_BORDER);
    if (online && pct != NA_I && pct > 0) sqFill(615, y + 8, 157 * constrain(pct, 0, 100) / 100, 6, 0, red ? C_RED_BG : barC);
  };
  fuelRow(s.mDay ? 246 : 262, "MAIN", C_GREY, s.mFuelPct, s.mFuelL, C_WHITE, C_FUELBAR);
  if (s.mDay)
    fuelRow(286, "DAY", C_TFUEL, s.mDayPct, s.mDayL, !strcmp(s.mDaySt, "high") ? C_RED : !strcmp(s.mDaySt, "warn") ? C_AMBER : C_WHITE, C_TDAY);
  engTile(400, 320, 388, online && s.mRangePlan ? "RANGE (PLANNING)" : "RANGE AT CURRENT RPM", red, bg, 128);
  bool rOk = online && !isnan(s.mRangeH);
  if (rOk) snprintf(v, sizeof(v), "%.1f", s.mRangeH); else strcpy(v, "--");
  // Reichweite rechnet Node-RED mit Haupttank + Tagestank
  char tot[20] = "";
  if (online && s.mTotalL != NA_I) snprintf(tot, sizeof(tot), " - %d l on board", s.mTotalL);
  if (rOk && s.mRangePlan) snprintf(sub, sizeof(sub), "engine off - plan %.1f l/h, %.1f kn%s", s.mPlanLph, s.mPlanSog, tot);
  else if (!rOk) snprintf(sub, sizeof(sub), "engine off%s", tot);
  else if (s.mRangeNm != NA_I) snprintf(sub, sizeof(sub), "at %.1f l/h, %.1f kn%s", s.mLph, s.mSog, tot);
  else snprintf(sub, sizeof(sub), "at %.1f l/h (no SOG)%s", s.mLph, tot);
  engValue(416, 334, v, "h", sub, red, bg);
  if (rOk && s.mRangeNm != NA_I) { snprintf(v, sizeof(v), "%d", s.mRangeNm); engValue(600, 334, v, "nm", "", red, bg); }
}

// ── Screen 8: SOS — VHF-Notruf zum Ablesen (MAYDAY / PAN PAN) ──────────────
// Text mit UTF-8-"°": die DejaVu-Fonts haben kein Grad-Zeichen → als kleiner Kringel gezeichnet
static int drawTextDeg(const char* str, int x, int y, const lgfx::IFont* font, uint16_t col, uint16_t bg) {
  char seg[96]; int n = 0;
  fb.setFont(font); fb.setTextDatum(textdatum_t::top_left); fb.setTextColor(col, bg);
  int h = fb.fontHeight();
  for (const char* p = str; ; p++) {
    bool deg = (uint8_t)p[0] == 0xC2 && (uint8_t)p[1] == 0xB0;
    if (deg || !*p || n >= (int)sizeof(seg) - 1) {
      seg[n] = 0;
      if (n) { fb.drawString(seg, x, y); x += fb.textWidth(seg); n = 0; }
      if (deg) { int rr = max(2, h / 9); fb.drawCircle(x + rr + 1, y + rr + 2, rr, col); x += 2 * rr + 4; p++; continue; }
      if (!*p) break;
    }
    seg[n++] = *p;
  }
  return x;
}

static void sosPage(const DashState& s, bool online, bool red, uint16_t bg) {
  // Umschalter MAYDAY / PAN PAN
  btn(12, 56, 384, 44, "MAYDAY", sosPanPan ? C_DIM : C_RED, sosPanPan ? C_GREY : C_WHITE, sosPanPan ? C_BLACK : C_RED_BG, red, bg);
  btn(404, 56, 384, 44, "PAN PAN", sosPanPan ? C_AMBER : C_DIM, sosPanPan ? C_INK : C_GREY, sosPanPan ? C_AMBER : C_BLACK, red, bg);
  // Schritt-Tabs
  static const char* tabs[] = {"1 - CALL  >", "2 - POSITION  >", "3 - SITUATION"};
  for (int i = 0; i < 3; i++) {
    int tx = 12 + i * 262, tw = 252;
    bool on = sosStep == i;
    sqRect(tx, 106, tw, 26, 7, red ? C_ONRED : on ? C_WSUN : C_BORDER);
    centerText(tabs[i], tx + tw / 2, 119, &fonts::DejaVu12, red ? C_ONRED : on ? C_WSUN : C_DIM, bg);
  }
  for (int i = 0; i < 2; i++) sqRect(12 + i, 138 + i, 776 - 2 * i, 310 - 2 * i, 12 - i, red ? C_ONRED : C_BORDER);
  // Zeilen des aktuellen Schritts: kind 0 groß, 1 klein (Lautschrift/UTC), 2 Position gelb, 3 Platzhalter orange, 4 mittel, 5 Hinweis
  const char* N = s.sosName[0] ? s.sosName : "SUKI";
  const char* cs = s.sosCs[0] ? s.sosCs : "[CALL SIGN]";
  const char* mm = s.sosMmsi[0] ? s.sosMmsi : "[MMSI]";
  char l[7][80]; uint8_t kind[7]; int n = 0;
  auto add = [&](uint8_t k, const char* t) { if (n < 7) { strlcpy(l[n], t, sizeof(l[n])); kind[n++] = k; } };
  char b[80];
  bool pos = online && s.sosLat[0];
  if (sosStep == 0) {
    if (!sosPanPan) {
      add(5, "1 - Lift red DISTRESS cover, hold 5 s   2 - Channel 16, high power   3 - Read slowly:");
      add(0, "MAYDAY - MAYDAY - MAYDAY");
    } else {
      add(5, "1 - Channel 16, high power   2 - Read slowly   3 - Wait for reply");
      add(0, "PAN PAN - PAN PAN - PAN PAN");
      add(4, "ALL STATIONS - ALL STATIONS - ALL STATIONS");
    }
    snprintf(b, sizeof(b), "THIS IS %s - %s - %s", N, N, N); add(0, b);
    snprintf(b, sizeof(b), "CALL SIGN %s", cs); add(0, b);
    add(1, s.sosPhon);
    snprintf(b, sizeof(b), "MMSI %s", mm); add(sosPanPan ? 4 : 0, b);
  } else if (sosStep == 1) {
    if (!sosPanPan) { snprintf(b, sizeof(b), "MAYDAY %s", N); add(0, b); }
    add(0, "MY POSITION");
    if (pos) { add(2, s.sosLat); add(2, s.sosLon); add(4, s.sosUtc); }   // ausgeschrieben zum Vorlesen
    else add(3, "[READ POSITION FROM PLOTTER]");
  } else {
    if (!sosPanPan) { add(3, "[SINKING / FIRE / MAN OVERBOARD]"); add(0, "I REQUIRE IMMEDIATE ASSISTANCE"); }
    else { add(3, "[ENGINE FAILURE / INJURED CREW]"); add(3, "I REQUIRE [TOW / MEDICAL]"); }
    snprintf(b, sizeof(b), "%d PERSONS ON BOARD", s.sosPob); add(0, b);
    add(4, s.sosDesc);
    add(0, "OVER");
  }
  int y = 148;
  for (int i = 0; i < n; i++) {
    uint8_t k = kind[i];
    uint16_t c = red ? C_ONRED : k == 2 || k == 5 ? C_WSUN : k == 3 ? C_AMBER : k == 1 ? C_GREY : C_WHITE;
    const lgfx::IFont* f = k == 1 || k == 5 ? (const lgfx::IFont*)&fonts::DejaVu12 : k == 4 ? (const lgfx::IFont*)&fonts::DejaVu24 : &fonts::DejaVu40;
    fb.setFont(f);
    if (fb.textWidth(l[i]) > 744 && f == &fonts::DejaVu40) f = &fonts::DejaVu24;   // zu lang → kleiner
    int step = f == &fonts::DejaVu40 ? 50 : f == &fonts::DejaVu24 ? 36 : 22;
    drawTextDeg(l[i], 30, y, f, c, bg);
    y += step;
  }
}

// ── Screen 5: Segeln — B&G-Windanzeige + Rigg-Load (Cyclops) ─────────────
static void windDial(const DashState& s, bool online, bool red, uint16_t bg) {
  const int cx = 200, cy = 252, R = 140;
  auto A = [](float d) { return d - 90.0f; };  // 0° = Bug oben
  auto P = [&](float r, float a, int& x, int& y) { float t = a * PI / 180; x = cx + cosf(t) * r; y = cy + sinf(t) * r; };
  if (!red) fb.fillCircle(cx, cy, R + 4, C_TFACE);
  fb.drawCircle(cx, cy, R + 4, red ? C_ONRED : C_TBEZEL); fb.drawCircle(cx, cy, R + 3, red ? C_ONRED : C_TBEZEL);
  uint16_t face = red ? bg : C_TFACE;
  thickArc(cx, cy, R - 6, A(-s.closeTo), A(-s.closeFrom), 10, red ? C_ONRED : C_RED);
  thickArc(cx, cy, R - 6, A(s.closeFrom), A(s.closeTo), 10, red ? C_ONRED : C_TZG);
  char b[12];
  for (int d = -170; d <= 180; d += 10) {
    bool mj = d % 30 == 0;
    int x0, y0, x1, y1;
    P(R - (mj ? 26 : 18), A(d), x0, y0); P(R - 12, A(d), x1, y1);
    fbWideLine(x0, y0, x1, y1, mj ? 1.5f : 0.7f, red ? C_ONRED : (mj ? C_WHITE : C_DIM));
    if (mj && abs(d) <= 120 && d != 0) {
      int nx, ny; P(R - 42, A(d), nx, ny);
      snprintf(b, sizeof(b), "%d", abs(d));
      centerText(b, nx, ny, &fonts::DejaVu18, red ? C_ONRED : C_GREY, face);
    }
  }
  // Boot (Rumpf als Polygon, Fächer aus Dreiecken)
  static const int8_t hull[][2] = {{0, -36}, {9, -24}, {13, -6}, {13, 10}, {10, 30}, {-10, 30}, {-13, 10}, {-13, -6}, {-9, -24}};
  const int nh = sizeof(hull) / sizeof(hull[0]);
  for (int i = 0; i < nh; i++) {
    int j = (i + 1) % nh;
    if (!red) fb.fillTriangle(cx, cy, cx + hull[i][0], cy + hull[i][1], cx + hull[j][0], cy + hull[j][1], C_TPILL);
    fb.drawLine(cx + hull[i][0], cy + hull[i][1], cx + hull[j][0], cy + hull[j][1], red ? C_ONRED : C_DIM);
  }
  // wahrer Wind: gefülltes Dreieck
  if (online && s.sTwa != NA_I) {
    int x0, y0, x1, y1, x2, y2;
    P(R - 30, A(s.sTwa), x0, y0); P(R - 4, A(s.sTwa - 5), x1, y1); P(R - 4, A(s.sTwa + 5), x2, y2);
    fb.fillTriangle(x0, y0, x1, y1, x2, y2, red ? C_ONRED : C_TVAL);
  }
  // scheinbarer Wind: Zeiger, rot = Backbord, grün = Steuerbord
  if (online && s.sAwa != NA_I) {
    int tx, ty, lx, ly, rx, ry, bx, by;
    float a = A(s.sAwa);
    P(R - 8, a, tx, ty); P(8, a - 90, lx, ly); P(8, a + 90, rx, ry); P(26, a + 180, bx, by);
    uint16_t nc = red ? C_ONRED : (s.sAwa < 0 ? C_TNDL : C_GREEN);
    fb.fillTriangle(tx, ty, lx, ly, rx, ry, nc);
    fb.fillTriangle(bx, by, lx, ly, rx, ry, nc);
  }
  fb.fillCircle(cx, cy, 9, red ? bg : C_TPILL);
  fb.drawCircle(cx, cy, 9, red ? C_ONRED : C_GREY);
  // AWA oben, AWS unten
  if (online && s.sAwa != NA_I) {
    fb.setFont(&fonts::DejaVu24);
    snprintf(b, sizeof(b), "%d", abs(s.sAwa));
    int w = fb.textWidth(b) + 10 + (s.sAwa ? fb.textWidth(" S") : 0);
    int xe = drawDeg(cx - w / 2, cy - 42, abs(s.sAwa), &fonts::DejaVu24, 17, red ? C_ONRED : C_WHITE, face);
    if (s.sAwa) { fb.setFont(&fonts::DejaVu24); fb.setTextDatum(textdatum_t::baseline_left); fb.drawString(s.sAwa < 0 ? "P" : "S", xe + 2, cy - 42); }
  } else centerText("--", cx, cy - 50, &fonts::DejaVu24, red ? C_ONRED : C_GREY, face);
}

// Windanzeige im Stil des Drehzahlmessers: gleiche Zifferblatt-, Band-, Strich-, Zeiger- und Feldgestaltung,
// Außenband = Am-Wind-Sektoren (einstellbar), Innenbogen = Bug → AWA, Neel-Logo statt Volvo Penta (kein Digitalfeld,
// damit der Zeiger bei Raumwind frei bleibt)
static void windDialTacho(const DashState& s, bool online, bool red, uint16_t bg) {
  const int cx = 200, cy = 252, R = 140;
  auto A = [](float d) { return d - 90.0f; };
  auto P = [&](float r, float a, int& x, int& y) { float t = a * PI / 180; x = cx + cosf(t) * r; y = cy + sinf(t) * r; };
  uint16_t on1 = red ? C_ONRED : 0;
  if (!red) fb.fillCircle(cx, cy, R + 4, C_TFACE);
  fb.drawCircle(cx, cy, R + 4, red ? C_ONRED : C_TBEZEL);
  fb.drawCircle(cx, cy, R + 3, red ? C_ONRED : C_TBEZEL);
  uint16_t face = red ? bg : C_TFACE;
  thickArc(cx, cy, R - 4, A(-s.closeTo), A(-s.closeFrom), 8, red ? on1 : C_RED);
  thickArc(cx, cy, R - 4, A(s.closeFrom), A(s.closeTo), 8, red ? on1 : C_TZG);
  if (!red) thickArc(cx, cy, R - 20, 0, 360, 14, C_TTRACK);
  bool hasAwa = online && s.sAwa != NA_I;
  if (hasAwa && s.sAwa != 0) {
    if (s.sAwa < 0) thickArc(cx, cy, R - 20, A(s.sAwa), A(0), 14, red ? on1 : C_TNDL);
    else thickArc(cx, cy, R - 20, A(0), A(s.sAwa), 14, red ? on1 : C_GREEN);
  }
  char b[12];
  for (int d = -170; d <= 180; d += 10) {
    bool mj = d % 30 == 0;
    int x0, y0, x1, y1;
    P(R - (mj ? 46 : 34), A(d), x0, y0); P(R - 30, A(d), x1, y1);
    fbWideLine(x0, y0, x1, y1, mj ? 2.0f : 0.7f, red ? C_ONRED : (mj ? C_WHITE : C_DIM));
    // Skalenzahl ausblenden, solange die Winkel-Blase an ihr vorbeizieht
    bool near = hasAwa && abs((((d - s.sAwa) % 360) + 540) % 360 - 180) < 22;
    if (mj && d != 0 && abs(d) <= 120 && !near) {
      int nx, ny; P(R - 60, A(d), nx, ny);
      snprintf(b, sizeof(b), "%d", abs(d));
      centerText(b, nx, ny, &fonts::DejaVu18, red ? C_ONRED : C_WHITE, face);
    }
  }
  // Neel-Logo unter der Nabe
  drawAlpha4(LOGO_NEEL, LOGO_NEEL_W, LOGO_NEEL_H, cx - LOGO_NEEL_W / 2, cy + 48, red ? C_ONRED : C_GREY, face);
  // wahrer Wind: gefülltes Dreieck am Rand
  if (online && s.sTwa != NA_I) {
    int x0, y0, x1, y1, x2, y2;
    P(R - 26, A(s.sTwa), x0, y0); P(R + 2, A(s.sTwa - 5), x1, y1); P(R + 2, A(s.sTwa + 5), x2, y2);
    fb.fillTriangle(x0, y0, x1, y1, x2, y2, red ? C_ONRED : C_TVAL);
  }
  // Zeiger wie beim Drehzahlmesser, Farbe nach Seite
  uint16_t ndl = red ? C_ONRED : (hasAwa && s.sAwa > 0 ? C_GREEN : C_TNDL);
  if (hasAwa) {
    float na = A(s.sAwa);
    int tx, ty, lx, ly, rx, ry, bx, by;
    P(R - 26, na, tx, ty); P(7, na - 90, lx, ly); P(7, na + 90, rx, ry); P(22, na + 180, bx, by);
    fb.fillTriangle(tx, ty, lx, ly, rx, ry, ndl);
    fb.fillTriangle(bx, by, lx, ly, rx, ry, ndl);
  }
  fb.fillCircle(cx, cy, 10, red ? bg : C_TPILL);
  fb.drawCircle(cx, cy, 10, ndl); fb.drawCircle(cx, cy, 9, ndl);
  // Windwinkel als Wertblase an der Zeigerspitze — wandert mit, wird nie vom Zeiger verdeckt
  if (hasAwa) {
    int bx, by; P(R - 26, A(s.sAwa), bx, by);
    snprintf(b, sizeof(b), "%d", abs(s.sAwa));
    fb.setFont(&fonts::DejaVu18);
    int w = fb.textWidth(b) + 7 + (s.sAwa ? fb.textWidth(" S") : 0);
    int bw = max(60, w + 14);   // Blase passt sich der Textbreite an
    if (!red) sqFill(bx - bw / 2, by - 12, bw, 24, 12, C_BLACK);
    sqRect(bx - bw / 2, by - 12, bw, 24, 12, ndl); sqRect(bx - bw / 2 + 1, by - 11, bw - 2, 22, 11, ndl);
    uint16_t bb = red ? bg : C_BLACK;
    int xe = drawDeg(bx - w / 2, by + 6, abs(s.sAwa), &fonts::DejaVu18, 13, red ? C_ONRED : C_WHITE, bb);
    if (s.sAwa) { fb.setFont(&fonts::DejaVu18); fb.setTextDatum(textdatum_t::baseline_left); fb.setTextColor(red ? C_ONRED : C_WHITE, bb); fb.drawString(s.sAwa < 0 ? "P" : "S", xe + 1, by + 6); }
  }
}

static void rigTileDraw(int x, int y, const char* label, float t, const char* st, const DashState& s, bool online, bool red, uint16_t bg) {
  // kompakt (halbe Höhe): Name + Status, Wert, Balken mit Zonen, Grenzmarken
  const int w = 189, h = 144;
  bool al = online && !strcmp(st, "alarm"), wr = online && !strcmp(st, "warn"), ok = online && !strcmp(st, "ok");
  uint16_t col = red ? C_ONRED : al ? C_RED : wr ? C_AMBER : ok ? C_GREEN : C_DIM;
  uint16_t brd = red ? C_ONRED : al ? C_RED : wr ? C_AMBER : C_BORDER;
  for (int i = 0; i < (al ? 4 : 2); i++) sqRect(x + i, y + i, w - 2 * i, h - 2 * i, 14 - i, brd);
  fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(red ? C_ONRED : C_GREY, bg);
  fb.drawString(label, x + 14, y + 16);
  fb.setTextDatum(textdatum_t::middle_right); fb.setTextColor(col, bg);
  fb.drawString(al ? "ALARM" : wr ? "HIGH" : ok ? "OK" : "", x + w - 14, y + 16);  // ohne Daten: nur "--" als Wert
  char b[16];
  bool has = online && !isnan(t);
  if (has) snprintf(b, sizeof(b), "%.2f", t); else strcpy(b, "--");
  fb.setFont(&fonts::DejaVu24); fb.setTextDatum(textdatum_t::baseline_left); fb.setTextColor(has ? col : (red ? C_ONRED : C_DIM), bg);
  fb.setTextSize(1.4f);
  fb.drawString(b, x + 14, y + 74);
  int wv = fb.textWidth(b);
  fb.setTextSize(1);
  fb.setFont(&fonts::DejaVu18); fb.setTextColor(red ? C_ONRED : C_GREY, bg);
  fb.drawString("t", x + 14 + wv + 5, y + 74);
  const int bx = x + 14, by = y + 100, bw = w - 28, bh = 12;
  float sc = s.rigScale > 0 ? s.rigScale : 5;
  auto px = [&](float v) { return (int)(bw * constrain(v / sc, 0.0f, 1.0f)); };
  int pw = px(s.rigWarn), pa = px(s.rigAlarm);
  if (!red) {
    fb.fillRect(bx, by, pw, bh, C_ZG);
    fb.fillRect(bx + pw, by, pa - pw, bh, C_ZO);
    fb.fillRect(bx + pa, by, bw - pa, bh, C_ZR);
  } else fb.drawRect(bx, by, bw, bh, C_ONRED);
  if (has && px(t) > 0) fb.fillRect(bx, by, px(t), bh, red ? C_ONRED : col);
  snprintf(b, sizeof(b), "%.1f", s.rigWarn);
  centerText(b, bx + pw, by + bh + 9, &fonts::DejaVu9, red ? C_ONRED : C_GREY, bg);
  snprintf(b, sizeof(b), "%.1f", s.rigAlarm);
  centerText(b, bx + pa, by + bh + 9, &fonts::DejaVu9, red ? C_ONRED : C_GREY, bg);
}

static void sailPage(const DashState& s, bool online, bool red, uint16_t bg) {
  for (int i = 0; i < 2; i++) sqRect(12 + i, 56 + i, 376 - 2 * i, 392 - 2 * i, 14 - i, red ? C_ONRED : C_BORDER);
  if (s.classicDial) windDial(s, online, red, bg); else windDialTacho(s, online, red, bg);
  char v[16], u[8];
  // Ecken: SOG links oben, TWA rechts oben, TWS rechts unten, TWD links unten
  const char* tl = s.sTwCalc ? "TWA calc" : "TWA";
  const char* sl2 = s.sTwCalc ? "TWS calc" : "TWS";
  if (online && !isnan(s.sSog)) snprintf(v, sizeof(v), "%.1f", s.sSog); else strcpy(v, "--");
  cornerValue(26, 64, false, "SOG", v, "kn", red, bg);
  if (online && s.sTwa != NA_I) { snprintf(v, sizeof(v), "%d", abs(s.sTwa)); strcpy(u, s.sTwa < 0 ? "P" : "S"); }
  else { strcpy(v, "--"); u[0] = 0; }
  cornerValue(374, 64, true, tl, v, u, red, bg, online && s.sTwa != NA_I);
  if (online && !isnan(s.sTws)) snprintf(v, sizeof(v), "%.1f", s.sTws); else strcpy(v, "--");
  cornerValue(374, 384, true, sl2, v, "kn", red, bg);
  if (online && s.sTwd != NA_I) { snprintf(v, sizeof(v), "%d", s.sTwd); strlcpy(u, card8(s.sTwd), sizeof(u)); }
  else { strcpy(v, "--"); u[0] = 0; }
  cornerValue(26, 384, false, "TWD", v, u, red, bg, online && s.sTwd != NA_I);
  // AWS-Box mit Verlaufsdiagramm (wie die Wind-Kachel auf Screen 1)
  const int ax = 400, ay = 56, aw = 388, ah = 240;
  if (online) histChart(s.sAwsHist, s.sAwsN, ax + 2, aw - 4, ay + 110, ay + ah - 2, true, false, red, bg);
  for (int i = 0; i < 2; i++) sqRect(ax + i, ay + i, aw - 2 * i, ah - 2 * i, 14 - i, red ? C_ONRED : C_BORDER);
  gTransp = true;
  fb.setFont(&fonts::DejaVu18); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(red ? C_ONRED : C_GREY);
  fb.drawString("AWS", ax + 16, ay + 22);
  if (s.sWin) {
    if (s.sWin >= 60) snprintf(v, sizeof(v), "%d h", s.sWin / 60); else snprintf(v, sizeof(v), "%d min", s.sWin);
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_right); fb.setTextColor(red ? C_ONRED : C_DIM);
    fb.drawString(v, ax + aw - 16, ay + 22);
  }
  if (online && !isnan(s.sAws)) snprintf(v, sizeof(v), "%.1f", s.sAws); else strcpy(v, "--");
  fb.setFont(&fB72); fb.setTextDatum(textdatum_t::baseline_left); fb.setTextColor(red ? C_ONRED : C_WHITE);
  fb.drawString(v, ax + 16, ay + 112);
  int wv = fb.textWidth(v);
  fb.setFont(&fonts::DejaVu24); fb.setTextColor(red ? C_ONRED : C_GREY);
  fb.drawString("kn", ax + 16 + wv + 8, ay + 112);
  char sub[48], m[8];
  if (online && !isnan(s.sAwsMax)) snprintf(m, sizeof(m), "%.1f", s.sAwsMax); else strcpy(m, "--");
  char st[8];
  if (online && !isnan(s.sStw)) snprintf(st, sizeof(st), "%.1f", s.sStw); else strcpy(st, "--");
  snprintf(sub, sizeof(sub), "Max 10' %s kn - STW %s kn", m, st);
  fb.setFont(&fonts::DejaVu18); fb.setTextColor(red ? C_ONRED : C_GREY);
  fb.drawString(sub, ax + 16, ay + 140);
  gTransp = false;
  rigTileDraw(400, 304, "PORT LOAD", s.rigP, s.rigPst, s, online, red, bg);
  rigTileDraw(599, 304, "STBD LOAD", s.rigS, s.rigSst, s, online, red, bg);
}

// ── Screen 7: Anker (Radar-Ansicht, Nord oben, Mitte = Anker) ─────────────
static const char* card8(int d) {
  static const char* C[] = {"N", "NE", "E", "SE", "S", "SW", "W", "NW"};
  return C[((int)lroundf(((d % 360) + 360) % 360 / 45.0f)) % 8];
}
static void dashedCircle(int cx, int cy, int r, uint16_t c, int on, int off) {
  float circ = 2 * PI * r; int n = max(8, (int)(circ / (on + off)));
  for (int i = 0; i < n; i++) {
    float a0 = i * 2 * PI / n, a1 = a0 + 2 * PI / n * on / (on + off);
    fb.drawLine(cx + cosf(a0) * r, cy + sinf(a0) * r, cx + cosf(a1) * r, cy + sinf(a1) * r, c);
  }
}
static void dashedLine(int x0, int y0, int x1, int y1, uint16_t c) {
  float d = hypotf(x1 - x0, y1 - y0); int n = max(1, (int)(d / 8));
  for (int i = 0; i < n; i++) {
    float t0 = (float)i / n, t1 = t0 + 0.5f / n;
    fb.drawLine(x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0, x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1, c);
  }
}
static void anchorGlyph(int x, int y, uint16_t c) {
  fb.drawCircle(x, y - 8, 3, c);
  fbWideLine(x, y - 5, x, y + 11, 1, c);
  fbWideLine(x - 6, y - 1, x + 6, y - 1, 1, c);
  fb.drawArc(x, y + 4, 10, 9, 20, 160, c);
}
static void btn(int x, int y, int w, int h, const char* lbl, uint16_t brd, uint16_t txt, uint16_t fill, bool red, uint16_t bg) {
  if (!red) sqFill(x, y, w, h, 9, fill);
  sqRect(x, y, w, h, 9, red ? C_ONRED : brd);
  sqRect(x + 1, y + 1, w - 2, h - 2, 8, red ? C_ONRED : brd);
  fb.setFont(&fonts::DejaVu18);   // passt die Beschriftung nicht (z. B. „DROP NOW“ im schmalen Knopf) → kleinere Schrift
  const lgfx::IFont* f = fb.textWidth(lbl) > w - 14 ? (const lgfx::IFont*)&fonts::DejaVu12 : &fonts::DejaVu18;
  centerText(lbl, x + w / 2, y + h / 2, f, red ? C_ONRED : txt, red ? bg : fill);
}
// Aktionsknöpfe je nach Zustand (gleich in Zeichnen und Touch)
static int anchorButtons(const DashState& s, ABtn* out) {
  int n = 0;
  if (s.ancAct) {
    out[n++] = {"up", "LIFT ANCHOR NOW", 2, true};
    if (s.aAlarming) out[n++] = {"mute", s.aMuted ? "MUTED" : "MUTE", 0, false};
  } else {
    out[n++] = {"drop_now", "DROP NOW", 1, true};
    out[n++] = {"set", "SET", 1, true};
    if (s.aHasLast) out[n++] = {"restore", "RESTORE", 0, true};
  }
  return n;
}
// Knopfbreite in der 288-px-Reihe: „LIFT ANCHOR NOW“ neben MUTE bekommt mehr Platz (gleich in Zeichnen und Touch)
static int abtnW(const ABtn* bt, int n, int i) {
  if (n == 2 && !strcmp(bt[0].act, "up")) return i == 0 ? 190 : 90;
  return n ? (288 - (n - 1) * 8) / n : 0;
}
static void anchorLocalSync(const DashState& s) {
  if (!aLocalInit && s.valid) {
    aRad = s.ancRad > 0 ? s.ancRad : 50;
    aChain = s.aChainDb != NA_I ? s.aChainDb : 0;
    aBrg = s.ancAct && s.aBrgDb != NA_I ? s.aBrgDb : (s.aHdg != NA_I ? s.aHdg : (s.aBrgDb != NA_I ? s.aBrgDb : 0));
    aBrgManual = false; aLocalInit = true;
  }
  if (!s.ancAct && !aBrgManual && s.aHdg != NA_I) aBrg = s.aHdg;  // Peilung folgt dem Kurs bis manuell geändert
}

static void anchorPage(const DashState& s, bool online, bool red, uint16_t bg) {
  anchorLocalSync(s);
  const bool act = online && s.ancAct, al = online && s.aAlarming;
  char b[48];
  // ── Radar
  const int MX = 12, MY = 56, MW = 476, MH = 392, cx = MX + 238, cy = MY + MH / 2 + 4;
  for (int i = 0; i < 2; i++) sqRect(MX + i, MY + i, MW - 2 * i, MH - 2 * i, 14 - i, red ? C_ONRED : C_BORDER);
  fbClip(MX + 2, MY + 2, MW - 4, MH - 4);
  int rad = act ? max(10, s.ancRad) : max(10, aRad);
  float ppm = 140.0f / rad * aZoom;
  static const int steps[] = {5, 10, 20, 25, 50, 100, 200, 500};
  int ringM = 1000;
  for (int v : steps) if (v * ppm >= 45) { ringM = v; break; }
  uint16_t ringC = red ? C_ONRED : C_BORDER;
  for (int k = 1; k * ringM * ppm < MW; k++) {
    int rr = k * ringM * ppm;
    dashedCircle(cx, cy, rr, ringC, 3, 5);
    if (cy - rr > MY + 14) {
      snprintf(b, sizeof(b), "%d m", k * ringM);
      fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::bottom_left); fb.setTextColor(red ? C_ONRED : C_DIM);
      fb.drawString(b, cx + 4, cy - rr - 2);
    }
  }
  uint16_t col = red ? C_ONRED : (al ? C_RED : act ? C_GREEN : C_AMBER);
  int rpx = rad * ppm;
  // aktiv: durchgezogener Kreis (3 px), sonst gestrichelt (Vorschau)
  if (act) { for (int k = -1; k <= 1; k++) fb.drawCircle(cx, cy, rpx + k, col); }
  else dashedCircle(cx, cy, rpx, col, 8, 6);
  // Track
  if (act && s.aTrackN > 1) {
    uint16_t tc = red ? C_ONRED : C_TVAL;
    for (int i = 1; i < s.aTrackN; i++)
      fb.drawLine(cx + s.aTrack[i - 1][0] * ppm, cy - s.aTrack[i - 1][1] * ppm, cx + s.aTrack[i][0] * ppm, cy - s.aTrack[i][1] * ppm, tc);
  }
  // Boot: aktiv = echte Position relativ zum Anker, sonst Vorschau (Anker = Boot + Peilung × Kette)
  bool haveBoat = online && (act ? s.aHasBoff : !isnan(s.aBlat));
  if (haveBoat) {
    float be, bn;
    if (act) { be = s.aBoffE; bn = s.aBoffN; }
    else { float t = aBrg * PI / 180; be = -sinf(t) * aChain; bn = -cosf(t) * aChain; }
    int bx = cx + be * ppm, by = cy - bn * ppm;
    dashedLine(cx, cy, bx, by, red ? C_ONRED : C_GREY);
    bx = constrain(bx, MX + 12, MX + MW - 12); by = constrain(by, MY + 12, MY + MH - 12);
    float h = (s.aHdg != NA_I ? s.aHdg : 0) * PI / 180;
    auto R = [&](float x, float y, int& ox, int& oy) { ox = bx + x * cosf(h) - y * sinf(h); oy = by + x * sinf(h) + y * cosf(h); };
    int x0, y0, x1, y1, x2, y2, x3, y3;
    R(0, -14, x0, y0); R(8, 10, x1, y1); R(0, 5, x2, y2); R(-8, 10, x3, y3);
    uint16_t bc = red ? C_ONRED : C_TVAL;
    fb.fillTriangle(x0, y0, x1, y1, x2, y2, bc);
    fb.fillTriangle(x0, y0, x2, y2, x3, y3, bc);
  }
  anchorGlyph(cx, cy, col);
  // Nordpfeil
  fb.fillTriangle(MX + 26, MY + 16, MX + 32, MY + 34, MX + 20, MY + 34, red ? C_ONRED : C_GREY);
  centerText("N", MX + 26, MY + 44, &fonts::DejaVu12, red ? C_ONRED : C_GREY, bg);
  // Zoom-Knöpfe
  const char* zl[] = {"+", "-", ""};
  for (int i = 0; i < 3; i++) {
    int zx = MX + 444, zy = MY + 32 + i * 48;   // Abstand zum Rand der Radar-Box
    fb.fillCircle(zx, zy, 20, red ? bg : C_BLACK);
    fb.drawCircle(zx, zy, 20, red ? C_ONRED : C_DIM); fb.drawCircle(zx, zy, 19, red ? C_ONRED : C_DIM);
    if (i < 2) centerText(zl[i], zx, zy, &fonts::DejaVu24, red ? C_ONRED : C_WHITE, red ? bg : C_BLACK);
    else { uint16_t c = red ? C_ONRED : C_WHITE;
      fb.drawFastHLine(zx - 8, zy - 8, 5, c); fb.drawFastVLine(zx - 8, zy - 8, 5, c); fb.drawFastHLine(zx + 4, zy - 8, 5, c); fb.drawFastVLine(zx + 8, zy - 8, 5, c);
      fb.drawFastHLine(zx - 8, zy + 8, 5, c); fb.drawFastVLine(zx - 8, zy + 4, 5, c); fb.drawFastHLine(zx + 4, zy + 8, 5, c); fb.drawFastVLine(zx + 8, zy + 4, 5, c); }
  }
  if (act) snprintf(b, sizeof(b), "Anchor %.5f, %.5f - radius %d m", s.aLat, s.aLon, rad);
  else snprintf(b, sizeof(b), "Preview - radius %d m - chain %d m", aRad, aChain);
  fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::bottom_left); fb.setTextColor(red ? C_ONRED : C_GREY);
  fb.drawString(b, MX + 12, MY + MH - 8);
  fbUnclip();

  // ── Panel rechts
  const int PX = 500;
  uint16_t brd = red ? C_ONRED : (al ? C_RED : C_BORDER);
  for (int i = 0; i < (al ? 4 : 2); i++) sqRect(PX + i, 56 + i, 288 - 2 * i, 46 - 2 * i, 12 - i, brd);
  fb.setFont(&fonts::DejaVu24); fb.setTextDatum(textdatum_t::middle_left);
  fb.setTextColor(red ? C_ONRED : (al ? C_RED : act ? C_GREEN : C_WHITE), bg);
  fb.drawString(!online ? "--" : al ? "ALARM" : act ? "ACTIVE" : "OFF", PX + 14, 79);
  if (act && s.ancDist >= 0) snprintf(b, sizeof(b), "%d / %d m", s.ancDist, s.ancRad); else strcpy(b, online ? (act ? "" : "anchor up") : "");
  fb.setFont(&fonts::DejaVu18); fb.setTextDatum(textdatum_t::middle_right); fb.setTextColor(red ? C_ONRED : C_GREY, bg);
  fb.drawString(b, PX + 274, 80);
  if (aMsg[0] && millis() < aMsgUntil) {
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::bottom_right); fb.setTextColor(red ? C_ONRED : C_AMBER, bg);
    fb.drawString(aMsg, PX + 288, 354);
  }
  // Werte-Kacheln
  char v1[16], v2[16], v3[16], v4[16];
  if (act && s.ancDist >= 0) snprintf(v1, sizeof(v1), "%d m", s.ancDist); else strcpy(v1, "--");
  if (online && !isnan(s.aDepth)) snprintf(v2, sizeof(v2), "%.1f m", s.aDepth); else strcpy(v2, "--");
  if (act && !isnan(s.aScope)) snprintf(v3, sizeof(v3), "%.1f:1", s.aScope); else strcpy(v3, "--");
  if (act && s.aBtoa != NA_I) snprintf(v4, sizeof(v4), "%s %d", card8(s.aBtoa), s.aBtoa); else strcpy(v4, "--");
  const char* lb[] = {"DIST", "DEPTH", "SCOPE", "BRG"};
  const char* vv[] = {v1, v2, v3, v4};
  for (int i = 0; i < 4; i++) {
    int x = PX + (i % 2) * 147, y = 110 + (i / 2) * 44;
    sqRect(x, y + 1, 141, 36, 7, red ? C_ONRED : C_BORDER);
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(red ? C_ONRED : C_DIM, bg);
    fb.drawString(lb[i], x + 8, y + 19);
    uint16_t vc = red ? C_ONRED : C_WHITE;
    if (i == 2 && act && !isnan(s.aScope) && !red) vc = s.aScope >= 5 ? C_GREEN : s.aScope >= 3 ? C_AMBER : C_RED;
    fb.setFont(&fonts::DejaVu18); fb.setTextDatum(textdatum_t::middle_right); fb.setTextColor(vc, bg);
    fb.drawString(vv[i], x + 133, y + 19);
  }
  // Einstellungen mit −/+
  const char* rl[] = {"RADIUS", "CHAIN", "BEARING"};
  for (int i = 0; i < 3; i++) {
    int y = 204 + i * 46;
    if (i == 0) snprintf(b, sizeof(b), "%d m", act ? s.ancRad : aRad);
    else if (i == 1) snprintf(b, sizeof(b), "%d m", aChain);
    else snprintf(b, sizeof(b), "%d %s", aBrg, card8(aBrg));
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(red ? C_ONRED : C_GREY, bg);
    fb.drawString(rl[i], PX, y + 17);
    fb.setFont(&fonts::DejaVu24); fb.setTextColor(red ? C_ONRED : C_WHITE, bg);
    if (fb.textWidth(b) > 112) fb.setFont(&fonts::DejaVu18);   // „331 NW“ darf die −/+-Knöpfe nicht berühren
    fb.drawString(b, PX + 70, y + 17);
    bool dis = !online || aReqBusy || (al && i > 0);
    uint16_t bc = dis ? C_BORDER : C_GREY;
    btn(PX + 190, y, 46, 34, "-", bc, dis ? C_DIM : C_WHITE, C_BLACK, red, bg);
    btn(PX + 242, y, 46, 34, "+", bc, dis ? C_DIM : C_WHITE, C_BLACK, red, bg);
  }
  // Aktionsknöpfe
  ABtn bt[3]; int n = online ? anchorButtons(s, bt) : 0;
  int bx = PX;
  for (int i = 0; i < n; i++) {
    int bw = abtnW(bt, n, i);
    bool conf = !strcmp(aConfirm, bt[i].act) && millis() < aConfirmUntil;
    uint16_t bcol = bt[i].kind == 1 ? C_GREEN : bt[i].kind == 2 ? C_RED : C_GREY;
    const char* lbl = aReqBusy ? "..." : conf ? "CONFIRM?" : bt[i].lbl;
    uint16_t fill = !strcmp(bt[i].act, "up") ? (s.night ? C_BLACK : gDay ? lgfx::color565(222, 222, 222) : lgfx::color565(52, 52, 52)) : C_BLACK;
    btn(bx, 362, bw, 84, lbl, conf ? C_AMBER : bcol, conf ? C_INK : bcol, conf ? C_AMBER : fill, red, bg);
    bx += bw + 8;
  }
}

// Touch auf dem Anker-Screen (7); gibt true zurück, wenn der Tipp verbraucht wurde
static bool anchorTouch(int tx, int ty) {
  DashState s;
  xSemaphoreTake(sMutex, portMAX_DELAY); s = S; xSemaphoreGive(sMutex);
  if (!s.valid) return false;
  anchorLocalSync(s);
  const int MX = 12, MY = 56, PX = 500;
  for (int i = 0; i < 3; i++) {                       // Zoom
    int zx = MX + 444, zy = MY + 32 + i * 48;   // Abstand zum Rand der Radar-Box
    if ((tx - zx) * (tx - zx) + (ty - zy) * (ty - zy) < 26 * 26) {
      aZoom = i == 0 ? min(8.0f, aZoom * 1.5f) : i == 1 ? max(0.15f, aZoom / 1.5f) : 1.0f;
      return true;
    }
  }
  if (aReqBusy) return tx >= PX;
  for (int i = 0; i < 3; i++) {                       // −/+ Zeilen
    int y = 204 + i * 46;
    if (ty < y - 3 || ty > y + 37 || tx < PX + 186) continue;
    if (s.aAlarming && i > 0) return true;
    int d = tx >= PX + 240 ? 1 : -1;
    if (i == 0) { aRad = constrain((s.ancAct ? s.ancRad : aRad) + d * 5, 10, 300); }
    else if (i == 1) aChain = constrain(aChain + d, 0, 120);
    else { aBrg = ((aBrg + d * 5) % 360 + 360) % 360; aBrgManual = true; }
    if (s.ancAct) { aSaveAt = millis() + 1200; strlcpy(aSaveKind, i == 0 ? "radius" : "move", sizeof(aSaveKind)); }
    return true;
  }
  if (ty >= 358 && ty <= 448 && tx >= PX) {          // Aktionsknöpfe
    ABtn bt[3]; int n = anchorButtons(s, bt);
    int i = 0, bx = PX;
    while (i < n && tx >= bx + abtnW(bt, n, i) + 8) { bx += abtnW(bt, n, i) + 8; i++; }
    if (i >= n) return true;
    if (bt[i].confirm && (strcmp(aConfirm, bt[i].act) || millis() > aConfirmUntil)) {
      strlcpy(aConfirm, bt[i].act, sizeof(aConfirm)); aConfirmUntil = millis() + 4000;
      return true;
    }
    aConfirm[0] = 0;
    if (!strcmp(bt[i].act, "set"))
      snprintf(aReqBody, sizeof(aReqBody), "{\"action\":\"set\",\"radius_m\":%d,\"chain_length_m\":%d,\"bearing_deg\":%d}", aRad, aChain, aBrg);
    else snprintf(aReqBody, sizeof(aReqBody), "{\"action\":\"%s\"}", bt[i].act);
    aReqPending = true;
    return true;
  }
  return tx >= PX && ty >= 56 && ty <= 448;          // Tipps ins Panel nicht als Quittieren werten
}

// ── AIS (Screen 6): Radar Heading oben (ohne Heading: Nord oben), eigenes Boot in der Mitte, 30-min-Kurslinien ──
static void drawFit(const char* str, int x, int y, int maxW) {   // kürzt Text auf maxW Pixel
  char b[40]; strlcpy(b, str, sizeof(b));
  for (int l = strlen(b); l > 0 && fb.textWidth(b) > maxW; ) b[--l] = 0;
  fb.drawString(b, x, y);
}
static void aisArrow(int x, int y, float deg, float sc, uint16_t c, uint16_t brd) {
  float h = deg * PI / 180;
  auto R = [&](float px, float py, int& ox, int& oy) { ox = x + (px * cosf(h) - py * sinf(h)) * sc; oy = y + (px * sinf(h) + py * cosf(h)) * sc; };
  int x0, y0, x1, y1, x2, y2, x3, y3;
  R(0, -9, x0, y0); R(6, 7, x1, y1); R(0, 4, x2, y2); R(-6, 7, x3, y3);
  fb.fillTriangle(x0, y0, x1, y1, x2, y2, c); fb.fillTriangle(x0, y0, x2, y2, x3, y3, c);
  fb.drawLine(x0, y0, x1, y1, brd); fb.drawLine(x1, y1, x2, y2, brd); fb.drawLine(x2, y2, x3, y3, brd); fb.drawLine(x3, y3, x0, y0, brd);
}
static bool aisShowAck(bool blink, const AisState& a) { return blink && a.alarmKey; }

static void aisPage(const DashState& s, const AisState& a, bool online, bool red, uint16_t bg) {
  char b[48];
  const int MX = 12, MY = 56, MW = 476, MH = 392, cx = MX + MW / 2, cy = MY + MH / 2;
  const float rng = aisRanges[aisRangeIdx], ppm = (MH / 2 - 14) / (rng * 1852);
  for (int i = 0; i < 2; i++) sqRect(MX + i, MY + i, MW - 2 * i, MH - 2 * i, 14 - i, red ? C_ONRED : C_BORDER);
  fbClip(MX + 2, MY + 2, MW - 4, MH - 4);
  uint16_t ringC = red ? C_ONRED : C_BORDER;
  for (int k = 1; k <= 2; k++) {
    int rr = (MH / 2 - 14) * k / 2;
    dashedCircle(cx, cy, rr, ringC, 3, 5);
    snprintf(b, sizeof(b), "%g NM", rng * k / 2);
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::bottom_left); fb.setTextColor(red ? C_ONRED : C_DIM);
    fb.drawString(b, cx + 4, cy - rr - 2);
  }
  if (online && !isnan(a.thr)) {   // Alarmkreis
    int tr = min(600.0f, a.thr * 1852 * ppm);
    dashedCircle(cx, cy, tr, red ? C_ONRED : C_RED, 6, 5);
  }
  aisPtN = 0;
  bool selFound = false;
  const int up = a.up != NA_I ? a.up : 0;
  const float ur = up * PI / 180, cu = cosf(ur), su = sinf(ur);
  if (online) for (int i = a.nt - 1; i >= 0; i--) {   // gefährlichste zuletzt = oben
    const AisT& t = a.t[i];
    int x = cx + (t.e * cu - t.n * su) * ppm, y = cy - (t.e * su + t.n * cu) * ppm;
    if (x < MX - 10 || x > MX + MW + 10 || y < MY - 10 || y > MY + MH + 10) continue;
    uint16_t c = red ? C_ONRED : t.stale ? C_DIM : t.st == 2 ? C_RED : t.st == 1 ? C_AMBER : C_GREEN;
    bool sel = aisSel[0] && !strcmp(aisSel, t.m);
    if (!isnan(t.sog) && t.sog > 0.5f && t.cog != NA_I) {
      float vl = t.sog * 0.5144f * 1800 * ppm, vr = (t.cog - up) * PI / 180;   // Weg der nächsten 30 min
      fb.drawLine(x, y, x + sinf(vr) * vl, y - cosf(vr) * vl, c);
      aisArrow(x, y, (t.hdg != NA_I ? t.hdg : t.cog) - up, 1, c, red ? bg : C_BLACK);
    } else { fb.fillCircle(x, y, 4, c); fb.drawCircle(x, y, 5, red ? bg : C_BLACK); }
    if (sel) { fb.drawCircle(x, y, 13, red ? C_ONRED : C_WHITE); fb.drawCircle(x, y, 12, red ? C_ONRED : C_WHITE); selFound = true; }
    if (t.st || sel) {
      fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::bottom_left); fb.setTextColor(red ? C_ONRED : C_GREY);
      drawFit(t.nm[0] ? t.nm : t.m, x + 10, y - 6, 110);
    }
    if (aisPtN < 30) { aisPts[aisPtN][0] = x; aisPts[aisPtN][1] = y; strlcpy(aisPtM[aisPtN], t.m, 10); aisPtN++; }
  }
  if (aisSel[0] && !selFound) {   // Auswahl nur halten, solange das Ziel in der Liste ist
    bool inList = false; for (int i = 0; i < a.nt; i++) if (!strcmp(a.t[i].m, aisSel)) inList = true;
    if (!inList) aisSel[0] = 0;
  }
  if (online && !isnan(a.ownSog) && a.ownSog > 0.5f) {   // eigene Kurslinie, 30 min, gestrichelt
    float ol = a.ownSog * 0.5144f * 1800 * ppm, orr = (a.ownCog - up) * PI / 180;
    int ex = cx + sinf(orr) * ol, ey = cy - cosf(orr) * ol;
    float len = hypotf(ex - cx, ey - cy);
    for (float d = 0; d < len; d += 10) {
      float d1 = min(len, d + 6);
      fb.drawLine(cx + (ex - cx) * d / len, cy + (ey - cy) * d / len, cx + (ex - cx) * d1 / len, cy + (ey - cy) * d1 / len, red ? C_ONRED : C_WHITE);
    }
  }
  aisArrow(cx, cy, a.up != NA_I ? 0 : a.ownCog, 1.2f, red ? C_ONRED : C_WHITE, red ? bg : C_BLACK);   // Heading-up: Boot immer nach oben
  // Nordpfeil (gedreht) + N am äußeren Ring
  {
    uint16_t nc = red ? C_ONRED : C_GREY;
    int ax = MX + 26, ay = MY + 28;
    auto R = [&](float px, float py, int& ox, int& oy) { ox = ax + px * cu + py * su; oy = ay - px * su + py * cu; };
    int x0, y0, x1, y1, x2, y2, x3, y3;
    R(0, -12, x0, y0); R(6, 6, x1, y1); R(0, 2, x2, y2); R(-6, 6, x3, y3);
    fb.fillTriangle(x0, y0, x1, y1, x2, y2, nc); fb.fillTriangle(x0, y0, x2, y2, x3, y3, nc);
    centerText("N", ax, ay + 24, &fonts::DejaVu12, nc, bg);
    int nr = MH / 2 - 14, nx = cx - su * nr, ny = cy - cu * nr;
    fb.fillCircle(nx, ny, 9, red ? bg : C_BLACK);
    centerText("N", nx, ny, &fonts::DejaVu12, red ? C_ONRED : C_WHITE, red ? bg : C_BLACK);
    if (a.up != NA_I) snprintf(b, sizeof(b), "%s UP %03d", a.upSrc, up); else strcpy(b, "NORTH UP");
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::bottom_right); fb.setTextColor(red ? C_ONRED : C_GREY);
    if (online) fb.drawString(b, MX + MW - 12, MY + MH - 8);
  }
  // Reichweite +/-
  for (int i = 0; i < 2; i++) {
    int zx = MX + 444, zy = MY + 32 + i * 48;   // Abstand zum Rand der Radar-Box
    fb.fillCircle(zx, zy, 20, red ? bg : C_BLACK);
    fb.drawCircle(zx, zy, 20, red ? C_ONRED : C_DIM); fb.drawCircle(zx, zy, 19, red ? C_ONRED : C_DIM);
    centerText(i ? "-" : "+", zx, zy, &fonts::DejaVu24, red ? C_ONRED : C_WHITE, red ? bg : C_BLACK);
  }
  if (!online) strcpy(b, "");
  else if (!a.own) strcpy(b, "No own position");
  else if (a.alarms) snprintf(b, sizeof(b), "%d targets - range %g NM - %d alarm", a.n, rng, a.alarms);
  else snprintf(b, sizeof(b), "%d targets - range %g NM", a.n, rng);
  fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::bottom_left); fb.setTextColor(red ? C_ONRED : C_GREY);
  fb.drawString(b, MX + 12, MY + MH - 8);
  fbUnclip();

  // ── Panel rechts: Modi
  const int PX = 500, PW = 288;
  static const char* mk[] = {"anchor", "cruising", "offshore"};
  for (int i = 0; i < 3; i++) {
    int bx = PX + i * 98;
    bool on = online && !strcmp(a.mode, mk[i]);
    if (i == 0) strcpy(b, "OFF"); else snprintf(b, sizeof(b), "%s %g", i == 1 ? "CRUISE" : "OFFSHORE", i == 1 ? a.cn : a.on);
    uint16_t oc = i == 2 ? C_BLUE : i == 0 ? C_WHITE : C_GREEN;
    uint16_t bc = on ? oc : C_BORDER, tc = on ? oc : C_GREY;
    if (red) bc = tc = C_ONRED;
    for (int k = 0; k < 2; k++) sqRect(bx + k, 56 + k, 92 - 2 * k, 40 - 2 * k, 9 - k, bc);
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_center); fb.setTextColor(tc, bg);
    if (fb.textWidth(b) > 82) fb.setFont(&fonts::DejaVu9);   // „OFFSHORE 3“ passt sonst nicht in den Knopf
    fb.drawString(b, bx + 46, 76);
  }
  // Info-Box
  bool ack = online && aisShowAck(s.blink, a);
  const int IY = 104, IH = ack ? 286 : 344;
  for (int k = 0; k < 2; k++) sqRect(PX + k, IY + k, PW - 2 * k, IH - 2 * k, 12 - k, red ? C_ONRED : C_BORDER);
  const AisT* sel = nullptr;
  if (aisSel[0]) for (int i = 0; i < a.nt; i++) if (!strcmp(a.t[i].m, aisSel)) sel = &a.t[i];
  uint16_t lc = red ? C_ONRED : C_GREY, vc = red ? C_ONRED : C_WHITE;
  if (sel && online) {
    fb.setFont(&fonts::DejaVu18); fb.setTextDatum(textdatum_t::top_left); fb.setTextColor(vc, bg);
    if (sel->nm[0]) drawFit(sel->nm, PX + 12, IY + 9, PW - 24); else { snprintf(b, sizeof(b), "MMSI %s", sel->m); drawFit(b, PX + 12, IY + 9, PW - 24); }
    char v[10][28];
    const char* k[10] = {"MMSI", "Call sign", "Type", "Length", "Status", "Destination", "SOG / COG", "Dist / Brg", "CPA", "Last report"};
    strlcpy(v[0], sel->m, 28); strlcpy(v[1], sel->cs[0] ? sel->cs : "--", 28); strlcpy(v[2], sel->ty[0] ? sel->ty : "--", 28);
    if (sel->len != NA_I) snprintf(v[3], 28, "%d m", sel->len); else strcpy(v[3], "--");
    strlcpy(v[4], sel->nav[0] ? sel->nav : "--", 28); strlcpy(v[5], sel->dest[0] ? sel->dest : "--", 28);
    if (!isnan(sel->sog)) snprintf(v[6], 28, "%.1f kn / %d", sel->sog, sel->cog != NA_I ? sel->cog : 0); else strcpy(v[6], "--");
    if (!isnan(sel->d)) snprintf(v[7], 28, "%.2f NM / %d", sel->d, sel->b != NA_I ? sel->b : 0); else strcpy(v[7], "--");
    if (!isnan(sel->cpa)) { if (!isnan(sel->tcpa)) snprintf(v[8], 28, "%.2f NM in %d min", sel->cpa, (int)lroundf(sel->tcpa)); else snprintf(v[8], 28, "%.2f NM", sel->cpa); } else strcpy(v[8], "--");
    snprintf(v[9], 28, "%d s ago", sel->age);
    int lh = ack ? 18 : 22, y0 = IY + 38 + lh / 2;
    for (int i = 0; i < 10; i++) {
      int y = y0 + i * lh;
      fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(lc, bg);
      fb.drawString(k[i], PX + 12, y);
      fb.setTextDatum(textdatum_t::middle_right);
      fb.setTextColor(i == 8 && sel->st == 2 && !red ? C_RED : vc, bg);
      fb.setFont(&fonts::DejaVu12);
      int w = fb.textWidth(v[i]);
      if (w > 170) { char c[28]; strlcpy(c, v[i], 28); for (int l = strlen(c); l > 0 && fb.textWidth(c) > 170; ) c[--l] = 0; fb.drawString(c, PX + PW - 12, y); }
      else fb.drawString(v[i], PX + PW - 12, y);
    }
  } else {
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::top_left); fb.setTextColor(red ? C_ONRED : C_DIM, bg);
    fb.drawString(online ? "CLOSEST - TAP FOR DETAILS" : "", PX + 12, IY + 10);
    int rows = ack ? 9 : 11;
    for (int i = 0; online && i < a.nt && i < rows; i++) {
      const AisT& t = a.t[i];
      int y = IY + 40 + i * 26;
      uint16_t c = red ? C_ONRED : t.st == 2 ? C_RED : t.st == 1 ? C_AMBER : C_WHITE;
      fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(c, bg);
      if (!isnan(t.tcpa)) snprintf(b, sizeof(b), "%.2f NM - CPA %.2f", t.d, t.cpa); else snprintf(b, sizeof(b), "%.2f NM", t.d);
      int wv = fb.textWidth(b);   // Name bekommt nur den Platz, den der Wert übrig lässt
      drawFit(t.nm[0] ? t.nm : t.m, PX + 12, y, PW - 24 - wv - 8);
      fb.setTextDatum(textdatum_t::middle_right);
      fb.drawString(b, PX + PW - 12, y);
    }
  }
  if (ack) btn(PX, 398, PW, 50, "ACKNOWLEDGE ALARM", red ? C_ONRED : C_RED, C_WHITE, red ? bg : C_RED_BG, red, bg);
}

// Touch auf dem AIS-Screen; true = Tipp verbraucht
static bool aisTouch(int tx, int ty) {
  AisState* a = &aisR;   // aisR wird nur vom Loop-Task (= hier) geschrieben
  xSemaphoreTake(sMutex, portMAX_DELAY); bool blink = S.blink; xSemaphoreGive(sMutex);
  const int MX = 12, MY = 56, PX = 500;
  for (int i = 0; i < 2; i++) {   // Reichweite
    int zx = MX + 444, zy = MY + 32 + i * 48;   // Abstand zum Rand der Radar-Box
    if ((tx - zx) * (tx - zx) + (ty - zy) * (ty - zy) < 26 * 26) {
      aisRangeIdx = constrain(aisRangeIdx + (i ? 1 : -1), 0, 7);
      return true;
    }
  }
  if (tx < MX + 476) {            // Ziel antippen: alle Ziele im Umkreis von 34 px, nach Abstand sortiert;
    // ist eines davon schon gewählt, nimmt jeder weitere Tipp das nächste (dichte Pulks durchschalten), sonst Auswahl aufheben
    int idx[30], dd[30], n = 0;
    for (int i = 0; i < aisPtN && n < 30; i++) {
      int d = (aisPts[i][0] - tx) * (aisPts[i][0] - tx) + (aisPts[i][1] - ty) * (aisPts[i][1] - ty);
      if (d >= 34 * 34) continue;
      int k = n++;
      while (k > 0 && dd[k - 1] > d) { dd[k] = dd[k - 1]; idx[k] = idx[k - 1]; k--; }
      dd[k] = d; idx[k] = i;
    }
    int pick = 0;
    for (int k = 0; k < n; k++) if (!strcmp(aisPtM[idx[k]], aisSel)) { pick = (k + 1) % n; break; }
    if (n) strlcpy(aisSel, aisPtM[idx[pick]], sizeof(aisSel)); else aisSel[0] = 0;
    return true;
  }
  if (tx < PX) return false;
  if (ty >= 56 && ty < 98) {      // Modus
    static const char* mk[] = {"anchor", "cruising", "offshore"};
    int i = constrain((tx - PX) / 98, 0, 2);
    if (!aisModePending) { strlcpy(aisModeReq, mk[i], sizeof(aisModeReq)); aisModePending = true; strlcpy(aisR.mode, mk[i], sizeof(aisR.mode)); }
    return true;
  }
  if (aisShowAck(blink, *a) && ty >= 394) { ackRequested = true; localAckMs = millis(); return true; }
  if (ty >= 104 && ty < 448) {    // Info-Box: Zeile → Details, in Details → zurück zur Liste
    if (aisSel[0]) aisSel[0] = 0;
    else {
      int i = (ty - 104 - 27) / 26, rows = aisShowAck(blink, *a) ? 9 : 11;
      if (i >= 0 && i < rows && i < a->nt) strlcpy(aisSel, a->t[i].m, sizeof(aisSel));
    }
    return true;
  }
  return false;
}

// Streifen-Rendering: gezeichnet wird NICHT direkt im PSRAM (das Panel liest dort gleichzeitig sein Bild →
// es lief leer und das Bild sprang nach rechts), sondern streifenweise in einen kleinen Puffer im internen RAM.
// Jeder fertige Streifen wird dann ans Panel kopiert — das Kopieren allein stört nicht (getestet).
// Trick: fb ist ein „virtueller“ 800×480-Sprite, dessen Puffer so verschoben ist, dass nur die Zeilen des
// aktuellen Streifens im echten Speicher liegen; der Clip-Bereich verhindert jeden Zugriff daneben.
// BAND_H/bandY sind logische Zeilen (800x480); 7B: 24 logische = 30 native Zeilen × 1024 (60 KB), sonst 40 × 800 (64 KB)
static int BAND_H = 40;
static uint16_t* bandBuf = nullptr;
static int bandY = 0;                 // erste Zeile des aktuellen Streifens
static int bandNY = 0, bandNH = 0;    // derselbe Streifen in nativen Zeilen
static uint32_t lastRenderUs = 0;
static int gDy = 0;   // aktuelle Verschiebung (fbShift): gezeichnet bei y erscheint auf dem Panel bei y + gDy
// Clip in nativen Zeilen: nie über den Streifenpuffer hinaus (Rundung beim Umrechnen darf keine Zeile danebenlegen)
static void fbUnclip() { fb.s.setClipRect(0, bandNY - fb.Y(gDy), LCD_W, bandNH); }
static void fbClip(int x, int y, int w, int h) {   // eigener Clip-Bereich, geschnitten mit dem Streifen
  int b0 = bandNY - fb.Y(gDy), y0 = max(fb.Y(y), b0), y1 = min(fb.Y(y + h), b0 + bandNH);
  if (y1 < y0) y1 = y0;
  fb.s.setClipRect(fb.X(x), y0, fb.W(x, w), y1 - y0);
}
// Abschnitt mit festen y-Koordinaten als Ganzes verschieben: der virtuelle Puffer wird um dy Zeilen versetzt
static void fbShift(int dy) { gDy = dy; fb.s.setBuffer(bandBuf - (bandNY - fb.Y(dy)) * LCD_W, LCD_W, LCD_H); fbUnclip(); }

// ── Seite 9: Radar (B&G HALO, Reichweite wie am Plotter) mit AIS-Zielen, Bug oben ──
static void nmText(char* b, size_t n, uint32_t m) {
  float nm = m / 1852.0f;
  if (nm >= 10) snprintf(b, n, "%d NM", (int)lroundf(nm));
  else if (nm >= 1) snprintf(b, n, "%.1f NM", nm);
  else snprintf(b, n, "%.2f NM", nm);
}
// Wachkalender: heute + 2 Tage in Ortszeit, Blöcke in Team-/Personenfarbe, rote Linie = jetzt (nur Anzeige)
static void watchPage(const DashState& s, bool online, bool red, uint16_t bg) {
  const int GX = 50, GY = 82, GH = 368, CW = 244, GAP = 6;
  const float sc = GH / 1440.0f;
  if (!online || !s.wN) { centerText(online ? "NO WATCH PLAN RUNNING" : "NO DATA", 400, 250, &fonts::DejaVu18, C_GREY, bg); return; }
  const bool dim = s.night || red;
  fb.setFont(&fonts::DejaVu12);
  for (int h = 0; h <= 24; h += 3) {   // Stundenraster
    int y = GY + (int)(h * 60 * sc);
    fb.drawFastHLine(GX, y, 3 * CW + 2 * GAP, C_BORDER);
    if (h < 24) { char b[4]; snprintf(b, sizeof(b), "%02d", h); fb.setTextDatum(textdatum_t::middle_right); fb.setTextColor(C_GREY, bg); fb.drawString(b, GX - 8, y + 1); }
  }
  for (int d = 0; d < 3; d++) centerText(s.wDays[d], GX + d * (CW + GAP) + CW / 2, 66, &fonts::DejaVu12, d ? C_GREY : C_WHITE, bg);
  for (int i = 0; i < s.wN; i++) {
    const auto& w = s.wEv[i];
    const int lw = CW / s.wLanes, x = GX + w.d * (CW + GAP) + w.lane * lw + 1, y = GY + (int)(w.a * sc) + 1, h = (int)((w.b - w.a) * sc) - 2;
    if (h < 2) continue;
    const uint16_t fc = dim ? C_BORDER : w.col, tc = dim ? C_WHITE : C_INK;
    fb.fillRect(x, y, lw - 2, h, fc);
    if (h >= 15) {
      fbClip(x + 4, y, lw - 10, h);
      fb.setTextDatum(textdatum_t::top_left); fb.setTextColor(tc, fc);
      // Zeile 1: Name + Zeit; darunter Pause davor/danach (aus wie viel Ruhe kommt die Wache, wie viel folgt)
      char t[48], rb[10], ra[10];
      auto hm = [](char* o, size_t n, int m) { if (m < 0) snprintf(o, n, "?"); else if (m % 60) snprintf(o, n, "%dh%02d", m / 60, m % 60); else snprintf(o, n, "%dh", m / 60); };
      hm(rb, sizeof(rb), w.rb); hm(ra, sizeof(ra), w.ra);
      snprintf(t, sizeof(t), "%s  %02d:%02d-%02d:%02d", w.l, w.a / 60, w.a % 60, (w.b / 60) % 24, w.b % 60);
      fb.drawString(t, x + 4, y + 2);
      if (h >= 44) { snprintf(t, sizeof(t), "from %s rest", rb); fb.drawString(t, x + 4, y + 16); snprintf(t, sizeof(t), "then %s rest", ra); fb.drawString(t, x + 4, y + 30); }
      else if (h >= 30) { snprintf(t, sizeof(t), "from %s, then %s rest", rb, ra); fb.drawString(t, x + 4, y + 16); }
      fbUnclip();
    }
  }
  if (s.wNowMin >= 0 && s.wNowMin < 1440) fb.fillRect(GX - 4, GY + (int)(s.wNowMin * sc) - 1, CW + 4, 3, C_ACC);   // jetzt (Spalte heute)
}

static void radarPage(const DashState& s, const AisState& a, bool online, uint16_t bg) {
  // Radar über die volle Breite: Kreis so groß wie die Höhe zwischen Kopfleiste und Seitenpunkten, Infos in den Ecken
  const int MY = 48, MH = 408, cx = 400, cy = 252, RR = 200, QW = RR + 1;
  char b[32];
  if (!radQ) {   // einmalig: Viertelkreis-Tabelle (201 × 201) im PSRAM
    radQ = (uint16_t*)heap_caps_malloc(QW * QW * 2, MALLOC_CAP_SPIRAM);
    if (radQ)
      for (int uy = 0; uy < QW; uy++)
        for (int ux = 0; ux < QW; ux++) {
          float d = sqrtf((float)ux * ux + (float)uy * uy);
          int t = (int)(atan2f(ux, uy) / (2 * PI) * RAD_NA);
          radQ[uy * QW + ux] = d >= RR ? 0x00FF : (uint16_t)(min(t, 255) << 8 | min((int)(d / RR * RAD_NR), RAD_NR - 1));
        }
  }
  uint8_t* buf; uint32_t rr, rx; bool live, selB;
  xSemaphoreTake(sMutex, portMAX_DELAY); buf = radBuf[0]; rr = radRange; rx = radRxMs; live = radLive; selB = radSelB; xSemaphoreGive(sMutex);
  // nur zeichnen, wenn der gewählte Bereich gerade sendet (Standby/gestoppt → leer, keine Geisterechos)
  const bool ok = online && buf && rx && millis() - rx < 5000 && live && rr > 0;
  // Echos direkt in den Streifenpuffer; Farben schwach olivgelb → amber → orange/rot, nachts nur Rot
  if (ok && radQ) {
    static const uint8_t DAY[16][3] = {{0, 0, 0}, {52, 50, 18}, {96, 90, 28}, {150, 120, 30}, {190, 140, 28}, {232, 163, 23}, {245, 180, 30}, {255, 190, 40},
                                       {255, 175, 30}, {255, 160, 20}, {255, 140, 0}, {255, 120, 0}, {255, 100, 0}, {250, 80, 10}, {240, 60, 20}, {230, 40, 30}};
    uint16_t pal[16];
    for (int v = 0; v < 16; v++) pal[v] = s.night ? lgfx::color565(40 + v * 13, 0, 0) : lgfx::color565(DAY[v][0], DAY[v][1], DAY[v][2]);
    // native Zeilen/Spalten des Streifens, je Pixel die logische Rasterzelle (7B: nächster Nachbar)
    int ny0 = max(fb.Y(cy - RR), bandNY), ny1 = min(fb.Y(cy + RR + 1), bandNY + bandNH);
    int nx0 = fb.X(cx - RR), nx1 = fb.X(cx + RR + 1);
    for (int ny = ny0; ny < ny1; ny++) {
      int dy = fb.IY(ny) - cy, uy = abs(dy);
      if (uy >= QW) continue;
      const uint16_t* Q = radQ + uy * QW;
      uint16_t* row = bandBuf + (ny - bandNY) * LCD_W;
      for (int nx = nx0; nx < nx1; nx++) {
        int x = nx;
        int dx = fb.IX(nx) - cx, ux = abs(dx);
        uint16_t e = Q[ux];
        uint8_t rb = e & 0xFF;
        if (rb == 0xFF) continue;
        int t = e >> 8;
        int ai = dx >= 0 ? (dy <= 0 ? t : 256 - t) : (dy > 0 ? 256 + t : (512 - t) & 511);
        if (ai > RAD_NA - 1) ai = RAD_NA - 1;
        uint32_t c = (uint32_t)ai * RAD_NR + rb;
        uint8_t bb = buf[c >> 1], v = (c & 1) ? (bb & 15) : (bb >> 4);
        if (v) row[x] = pal[v];
      }
    }
  }
  // Ringe (Viertel der Reichweite) mit Beschriftung, Heading-Linie
  const uint16_t ringC = s.night ? lgfx::color565(64, 0, 0) : gDay ? lgfx::color565(190, 190, 190) : lgfx::color565(58, 58, 58);
  for (int k = 1; k <= 4; k++) {
    int r = RR * k / 4;
    if (k < 4) dashedCircle(cx, cy, r, ringC, 3, 5); else fb.drawCircle(cx, cy, r, ringC);
    if (ok) {
      nmText(b, sizeof(b), rr * k / 4);
      fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::top_left); fb.setTextColor(C_DIM);
      fb.drawString(b, cx + 4, cy - r + 3);
    }
  }
  fb.drawLine(cx, cy, cx, cy - RR, s.night ? C_DIM : C_GREY);
  // AIS gleich ausgerichtet wie das Radarbild (Bug oben) → nur mit echtem Heading deckungsgleich
  const bool hdgOk = a.up != NA_I && !strcmp(a.upSrc, "HDG");
  const int up = hdgOk ? a.up : 0;
  const float ur = up * PI / 180, cu = cosf(ur), su = sinf(ur);
  int nIn = 0;
  if (online && rr > 0) {
    const float sc = (float)RR / rr;
    // Reihenfolge: gefährliche zuerst, dann nach Entfernung → deren Namen haben Vorrang, wenn sich Namen überlappen
    int ord[30], n = 0;
    for (int i = 0; i < a.nt && i < 30; i++) ord[n++] = i;
    auto key = [&](int i) { return (2 - a.t[i].st) * 100000.0f + (isnan(a.t[i].d) ? 9999 : a.t[i].d); };
    for (int i = 1; i < n; i++) for (int j = i; j > 0 && key(ord[j]) < key(ord[j - 1]); j--) { int q = ord[j]; ord[j] = ord[j - 1]; ord[j - 1] = q; }
    int16_t box[30][4]; int nb = 0;
    fbClip(0, MY, 800, MH);
    for (int k = n - 1; k >= 0; k--) {   // Symbole: unwichtigste zuerst, gefährlichste obenauf
      const AisT& t = a.t[ord[k]];
      float fx = cx + (t.e * cu - t.n * su) * sc, fy = cy - (t.e * su + t.n * cu) * sc;
      if (hypotf(fx - cx, fy - cy) > RR) continue;
      nIn++;
      int x = fx, y = fy;
      uint16_t c = t.stale ? C_DIM : t.st == 2 ? C_RED : t.st == 1 ? C_AMBER : C_WHITE;
      if (!isnan(t.sog) && t.sog > 0.5f && t.cog != NA_I) {
        float vl = t.sog * 0.5144f * 1800 * sc, vr = (t.cog - up) * PI / 180;   // Weg der nächsten 30 min
        fb.drawLine(x, y, x + sinf(vr) * vl, y - cosf(vr) * vl, c);
        aisArrow(x, y, (t.hdg != NA_I ? t.hdg : t.cog) - up, 1, c, C_BLACK);
      } else { fb.fillCircle(x, y, 4, c); fb.drawCircle(x, y, 5, C_BLACK); }
    }
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::top_left);
    for (int k = 0; k < n; k++) {        // Namen: wichtigste zuerst, überlappende weglassen
      const AisT& t = a.t[ord[k]];
      float fx = cx + (t.e * cu - t.n * su) * sc, fy = cy - (t.e * su + t.n * cu) * sc;
      if (hypotf(fx - cx, fy - cy) > RR) continue;
      char nm[18]; strlcpy(nm, t.nm[0] ? t.nm : t.m, 17);
      int w = fb.textWidth(nm), bx = (int)fx + 9, by = (int)fy - 18;
      bool hit = false;
      for (int q = 0; q < nb && !hit; q++) hit = bx < box[q][0] + box[q][2] && bx + w > box[q][0] && by < box[q][1] + box[q][3] && by + 13 > box[q][1];
      if (hit) continue;
      box[nb][0] = bx; box[nb][1] = by; box[nb][2] = w; box[nb][3] = 13; nb++;
      fb.setTextColor(t.st == 2 ? C_RED : t.st == 1 ? C_AMBER : C_GREY);
      fb.drawString(nm, bx, by);
    }
    fbUnclip();
  }
  aisArrow(cx, cy, 0, 1.2f, C_WHITE, C_BLACK);   // eigenes Boot, Bug oben
  if (!ok) centerText(!rx ? "WAITING FOR RADAR" : selB ? "HALO B - STANDBY" : "HALO A - STANDBY", cx, cy + 40, &fonts::DejaVu24, C_GREY, bg);
  // Infos in den vier Ecken
  auto corner = [&](int x, int y, bool right, const char* l, const char* v, uint16_t vc) {
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(right ? textdatum_t::top_right : textdatum_t::top_left); fb.setTextColor(C_GREY, bg);
    fb.drawString(l, x, y);
    fb.setFont(&fonts::DejaVu24); fb.setTextColor(vc, bg);
    fb.drawString(v, x, y + 16);
  };
  char v1[16], v2[16], v3[16], v4[16];
  if (ok) { nmText(v1, sizeof(v1), rr); nmText(v2, sizeof(v2), rr / 4); } else { strcpy(v1, "--"); strcpy(v2, "--"); }
  if (hdgOk) snprintf(v3, sizeof(v3), "%03d", up); else strcpy(v3, "--");
  if (online) snprintf(v4, sizeof(v4), "%d", nIn); else strcpy(v4, "--");
  corner(14, MY + 12, false, "RANGE", v1, C_WHITE);
  corner(14, MY + 70, false, "RINGS", v2, C_WHITE);
  corner(786, MY + 12, true, selB ? "HALO B - TAP TO SWITCH" : "HALO A - TAP TO SWITCH", ok ? "TRANSMIT" : "STANDBY", ok ? C_WHITE : C_AMBER);
  corner(786, MY + 70, true, "HEADING", v3, C_WHITE);
  corner(14, MY + MH - 56, false, "AIS IN RANGE", v4, C_WHITE);
  fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::bottom_right); fb.setTextColor(C_DIM);
  fb.drawString(hdgOk ? "HEAD UP" : "HEAD UP - AIS WITHOUT HEADING", 786, MY + MH - 8);
}

// „Off“-Screen, wenn die anderen Screens nachts zu hell sind: nur Uhrzeit lokal + UTC, sehr dunkel
static void offPage(const DashState& s, bool online) {
  fb.fillScreen(C_INK);
  // Variante A: Boot links in voller Höhe, große Uhr rechts, darunter Datum und UTC — gedimmt (nachts rot)
  uint16_t c0 = s.night ? lgfx::color565(74, 0, 0) : lgfx::color565(90, 90, 90);
  uint16_t c1 = s.night ? lgfx::color565(90, 0, 0) : lgfx::color565(90, 90, 90);
  uint16_t c2 = s.night ? lgfx::color565(48, 0, 0) : lgfx::color565(54, 54, 54);
  drawAlpha4(LOGO_SUKI, LOGO_SUKI_W, LOGO_SUKI_H, 60, 20, c0, C_INK);
  centerText(online ? s.time : "--:--", 580, 228, &fB72, c1, C_INK);
  if (online && s.date[0]) centerText(s.date, 580, 300, &fonts::DejaVu24, c2, C_INK);
  if (online && s.utc[0]) { char b[16]; snprintf(b, sizeof(b), "UTC %s", s.utc); centerText(b, 580, 334, &fonts::DejaVu18, c2, C_INK); }
}

// Firmware-Update läuft: nur dieser Bildschirm (wenig Zeichenarbeit, solange in den Flash geschrieben wird)
static void otaPage() {
  fb.fillRect(0, 0, 800, 480, C_BLACK);
  centerText("UPDATING FIRMWARE", 400, 170, &fonts::DejaVu40, C_WHITE, C_BLACK);
  char b[64];
  snprintf(b, sizeof(b), "%s  ->  %s", FW_VERSION, ota::offerVer);
  centerText(b, 400, 222, &fonts::DejaVu24, C_GREY, C_BLACK);
  int p = constrain((int)ota::pct, 0, 100);
  sqRect(150, 260, 500, 28, 6, C_BORDER);
  sqFill(153, 263, 494 * p / 100, 22, 4, C_BLUE);
  snprintf(b, sizeof(b), "%d %%", p);
  centerText(b, 400, 318, &fonts::DejaVu24, C_WHITE, C_BLACK);
  centerText("Do not switch off - the display restarts by itself", 400, 380, &fonts::DejaVu18, C_DIM, C_BLACK);
}

// Alarm-Overlay: Alarm bleibt bis zur Quittierung, Warnungen 10 s nach jeder Änderung (Tipp auf den Status zeigt sie wieder)
static uint8_t ovlKind = 0;   // 0 aus, 1 Alarm, 2 Warnung, 3 quittiert
static char ovlTitle[16] = "", ovlMain[96] = "", ovlSub[200] = "";
static uint32_t ovlHash = 0, ovlSince = 0;
static bool ovlRecall = false;
static void renderScene(const DashState& s, bool online, bool redPhase) {
  if (ota::pct >= 0) { otaPage(); return; }
  if (offMode) { offPage(s, online); return; }
  applyPalette(s.mode);
  // Alarm-Blinken: nur die Kopfzeile wird rot und ein roter Rahmen erscheint — nicht mehr der ganze Bildschirm.
  // Ein vollflächiges Rot/Schwarz änderte 2×/s alle 768 KB und ließ das Panel zucken.
  const bool blinkOn = s.blink && redPhase && online;
  const bool red = false;
  const uint16_t bg = C_BLACK;
  char buf[64];
  fb.fillScreen(bg);   // nur der aktuelle Streifen (Clip)

  // ── Kopfleiste im B&G-Stil (y 0 … 48): Knöpfe, NEEL-Logo, Seitenname, Uhrzeit, Status ──
  const bool ackd = online && !strcmp(s.status, "alarm") && s.acked && !s.blink;
  const char* status = !online || ackd ? "warn" : s.status;
  const char* label = !online ? (sw::connected() ? "OFFLINE" : sw::apActive() ? "WIFI SETUP" : "NO WIFI")
                      : ackd ? "ACKNOWLEDGED"
                      : !strcmp(status, "ok") ? "ALL OK"
                      : !strcmp(status, "alarm") ? "ALARM" : "WARNING";
  if (bandY < 48) {
    const uint16_t hb = C_HDR;
    fb.fillRect(0, 0, 800, 48, hb);
    fb.drawFastHLine(0, 47, 800, C_BORDER);
    // Knöpfe 40 × 40: Off (x 8), Settings (54), Notruf (100), Modus (146), Helligkeit (192)
    // — Touch-Zonen x < 50 / 96 / 142 / 190 / 238, y < 52
    for (int i = 0; i < 5; i++) fb.drawRect(8 + i * 46, 4, 40, 40, (i == 1 && showSettings) || (i == 2 && page == 8) || (i == 4 && briOpen()) ? C_GREY : C_BORDER);
    {   // Mond: Tag = nur Umriss, Dämmerung = Sichel grau, Nacht = Sichel hell
      if (s.mode == 0) { fb.drawCircle(166, 24, 10, C_GREY); fb.drawCircle(166, 24, 9, C_GREY); }
      else { uint16_t c = s.night ? C_WHITE : C_GREY; fb.fillCircle(166, 24, 10, c); fb.fillCircle(171, 19, 9, hb); }
    }
    {   // Sonne (Helligkeit)
      const int ux = 212, uy = 24;
      uint16_t c = briOpen() ? C_WHITE : C_GREY;
      fb.fillCircle(ux, uy, 5, c);
      for (int i = 0; i < 8; i++) { float a = i * PI / 4; fbWideLine(ux + cosf(a) * 8, uy + sinf(a) * 8, ux + cosf(a) * 12, uy + sinf(a) * 12, 1, c); }
    }
    {   // Zahnrad
      uint16_t c = showSettings ? C_WHITE : C_GREY;
      const int gx = 74, gy = 24;
      for (int i = 0; i < 8; i++) {
        float a = i * PI / 4;
        fbWideLine(gx + cosf(a) * 6, gy + sinf(a) * 6, gx + cosf(a) * 11, gy + sinf(a) * 11, 2, c);
      }
      fb.fillCircle(gx, gy, 8, c); fb.fillCircle(gx, gy, 3, hb);
    }
    {   // Rettungsring
      const int sx = 120, sy = 24;
      thickArc(sx, sy, 9, 0, 360, 6, C_WHITE);
      for (int q = 0; q < 4; q++) thickArc(sx, sy, 9, q * 90 + 22.5f, q * 90 + 67.5f, 6, C_RED);
    }
    { const int ox = 27, oy = 24; thickArc(ox, oy, 9, 310, 590, 3, C_GREY); fbWideLine(ox, oy - 12, ox, oy - 2, 1.4f, C_GREY); }   // Power
    if (briOpen()) {   // Helligkeitsleiste statt Logo/Titel: [-] Balken mit % [+]  (Touch x 244–640)
      const int bx0 = 296, bw = 288;
      const uint8_t v = briLocal[s.mode];
      fb.drawRect(246, 6, 40, 36, C_GREY); fb.fillRect(256, 23, 20, 3, C_WHITE);
      fb.drawRect(594, 6, 40, 36, C_GREY); fb.fillRect(604, 23, 20, 3, C_WHITE); fb.fillRect(613, 14, 3, 20, C_WHITE);
      fb.drawRect(bx0, 14, bw, 20, C_BORDER);
      fb.fillRect(bx0 + 2, 16, (bw - 4) * v / 100, 16, C_GREY);
      char b[8]; snprintf(b, sizeof(b), "%d%%", v);
      fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_center); fb.setTextColor(C_WHITE);
      fb.drawString(b, bx0 + bw / 2, 25);
    } else {
    drawAlpha4(LOGO_NEEL, LOGO_NEEL_W, LOGO_NEEL_H, 246, 14, C_WHITE, hb);
    fb.fillRect(346, 14, 2, 20, C_ACC);
    static const char* PN[] = {"SUKI", "ENERGY", "WEATHER", "ENGINE", "SAILSTEER", "AIS", "ANCHOR", "EMERGENCY", "RADAR", "WATCH"};
    fb.setFont(&fonts::DejaVu12); fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(C_GREY, hb);
    const char* pname = showSettings ? "SETTINGS" : PN[constrain((int)page, 1, 10) - 1];
    fb.drawString(pname, 358, 25);
    const int titleEnd = 358 + fb.textWidth(pname);
    {   // Uhrzeit lokal groß + UTC klein, gemeinsam um x 505 zentriert
      const char* lt = online ? s.time : "--:--";
      char ut[48] = "", nx[40] = "";
      // Wachplan statt UTC: wer hat Wache bis wann, darunter der Nächste (gelb 10 min vor dem Wechsel)
      bool wpl = online && s.wAt[0];
      if (wpl) { snprintf(ut, sizeof(ut), "%s til %s", s.wNow[0] ? s.wNow : "-", s.wAt); snprintf(nx, sizeof(nx), "Next: %s", s.wNx[0] ? s.wNx : "-"); }
      else if (online && s.utc[0]) snprintf(ut, sizeof(ut), "UTC %s", s.utc);
      fb.setFont(&fonts::DejaVu24); int wl = fb.textWidth(lt);
      const lgfx::IFont* uf = wpl ? (const lgfx::IFont*)&fonts::DejaVu12 : &fonts::DejaVu18;   // UTC einzeilig → größer
      fb.setFont(uf); int wu = ut[0] ? max(fb.textWidth(ut), nx[0] ? fb.textWidth(nx) : 0) + 8 : 0;
      int tx = max(505 - (wl + wu) / 2, titleEnd + 16);   // mittig, aber nie auf dem Screennamen
      fb.setTextDatum(textdatum_t::baseline_left);
      fb.setFont(&fonts::DejaVu24); fb.setTextColor(C_WHITE, hb); fb.drawString(lt, tx, 34);
      fb.setFont(uf);
      if (wpl) {
        fb.setTextColor(C_WHITE, hb); fb.drawString(ut, tx + wl + 8, 23);
        fb.setTextColor(s.wSoon ? C_AMBER : C_DIM, hb); fb.drawString(nx, tx + wl + 8, 38);
      } else if (wu) { fb.setTextColor(C_DIM, hb); fb.drawString(ut, tx + wl + 8, 34); }
    }
    }   // Ende Logo/Titel/Uhr (bei offener Helligkeitsleiste ausgeblendet)
    // Status: farbiges Quadrat + Text rechtsbündig (Tipp darauf zeigt eine ausgeblendete Warnung wieder)
    fb.setFont(&fonts::DejaVu18);
    int tw = fb.textWidth(label);
    fb.setTextDatum(textdatum_t::middle_right); fb.setTextColor(C_WHITE, hb);
    fb.drawString(label, 788, 25);
    fb.fillRect(788 - tw - 28, 15, 18, 18, !strcmp(status, "ok") ? C_GREEN : !strcmp(status, "alarm") ? C_ACC : C_AMBER);
  }

  // Inhalt der Screens liegt zwischen y ≈ 60 und 400 (Settings-Seite immer zeichnen)
  if (showSettings || (bandY + BAND_H > 48 && bandY < 456)) {

  if (gDay && !showSettings && page != 2 && boxPage == page && nBoxPrev) {
    fb.fillRect(0, 48, 800, 408, lgfx::color565(230, 229, 225));
    for (int i = 0; i < nBoxPrev; i++) { const BoxR& b = boxPrev[i]; sqFill(b.x, b.y, b.w, b.h, 1, bg); }
  }
  if (showSettings) {
    settingsPage(red, bg);
  } else if (page == 1) {
  // Linke Spalte: Batterie + alle Tanks
  supplyTile(s, online, red, bg);

  // Mitte: Wind über die volle Höhe, Verlauf im Hintergrund
  {
    const int x = 271, y = 56, w = 258, h = 392, cx = x + w / 2;
    bool al = online && !strcmp(s.windSt, "alarm");
    const uint16_t tb = al ? C_ALBG : bg;
    if (al) fb.fillRect(x, y, w, h, tb);
    if (online) { ChartScale sc = histChart(s.windHist, s.windN, x + 1, w - 2, y + 120, y + h - 2, 1, al, false, tb); thrLine(sc, s.windThr, x + 1, w - 2); }
    // Solarleistung: Sonne scheint aus der oberen rechten Ecke, Strahlen wachsen mit der Leistung; ohne Ertrag ausgeblendet
    bool sun = online && s.eOk && s.pvW != NA_I && s.pvW > 5;
    if (sun) {
      const int sx = x + w - 1, sy = y;
      float k = constrain(s.pvW / 1500.0f, 0.0f, 1.0f);
      fbClip(x, y, w - 1, h);
      fb.fillCircle(sx, sy, 30 + 8 * k, gDay ? lgfx::color565(255, 236, 180) : lgfx::color565(s.night ? 40 : 56, s.night ? 0 : 42, 0));   // Lichtschein
      for (float a = 100; a <= 170.1f; a += 17.5f) {
        float t = a * PI / 180, r1 = 40 + 22 * k;
        fbWideLine(sx + cosf(t) * 30, sy + sinf(t) * 30, sx + cosf(t) * r1, sy + sinf(t) * r1, 1.5f, C_WSUN);
      }
      fb.fillCircle(sx, sy, 22, C_WSUN);
      fbUnclip();
      char pb[12]; snprintf(pb, sizeof(pb), "%d", s.pvW);
      fb.setFont(&fonts::DejaVu12); int wu = fb.textWidth("W");
      fb.setTextDatum(textdatum_t::baseline_right); fb.setTextColor(C_WSUN);
      fb.drawString("W", x + w - 14, y + 82);
      fb.setFont(&fonts::DejaVu18); fb.drawString(pb, x + w - 16 - wu, y + 82);
    }
    homeLabel(x + 14, y + 16, online && s.windSrc[0] ? s.windSrc : "WIND", sun ? "" : "KN", x + w - 14, tb);
    // Scheinbarer Wind relativ zum Bug (oben): Kompass-Pfeil dreht sich in Windrichtung (Spitze = wohin der Wind weht)
    if (online && s.sAwa != NA_I) {
      const int wx = x + 52, wy = y + 78;
      const uint16_t ac = red ? C_ONRED : s.sAwa < 0 ? C_TNDL : C_GREEN;
      const float t = (s.sAwa - 90) * PI / 180, c = -cosf(t), n = -sinf(t);
      auto PX = [&](float d, float q) { return (int)lroundf(wx + c * d - n * q); };
      auto PY = [&](float d, float q) { return (int)lroundf(wy + n * d + c * q); };
      // Pfeilform = zwei Dreiecke (Spitze → Flügel → Kerbe)
      fb.fillTriangle(PX(32, 0), PY(32, 0), PX(-28, 15), PY(-28, 15), PX(-16, 0), PY(-16, 0), ac);
      fb.fillTriangle(PX(32, 0), PY(32, 0), PX(-28, -15), PY(-28, -15), PX(-16, 0), PY(-16, 0), ac);
      int xe = drawDeg(x + 94, y + 83, abs(s.sAwa), &fonts::DejaVu18, 13, red ? C_ONRED : C_WHITE, tb);
      if (s.sAwa) { fb.setTextDatum(textdatum_t::baseline_left); fb.drawString(s.sAwa < 0 ? "P" : "S", xe + 2, y + 83); }
    }
    gTransp = true;
    uint16_t col = !online ? C_AMBER : !strcmp(s.windSt, "ok") ? C_WHITE : stColor(s.windSt, false);
    if (online && !isnan(s.windKn)) snprintf(buf, sizeof(buf), "%.1f", s.windKn); else strcpy(buf, "--");
    bigValue(buf, "", cx, y + 200, col, tb, w - 24);
    if (s.windThr >= 0) {
      if (s.windWin >= 60) snprintf(buf, sizeof(buf), "ALARM %d KN - %d H", s.windThr, s.windWin / 60);
      else if (s.windWin > 0) snprintf(buf, sizeof(buf), "ALARM %d KN - %d MIN", s.windThr, s.windWin);
      else snprintf(buf, sizeof(buf), "ALARM %d KN", s.windThr);
      centerText(buf, cx, y + 254, &fonts::DejaVu12, C_DIM, tb);
    }
    // unten Mitte: 10-min-Maximum, rechts daneben Tendenzpfeil über das Kurvenfenster (waagerecht = gleich, ±60° bei ±3 kn)
    centerText("MAX 10'", cx, y + h - 44, &fonts::DejaVu12, C_GREY, tb);
    if (online && !isnan(s.windMax)) snprintf(buf, sizeof(buf), "%.1f", s.windMax); else strcpy(buf, "--");
    fb.setFont(&fonts::DejaVu24);
    const bool hasTr = online && !isnan(s.windTr);
    int mw = fb.textWidth(buf), mx = cx - (mw + (hasTr ? 26 : 0)) / 2;
    fb.setTextDatum(textdatum_t::baseline_left); fb.setTextColor(C_AMBER); fb.drawString(buf, mx, y + h - 13);
    if (hasTr) {
      const float a = -constrain(s.windTr / 3.0f, -1.0f, 1.0f) * 60 * PI / 180, c = cosf(a), n = sinf(a);
      const int ax = mx + mw + 16, ay = y + h - 22;
      const uint16_t ac = red ? C_ONRED : C_WHITE;
      fbWideLine(ax - c * 10, ay - n * 10, ax + c * 3, ay + n * 3, 1.5f, ac);
      fb.fillTriangle(lroundf(ax + c * 11), lroundf(ay + n * 11), lroundf(ax + c * 1 - n * 6), lroundf(ay + n * 1 + c * 6), lroundf(ax + c * 1 + n * 6), lroundf(ay + n * 1 - c * 6), ac);
    }
    // unten rechts: Wassertemperatur (Thermometer), ohne Messwert ausgeblendet
    if (online && !isnan(s.mWtemp)) {
      char wv[12]; snprintf(wv, sizeof(wv), "%.1f", s.mWtemp);
      fb.setFont(&fonts::DejaVu18); int tw = fb.textWidth(wv);
      fb.setFont(&fonts::DejaVu12); int cw = fb.textWidth("C");
      int rx = x + w - 14, by = y + h - 13;
      int x0 = rx - (cw + 7 + tw + 22);
      const uint16_t wc = C_TVAL;
      fb.drawRoundRect(x0 + 2, by - 18, 6, 13, 3, wc);
      fb.fillCircle(x0 + 5, by - 4, 4, wc);
      fb.setFont(&fonts::DejaVu18); fb.setTextColor(C_WHITE); fb.drawString(wv, x0 + 18, by);
      fb.drawCircle(x0 + 18 + tw + 4, by - 13, 2, C_WHITE);
      fb.setFont(&fonts::DejaVu12); fb.drawString("C", x0 + 18 + tw + 8, by);
    }
    gTransp = false;
    if (al) alarmInset(x, y, w, h);
    sqRect(x, y, w, h, 14, C_BORDER);
  }

  // Rechts oben: Anker
  {
    const int x = 539, y = 56, w = 249, h = 176, cx = x + w / 2;
    bool al = online && !strcmp(s.ancSt, "alarm");
    const uint16_t tb = al ? C_ALBG : bg;
    if (al) fb.fillRect(x, y, w, h, tb);
    homeLabel(x + 14, y + 16, "ANCHOR", online ? (s.ancCloud ? "cloud" : "cloud offline") : "", x + w - 14, tb, online && !s.ancCloud ? C_AMBER : 0);
    bool safe = online && !strcmp(s.ancSt, "ok");
    const char* word = !online ? "--" : al ? "DANGER" : !strcmp(s.ancSt, "off") ? "OFF" : safe ? "SAFE" : "--";
    bool showBtn = online && (s.ancAct || aupState == AUP_BUSY);
    const int wy = showBtn ? y + 60 : y + 98;
    const uint16_t wc = online ? stColor(s.ancSt, false) : C_AMBER;
    if (al || safe) {   // Ankersymbol + Wort, gemeinsam zentriert
      fb.setFont(&fonts::DejaVu40);
      const int tw = fb.textWidth(word), x0 = cx - (34 + tw) / 2, ax = x0 + 12;
      fb.drawCircle(ax, wy - 13, 4, wc); fb.drawCircle(ax, wy - 13, 3, wc);
      fbWideLine(ax, wy - 9, ax, wy + 15, 1, wc);
      fbWideLine(ax - 8, wy - 4, ax + 8, wy - 4, 1, wc);
      fb.drawArc(ax, wy + 3, 13, 11, 20, 160, wc);
      centerText(word, x0 + 34 + tw / 2, wy, &fonts::DejaVu40, wc, tb);
    } else centerText(word, cx, wy, &fonts::DejaVu40, wc, tb);
    if (online && s.ancAct && s.ancDist >= 0) {
      if (s.ancRad >= 0) snprintf(buf, sizeof(buf), "%d m / radius %d m", s.ancDist, s.ancRad);
      else snprintf(buf, sizeof(buf), "%d m from anchor", s.ancDist);
      centerText(buf, cx, showBtn ? y + 102 : y + 140, &fonts::DejaVu18, C_GREY, tb);
    }
    if (showBtn) {
      const char* lbl = aupState == AUP_CONFIRM ? "TAP TO CONFIRM" : aupState == AUP_BUSY ? "SENDING ..."
                        : aupState == AUP_ERR ? "FAILED - RETRY" : "LIFT ANCHOR NOW";
      bool conf = aupState == AUP_CONFIRM;
      uint16_t fillC = conf ? C_AMBER : red || s.night ? tb : gDay ? lgfx::color565(222, 222, 222) : lgfx::color565(52, 52, 52);   // Taste mit Hintergrund
      uint16_t brd = conf ? C_AMBER : aupState == AUP_ERR ? C_RED : C_GREY;
      uint16_t txt = conf ? C_INK : aupState == AUP_ERR ? C_RED : C_WHITE;
      sqFill(AUP_X0, AUP_Y0, AUP_X1 - AUP_X0, AUP_Y1 - AUP_Y0, 4, fillC);
      sqRect(AUP_X0, AUP_Y0, AUP_X1 - AUP_X0, AUP_Y1 - AUP_Y0, 4, brd);
      centerText(lbl, cx, (AUP_Y0 + AUP_Y1) / 2, &fonts::DejaVu18, txt, fillC);
    }
    if (al) alarmInset(x, y, w, h);
    sqRect(x, y, w, h, 14, C_BORDER);
  }

  // Rechts unten: Barometer mit Verlauf und Alarmschwelle
  {
    const int x = 539, y = 240, w = 249, h = 208, cx = x + w / 2;
    bool al = online && !strcmp(s.baroSt, "alarm");
    const uint16_t tb = al ? C_ALBG : bg;
    if (al) fb.fillRect(x, y, w, h, tb);
    if (online) { ChartScale sc = histChart(s.baroHist, s.baroN, x + 1, w - 2, y + 104, y + 152, 0, al, false, tb); thrLine(sc, s.baroThr, x + 1, w - 2);
      if (s.baroN >= 2) fb.fillRect(x + 1, y + 152, w - 2, h - 154, al ? C_CHFILL_AL : C_CHFILL); }   // Fläche bis zur Unterkante, Skala bleibt oben
    char thr[16] = "HPA";
    if (s.baroThr >= 0) snprintf(thr, sizeof(thr), "HPA - < %d", s.baroThr);
    homeLabel(x + 14, y + 16, "BARO", thr, x + w - 14, tb);
    gTransp = true;
    if (online && !isnan(s.baroHpa)) snprintf(buf, sizeof(buf), "%.1f", s.baroHpa); else strcpy(buf, "--");
    uint16_t col = !online ? C_AMBER : !strcmp(s.baroSt, "ok") ? C_WHITE : stColor(s.baroSt, false);
    bigValue(buf, "", cx, y + 100, col, tb, w - 24);
    if (online && !isnan(s.baroD)) {
      char win[12];
      if (s.baroWin >= 60) snprintf(win, sizeof(win), "%d H", s.baroWin / 60); else snprintf(win, sizeof(win), "%d MIN", s.baroWin);
      snprintf(buf, sizeof(buf), "%+.1f / %s", s.baroD, win);
      uint16_t dc = s.baroD <= -2 ? C_AMBER : C_GREY;
      fb.setFont(&fonts::DejaVu18); int dw = fb.textWidth(buf);
      bool tri = fabsf(s.baroD) > 0.3f;
      int dx = cx - (dw + (tri ? 18 : 0)) / 2, dy = y + 132;
      if (tri) {   // Tendenz-Pfeil
        if (s.baroD > 0) fb.fillTriangle(dx, dy + 5, dx + 12, dy + 5, dx + 6, dy - 5, dc);
        else fb.fillTriangle(dx, dy - 5, dx + 12, dy - 5, dx + 6, dy + 5, dc);
        dx += 18;
      }
      fb.setTextDatum(textdatum_t::middle_left); fb.setTextColor(dc); fb.drawString(buf, dx, dy);
    }
    gTransp = false;
    // darunter: nächste 3 × 6 h als Icon + Tau an Deck heute Nacht
    for (int i = 0; i < 4; i++) {
      const int bx = x + 10 + i * 58, by = y + 152, bc = bx + 26;
      fb.fillRect(bx, by, 52, 50, tb);
      fb.drawRect(bx, by, 52, 50, red ? C_ONRED : C_BORDER);
      bool wok = online && s.wOk;
      if (i < 3) {
        const WxNext* q = wok && i < s.nNx ? &s.nx[i] : nullptr;
        centerText(q ? q->hrs : "--", bc, by + 9, &fonts::DejaVu12, red ? C_ONRED : C_GREY, tb);
        if (q) wxIcon(q->ic, q->night, bc, by + 32, 30, red, tb);
      } else {
        bool d = wok && s.dewTd != NA_I;
        centerText("DEW", bc, by + 9, &fonts::DejaVu12, red ? C_ONRED : C_GREY, tb);
        if (d) {
          snprintf(buf, sizeof(buf), "%d", s.dewTd);
          fb.setFont(&fonts::DejaVu18);
          drawDeg(bc - (fb.textWidth(buf) + 8) / 2, by + 33, s.dewTd, &fonts::DejaVu18, 13, red ? C_ONRED : C_WHITE, tb);
          char lv[6]; int k = 0;
          for (; s.dewLvl[k] && k < 5; k++) lv[k] = toupper(s.dewLvl[k]);
          lv[k] = 0;
          uint16_t lc = red ? C_ONRED : !strcmp(s.dewLvl, "wet") ? C_WRAIN : !strcmp(s.dewLvl, "damp") ? C_AMBER : C_GREEN;
          centerText(lv, bc, by + 42, &fonts::DejaVu12, lc, tb);
        } else centerText("--", bc, by + 32, &fonts::DejaVu18, C_GREY, tb);
      }
    }
    if (al) alarmInset(x, y, w, h);
    sqRect(x, y, w, h, 14, C_BORDER);
  }

  } else if (page == 2) {
    energyPage(s, online, red, bg, millis());
  } else if (page == 3) {
    weatherPage(s, online, red, bg);
  } else if (page == 4) {
    enginePage(s, online, red, bg);
    if (svcDlg) svcDialog(red, bg);
  } else if (page == 5) {
    sailPage(s, online, red, bg);
  } else if (page == 7) {
    anchorPage(s, online, red, bg);
  } else if (page == 6) {
    aisPage(s, aisR, online, red, bg);
  } else if (page == 9) {
    radarPage(s, aisR, online, bg);
  } else if (page == 10) {
    watchPage(s, online, red, bg);
  } else {
    sosPage(s, online, red, bg);
  }
  }

  // Alarm-Overlay unten über dem Inhalt (ersetzt die feste Meldungszeile)
  if (ovlKind && (page <= 5 || page >= 9 || showSettings) && bandY + BAND_H > 366 && bandY < 450) {
    const int ox = 60, oy = 366, ow = 680, oh = 84;
    const uint16_t ac = ovlKind == 1 ? C_ACC : C_AMBER, ob = C_HDR;
    fb.fillRect(ox, oy, ow, oh, ob);
    fb.drawRect(ox, oy, ow, oh, ac); fb.drawRect(ox + 1, oy + 1, ow - 2, oh - 2, ac);
    fb.fillRect(ox, oy, 8, oh, ac);
    bool btn = ovlKind == 1 || (online && (s.stormNote || s.warnAck));
    int textR = btn ? ox + ow - 196 : ox + ow - 16;
    fb.setTextDatum(textdatum_t::middle_left);
    fb.setFont(&fonts::DejaVu12); fb.setTextColor(ac, ob); fb.drawString(ovlTitle, ox + 26, oy + 16);
    fbClip(ox + 26, oy, textR - ox - 26, oh);
    fb.setFont(&fonts::DejaVu24);
    if (fb.textWidth(ovlMain) > textR - ox - 26) fb.setFont(&fonts::DejaVu18);
    fb.setTextColor(C_WHITE, ob); fb.drawString(ovlMain, ox + 26, oy + 42);
    fb.setFont(&fonts::DejaVu12); fb.setTextColor(C_GREY, ob); fb.drawString(ovlSub, ox + 26, oy + 68);
    fbUnclip();
    if (btn) {
      const int bx = ox + ow - 178, by = oy + 20;
      uint16_t bc = ovlKind == 1 ? C_ACC : C_AMBER;
      fb.fillRect(bx, by, 164, 44, bc);
      centerText(ovlKind == 1 || !s.stormNote ? "ACKNOWLEDGE" : "HIDE 4 H", bx + 82, by + 22, &fonts::DejaVu18, ovlKind == 1 ? C_WHITE : C_INK, bc);
    }
  }
  // Seitenpunkte: kleine Quadrate, der aktive Screen als Balken
  if (bandY + BAND_H > 460 && bandY < 472) {
    int xx = 400 - ((NPG - 1) * 6 + 16 + (NPG - 1) * 8) / 2;
    for (int i = 0; i < NPG; i++) {   // in Wisch-Reihenfolge
      bool on = page == PAGE_ORDER[i];
      int ww = on ? 16 : 6;
      fb.fillRect(xx, 463, ww, 6, on ? C_WHITE : C_BORDER);
      xx += ww + 8;
    }
  }
  if (blinkOn) {   // Alarm-Blinken: roter Rahmen um den ganzen Bildschirm
    fb.fillRect(0, 0, 800, 5, C_ACC); fb.fillRect(0, 475, 800, 5, C_ACC);
    fb.fillRect(0, 0, 5, 480, C_ACC); fb.fillRect(795, 0, 5, 480, C_ACC);
  }
}

static void overlayPrepare(const DashState& s, bool online) {
  const bool ackd = online && !strcmp(s.status, "alarm") && s.acked && !s.blink;
  uint8_t kind;
  const char* msg;
  if (!online) {
    kind = 2;
    msg = sw::connected() ? "No connection to Node-RED" : sw::apActive() ? "No WiFi - setup: tap the gear and scan the QR code" : "Connecting to WiFi ...";
  } else if (!strcmp(s.status, "alarm")) { kind = ackd ? 3 : 1; msg = s.msg; }
  else if (!strcmp(s.status, "warn")) { kind = 2; msg = s.msg; }
  else { ovlKind = 0; ovlHash = 0; return; }
  uint32_t h = 2166136261u ^ kind;
  for (const char* q = msg; *q; q++) h = (h ^ (uint8_t)*q) * 16777619u;
  if (h != ovlHash || ovlRecall) { ovlHash = h; ovlSince = millis(); ovlRecall = false; }
  // Node-RED trennt mehrere Meldungen mit "  |  ": die erste groß, die übrigen klein darunter
  const char* sep = strstr(msg, "  |  ");
  int n = 1;
  for (const char* q = sep; q; q = strstr(q + 5, "  |  ")) n++;
  size_t ml = sep ? (size_t)(sep - msg) : strlen(msg);
  ml = min(ml, sizeof(ovlMain) - 1);
  memcpy(ovlMain, msg, ml); ovlMain[ml] = 0;
  ovlSub[0] = 0;
  if (sep) {
    strlcpy(ovlSub, sep + 5, sizeof(ovlSub));
    for (char* q = strstr(ovlSub, "  |  "); q; q = strstr(q, "  |  ")) memcpy(q, "  -  ", 5);
  }
  if (kind == 1) { if (n > 1) snprintf(ovlTitle, sizeof(ovlTitle), "%d ALARMS", n); else strcpy(ovlTitle, "ALARM"); }
  else strcpy(ovlTitle, kind == 3 ? "ACKNOWLEDGED" : "WARNING");
  ovlKind = kind == 1 || !online || millis() - ovlSince < 10000 ? kind : 0;
}

// Software-Dimmung: jeden RGB565-Pixel des Streifens mit pct/100 skalieren
static void dimBand(uint16_t* p, int n, uint8_t pct) {
  uint32_t f = pct * 256 / 100;
  for (int i = 0; i < n; i++) {
    uint32_t c = p[i];
    if (!c) continue;
    p[i] = ((((c >> 11) * f) >> 8) << 11) | (((((c >> 5) & 63) * f) >> 8) << 5) | (((c & 31) * f) >> 8);
  }
}

// ganzes Bild in Streifen zeichnen und jeden fertigen Streifen ans Panel geben
static void render(const DashState& s, bool online, bool redPhase) {
  uint32_t t0 = micros();
  overlayPrepare(s, online);
  backlightPct(s.bri);
  static uint32_t bandSum[480 / 24 + 1];
  static bool bandValid = false;
  // Tagmodus, Seitenwechsel: unsichtbarer Vorlauf (Clip-Höhe 0) sammelt nur die Box-Rahmen der neuen Seite,
  // damit grauer Grund + weiße Boxen schon im ersten Bild stehen. Nicht Radar (schreibt direkt in den Puffer).
  const int pk = showSettings ? 0 : page;
  if (gDay && boxPage != pk && pk != 2 && pk != 9) {
    const int sb = BAND_H;
    BAND_H = 480; bandY = 0; bandNY = 0; bandNH = 0; gDy = 0;
    fb.s.setBuffer(bandBuf, LCD_W, LCD_H);
    fbUnclip();
    nBoxCur = 0;
    renderScene(s, online, redPhase);
    memcpy(boxPrev, boxCur, sizeof(boxCur)); nBoxPrev = nBoxCur; nBoxCur = 0; boxPage = pk;
    BAND_H = sb;
  }
  for (bandY = 0; bandY < 480; bandY += BAND_H) {
    bandNY = fb.Y(bandY); bandNH = fb.Y(min(bandY + BAND_H, 480)) - bandNY;
    gDy = 0;
    fb.s.setBuffer(bandBuf - bandNY * LCD_W, LCD_W, LCD_H);
    fbUnclip();
    renderScene(s, online, redPhase);
    if (s.bri < 100 && !is7B) dimBand(bandBuf, LCD_W * bandNH, s.bri);
    // Prüfsumme: unveränderte Streifen nicht erneut ins PSRAM kopieren (weniger Speicherverkehr → weniger Zucken)
    const uint32_t* w = (const uint32_t*)bandBuf;
    uint32_t h = 2166136261u;
    for (int i = 0; i < LCD_W * bandNH / 2; i++) h = (h ^ w[i]) * 16777619u;
    int bi = bandY / BAND_H;
    if (!bandValid || bandSum[bi] != h) rgbPushBand(bandNY, bandNH, bandBuf);
    bandSum[bi] = h;
    if (bandY + BAND_H >= 480) bandValid = true;
  }
  bandY = 0;
  memcpy(boxPrev, boxCur, sizeof(boxCur)); nBoxPrev = nBoxCur; nBoxCur = 0;
  boxPage = showSettings ? 0 : page;
  lastRenderUs = micros() - t0;
}

// ── Setup / Loop ────────────────────────────────────────────────────────────
// DashState wird pro Frame kopiert (~3 KB) → großzügiger Stack für den Loop-Task
SET_LOOP_TASK_STACK_SIZE(16 * 1024);

void setup() {
  Serial.begin(115200);
  ota::begin();
  if (BUZZER_PIN >= 0) { pinMode(BUZZER_PIN, OUTPUT); buzzer(false); }
  boardInit();
  if (!rgbInit()) {   // Panel über esp_lcd mit Bounce-Buffer (Core-Aufteilung Panel/Zeichnen machte es schlechter)
    for (;;) { Serial.printf("RGB-Panel-Init fehlgeschlagen (Board %s, intern frei %u B)\n", is7B ? "7B" : "7", (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL)); delay(2000); }
  }

  applyPalette(1);
  briLoad();

  fB56.loadFont(new lgfx::PointerWrapper(font_bold56, sizeof(font_bold56)));
  fB72.loadFont(new lgfx::PointerWrapper(font_bold72, sizeof(font_bold72)));
  if (is7B) {   // nativ zeichnen: Koordinaten ×1,28/×1,25, Schriften eine Stufe größer und geglättet
    fb.sc = true;
    BAND_H = 24;
    f7r12.loadFont(new lgfx::PointerWrapper(font_r12, sizeof(font_r12))); fb.mapFont(&fonts::DejaVu9, &f7r12);
    f7r17.loadFont(new lgfx::PointerWrapper(font_r17, sizeof(font_r17))); fb.mapFont(&fonts::DejaVu12, &f7r17);
    f7b23.loadFont(new lgfx::PointerWrapper(font_b23, sizeof(font_b23))); fb.mapFont(&fonts::DejaVu18, &f7b23);
    f7b29.loadFont(new lgfx::PointerWrapper(font_b29, sizeof(font_b29))); fb.mapFont(&fonts::DejaVu24, &f7b29);
    f7b47.loadFont(new lgfx::PointerWrapper(font_b47, sizeof(font_b47))); fb.mapFont(&fonts::DejaVu40, &f7b47);
    f7b70.loadFont(new lgfx::PointerWrapper(font_b70, sizeof(font_b70))); fb.mapFont(&fB56, &f7b70);
    f7b90.loadFont(new lgfx::PointerWrapper(font_b90, sizeof(font_b90))); fb.mapFont(&fB72, &f7b90);
  }
  fb.s.setColorDepth(lgfx::rgb565_nonswapped);   // esp_lcd erwartet RGB565 in nativer Bytefolge
  bandBuf = (uint16_t*)heap_caps_malloc(LCD_W * fb.Y(BAND_H) * 2, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
  Serial.printf("internes RAM frei: %u B, größter Block %u B\n", (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL),
                (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL));
  if (!bandBuf) {
    for (;;) { Serial.printf("Streifenpuffer: kein internes RAM frei (größter Block %u B)\n", (unsigned)heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL)); delay(2000); }
  }

  sMutex = xSemaphoreCreateMutex();
  xTaskCreatePinnedToCore(netTask, "net", 16384, nullptr, 1, nullptr, 0);
}

void loop() {
  static uint32_t lastRev = 0xFFFFFFFF, lastFrame = 0;
  {   // kurzes Lebenszeichen auf der USB-Konsole, 1×/min (WLAN, Node-RED, Zeichenzeit, freier interner Speicher)
    static uint32_t hb = 0;
    if (millis() - hb > 60000) {
      hb = millis();
      Serial.printf("alive %lus ssid=%s ip=%s rssi=%d nodeRed=%s render=%lums heap=%u\n", (unsigned long)(millis() / 1000),
                    WiFi.SSID().c_str(), WiFi.localIP().toString().c_str(), (int)WiFi.RSSI(),
                    lastOkMs && millis() - lastOkMs < 10000 ? "ok" : "no", (unsigned long)(lastRenderUs / 1000),
                    (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL));
    }
  }
  static bool lastPhase = false, lastOnline = false, wasDown = false;

  // Touch: Wischen links/rechts = Screen wechseln, Tippen (beim Loslassen ausgewertet):
  // Mond-Bereich oben links oder Doppeltipp auf eine freie Stelle = Nachtmodus, sonst bei Alarm = Quittieren
  static int t0x = -1, t0y = -1, tlx = -1;
  static uint32_t lastTouchMs = 0;
  int tx = -1, ty = -1;
  bool fresh = touchRead(tx, ty);
  bool down = fresh || (wasDown && millis() - lastTouchMs < 120);  // GT911 meldet nicht jeden Loop
  if (fresh) {
    lastTouchMs = millis();
    if (!wasDown) { t0x = tx; t0y = ty; }
    tlx = tx;
  }
  if (!down && wasDown && t0x >= 0) {
    int dx = tlx - t0x;
    bool ancAct;
    xSemaphoreTake(sMutex, portMAX_DELAY);
    ancAct = S.ancAct;
    xSemaphoreGive(sMutex);
    if (offMode) {                                   // Off-Screen: jeder Tipp → Startbildschirm
      offMode = false; page = 1; showSettings = false; dataRev++; t0x = -1; wasDown = down;
      return;
    }
    if (svcDlg && page == 4 && !showSettings) {      // Service-Dialog offen: alle Tipps gehen an den Dialog
      if (abs(dx) <= 120) svcTouch(t0x, t0y); else svcDlg = false;
      svcDlgMs = millis(); dataRev++; t0x = -1; wasDown = down;
      return;
    }
    bool onAup = page == 1 && !showSettings && ancAct && abs(dx) <= 120 &&
                 t0x >= AUP_X0 - 6 && t0x <= AUP_X1 + 6 && t0y >= AUP_Y0 - 6 && t0y <= AUP_Y1 + 6;
    if (onAup) {
      if (aupState == AUP_CONFIRM && millis() < aupUntil) {
        aupState = AUP_BUSY; anchorUpRequested = true;
      } else if (aupState != AUP_BUSY) {
        aupState = AUP_CONFIRM; aupUntil = millis() + 4000;
      }
      dataRev++;
    } else if (ovlKind == 1 && (page <= 5 || page >= 9) && abs(dx) <= 120 && t0y >= 366 && t0y < 450 && t0x >= 60 && t0x < 740) {
      ackRequested = true; localAckMs = millis(); dataRev++;      // Tipp aufs Alarm-Overlay → quittieren
    } else if (abs(dx) > 120 && !showSettings) {
      int pi = 0; for (int i = 0; i < NPG; i++) if (PAGE_ORDER[i] == page) pi = i;   // Wisch-Reihenfolge (Radar hinter AIS)
      page = PAGE_ORDER[constrain(pi + (dx < 0 ? 1 : -1), 0, NPG - 1)];
      dataRev++;  // sofort neu zeichnen
    } else if (page == 9 && !showSettings && abs(dx) <= 120 && t0x >= 580 && t0y >= 52 && t0y < 120) {
      radSelRequest = radSelB ? 0 : 1; radSelB = !radSelB; radLive = false; dataRev++;   // HALO A ↔ B
    } else if (page == 7 && !showSettings && t0y >= 56 && t0y <= 448 && anchorTouch(t0x, t0y)) {
      dataRev++;
    } else if (page == 6 && !showSettings && t0y >= 56 && t0y <= 448 && aisTouch(t0x, t0y)) {
      dataRev++;
    } else if (page == 4 && !showSettings && abs(dx) <= 120 && t0x >= 599 && t0x < 788 && t0y >= 56 && t0y < 180) {
      xSemaphoreTake(sMutex, portMAX_DELAY); float h = S.mHrs; xSemaphoreGive(sMutex);   // Tipp auf HOURS → Service-Dialog
      if (!isnan(h) && lastOkMs && millis() - lastOkMs < 10000) {
        svcVal = (int)lroundf(h); svcMax = (int)ceilf(h); svcDlg = true; svcDlgMs = millis(); dataRev++;
      }
    } else if (t0x < 50 && t0y < 52 && abs(dx) <= 120) {
      offMode = true; showSettings = false; dataRev++;            // Power-Knopf → Off-Screen
    } else if (t0x >= 96 && t0x < 142 && t0y < 52) {
      page = 8; sosStep = 0; showSettings = false; dataRev++;    // Rettungsring → Notruf-Screen
    } else if (page == 8 && !showSettings && t0y >= 52 && t0y < 102) {
      sosPanPan = t0x >= 400; sosStep = 0; dataRev++;             // MAYDAY | PAN PAN
    } else if (page == 8 && !showSettings && t0y >= 102 && t0y < 136) {
      sosStep = constrain((t0x - 12) / 262, 0, 2); dataRev++;     // Schritt-Tabs
    } else if (page == 8 && !showSettings && t0y >= 136 && t0y <= 448) {
      sosStep = (sosStep + 1) % 3; dataRev++;                     // Tipp auf den Text → nächster Schritt
    } else if (t0x >= 190 && t0x < 238 && t0y < 52 && abs(dx) <= 120) {
      briOpenMs = briOpen() ? 0 : millis(); dataRev++;            // Sonne → Helligkeitsleiste auf/zu
    } else if (briOpen() && t0x >= 244 && t0x < 640 && t0y < 52 && abs(dx) <= 120) {
      xSemaphoreTake(sMutex, portMAX_DELAY); uint8_t m = S.mode; xSemaphoreGive(sMutex);
      if (localModeMs && millis() - localModeMs < 3000) m = localModeVal;
      int v = briLocal[m];
      if (t0x < 290) v -= 10;                                      // [-]
      else if (t0x >= 590) v += 10;                                // [+]
      else v = ((t0x - 296) * 100 / 288 + 2) / 5 * 5;              // direkt auf den Balken tippen
      briLocal[m] = constrain(v, 10, 100); briDirty = true; briOpenMs = millis(); dataRev++;
    } else if (t0x >= 50 && t0x < 96 && t0y < 52) {
      showSettings = !showSettings; settingsOpenedMs = millis(); dataRev++;
    } else if (showSettings && !(t0x >= 142 && t0x < 238 && t0y < 52)) {
      showSettings = false; dataRev++;
    } else {
      xSemaphoreTake(sMutex, portMAX_DELAY);
      bool blinking = S.blink || S.stormNote || S.warnAck;   // auch gelbe Gewitterwarnung und quittierbare Warnungen
      uint8_t m = S.mode;
      bool hasW = S.wAt[0];   // Wachzeile neben der Uhr sichtbar
      xSemaphoreGive(sMutex);
      if (localModeMs && millis() - localModeMs < 3000) m = localModeVal;
      static uint32_t lastTapMs = 0;   // Doppeltipp auf eine freie Stelle = Tag/Nacht (wie beim Cabin Watch)
      bool dbl = lastTapMs && millis() - lastTapMs < 400;
      lastTapMs = dbl || (t0x >= 142 && t0x < 190 && t0y < 52) ? 0 : millis();
      if (hasW && t0x >= 420 && t0x < 640 && t0y < 52 && !blinking && !dbl) {
        page = 10; showSettings = false; dataRev++;                // Tipp auf die Wachzeile → Wachkalender
      } else if (t0x >= 640 && t0y < 52 && !blinking) {
        ovlRecall = true; dataRev++;                               // Tipp auf den Status → Warnung wieder einblenden
      } else if ((t0x >= 142 && t0x < 190 && t0y < 52) || (dbl && !blinking)) {
        // Mond: Tag → Dämmerung → Nacht → Tag; Doppeltipp: Nacht ↔ vorheriger Modus
        static uint8_t preNight = 1;
        uint8_t nm = (t0x >= 142 && t0x < 190 && t0y < 52) ? (m + 1) % 3 : (m == 2 ? preNight : 2);
        if (m != 2) preNight = m;
        localModeVal = nm; localModeMs = millis(); modeRequest = nm;
      } else if (blinking) {
        ackRequested = true; localAckMs = millis();
      }
    }
    t0x = -1;
  }
  wasDown = down;

  {
    // Summer läuft jeden Loop-Durchlauf (genaueres Timing als das Rendering)
    xSemaphoreTake(sMutex, portMAX_DELAY);
    char mode[6];
    strlcpy(mode, S.beep, sizeof(mode));
    xSemaphoreGive(sMutex);
    uint32_t t = millis();
    bool online = lastOkMs && t - lastOkMs < 10000;
    if (!online || (localAckMs && t - localAckMs < 3000)) strcpy(mode, "off");
    updateBuzzer(mode, t);
  }

  uint32_t now = millis();
  bool phase = (now / 500) % 2;
  bool online = lastOkMs && now - lastOkMs < 10000;

  bool nightPreview = localModeMs && now - localModeMs < 3100;
  {   // Helligkeitsleiste: beim Schließen neu zeichnen und Werte speichern
    static bool wasOpen = false;
    bool open = briOpen();
    if (open != wasOpen) { wasOpen = open; dataRev++; if (!open && briDirty) briSave(); }
  }
  {
    static bool wasBlink = false;
    xSemaphoreTake(sMutex, portMAX_DELAY);
    bool b = S.blink, rigOnly = S.rigOnlyAlarm, engOnly = S.engOnlyAlarm, aisOnly = AIS.onlyAlarm, stormOnly = S.stormOnlyAlarm;
    xSemaphoreGive(sMutex);
    // neuer Alarm → Übersicht, reine Rigg-Alarme → Segel-Screen, reine AIS-Alarme → AIS-Screen
    // nie vom SOS-Screen wegspringen — wer gerade einen Notruf abliest, darf nicht unterbrochen werden
    if (b && offMode) { offMode = false; dataRev++; if (page == 8) page = 1; }   // Alarm weckt das Display (auch ein schon laufender)
    if (b && !wasBlink && page != 8) { int tgt = aisOnly ? 6 : rigOnly ? 5 : engOnly ? 4 : stormOnly ? 3 : 1; if (page != tgt || showSettings) { page = tgt; showSettings = false; dataRev++; } }
    if (showSettings && now - settingsOpenedMs > 60000 && !sw::apActive()) { showSettings = false; dataRev++; }
    static bool wasAp = false;
    bool ap = sw::apActive() && !sw::connected();
    if (ap != wasAp) { wasAp = ap; if (ap) { showSettings = true; offMode = false; } settingsOpenedMs = now; dataRev++; }
    wasBlink = b;
  }
  if ((aupState == AUP_CONFIRM || aupState == AUP_ERR) && millis() > aupUntil) { aupState = AUP_IDLE; dataRev++; }
  if (aSaveAt && millis() > aSaveAt && !aReqPending) {   // aktiver Anker: Änderung systemweit speichern
    if (!strcmp(aSaveKind, "radius")) snprintf(aReqBody, sizeof(aReqBody), "{\"action\":\"radius\",\"radius_m\":%d}", aRad);
    else snprintf(aReqBody, sizeof(aReqBody), "{\"action\":\"move\",\"chain_length_m\":%d,\"bearing_deg\":%d}", aChain, aBrg);
    aSaveAt = 0; aReqPending = true; dataRev++;
  }
  if (aConfirm[0] && millis() > aConfirmUntil) { aConfirm[0] = 0; dataRev++; }
  if (svcDlg && (page != 4 || showSettings || offMode || millis() - svcDlgMs > 30000)) { svcDlg = false; dataRev++; }
  if (aMsg[0] && millis() > aMsgUntil) { aMsg[0] = 0; dataRev++; }
  // Jedes Neuzeichnen kopiert 768 KB durch das PSRAM, aus dem auch das Panel liest → kurzes Zucken.
  // Deshalb nur so oft wie nötig: Energy-Flow-Pfeile 4×/s, Blinktakt (0,5 s) nur, wenn wirklich etwas blinkt.
  bool animate = false;   // Energy-Flow-Pfeile sind statisch
  bool blinkNeeded;
  {
    xSemaphoreTake(sMutex, portMAX_DELAY);
    blinkNeeded = S.blink || !strcmp(S.mTst, "alarm");   // ganzer Bildschirm bzw. Motortemperatur-Kachel
    xSemaphoreGive(sMutex);
  }
  bool phaseChanged = phase != lastPhase && blinkNeeded;
  if (!blinkNeeded) lastPhase = phase;
  // Off-Screen: nur neu zeichnen, wenn sich die Uhrzeit (Minute) ändert — jedes Neuzeichnen belastet das PSRAM
  static char lastOffTime[8] = "";
  static bool wasOff = false, lastOffOnline = false;
  bool offChanged = false;
  if (offMode) {
    char t[8];
    xSemaphoreTake(sMutex, portMAX_DELAY); strlcpy(t, S.time, sizeof(t)); xSemaphoreGive(sMutex);
    offChanged = !wasOff || strcmp(t, lastOffTime) || online != lastOffOnline || nightPreview;
    strlcpy(lastOffTime, t, sizeof(lastOffTime)); lastOffOnline = online; wasOff = true;
    if (!offChanged) { lastRev = dataRev; lastFrame = now; }
  } else wasOff = false;
  if (offMode ? offChanged : (animate || nightPreview || dataRev != lastRev || phaseChanged || online != lastOnline || now - lastFrame > 5000)) {
    xSemaphoreTake(sMutex, portMAX_DELAY);
    DashState s = S;
    { char md[10]; bool keep = aisModePending; strlcpy(md, aisR.mode, sizeof(md)); aisR = AIS; if (keep) strlcpy(aisR.mode, md, sizeof(md)); }
    xSemaphoreGive(sMutex);
    if (localAckMs && now - localAckMs < 3000) s.blink = false;
    if (localModeMs && now - localModeMs < 3000) { s.mode = localModeVal; s.night = s.mode == 2; }
    s.bri = briLocal[s.mode];
    render(s, online, phase);
    static bool blOn = false;
    if (!blOn) { delay(60); backlightOn(); blOn = true; }   // erst nach dem ersten vollständigen Bild einschalten
    lastRev = dataRev; lastPhase = phase; lastOnline = online; lastFrame = now;
  }
  delay(20);
}
