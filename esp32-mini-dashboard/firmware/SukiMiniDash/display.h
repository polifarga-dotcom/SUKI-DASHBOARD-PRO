// Waveshare ESP32-S3-Touch-LCD-7 (800x480, ST7262 RGB565-Panel) und -7B (1024x600, dimmbar).
// Eine Firmware für beide: boardInit() erkennt das Board am IO-Expander (is7B). Der Zeichen-Code rechnet überall in
// 800x480-Koordinaten; auf dem 7B rechnet Gfx sie beim Zeichnen auf 1024x600 um (x 32/25, y 5/4) und nimmt größere
// geglättete Schriften — das Bild entsteht nativ und scharf (Hochskalieren sah ausgefranst oder weich aus).
// Ansteuerung über ESP-IDF esp_lcd mit Bounce-Buffer: das Panel liest seine nächsten Zeilen aus einem kleinen
// Puffer im internen RAM, der im Hintergrund aus dem PSRAM-Framebuffer nachgefüllt wird. Kurze Engpässe auf dem
// Speicherbus (Flash/PSRAM teilen sich den Bus) werden so abgefangen; nach einer Störung synchronisiert der Treiber
// beim nächsten Bildanfang neu (CONFIG_LCD_RGB_RESTART_IN_VSYNC). Gezeichnet wird mit LovyanGFX in internen
// Streifen (SukiMiniDash.ino), die per rgbPushBand() in den Framebuffer kopiert werden.
// Backlight, LCD-Reset und Touch-Reset hängen am CH422G-IO-Expander (I2C), nicht an GPIOs.
#pragma once
#define LGFX_USE_V1
#include <LovyanGFX.hpp>
#include "esp_lcd_panel_rgb.h"
#include "esp_lcd_panel_ops.h"

#define PIN_I2C_SDA 8
#define PIN_I2C_SCL 9
#define PIN_TOUCH_INT 4

static bool is7B = false;
static int LCD_W = 800, LCD_H = 480;

// ── Zeichen-Schicht: logische 800x480-Koordinaten → native Pixel ─────────────
static inline int fdiv(int a, int b) { return a >= 0 ? a / b : -((-a + b - 1) / b); }
// Farben immer als uint16_t (RGB565): LovyanGFX deutet uint32_t als RGB888 (Weiß 0xFFFF wurde sonst Türkis)
struct Gfx {
  LGFX_Sprite s;                      // echter Sprite (Streifenpuffer in nativer Auflösung)
  bool sc = false;                    // 7B: skalieren
  const lgfx::IFont* fmap[8][2] = {}; // logische Schrift → größere native Schrift (nur 7B)
  int fn = 0;
  int X(int v) const { return sc ? fdiv(v * 32 + 12, 25) : v; }
  int Y(int v) const { return sc ? fdiv(v * 5 + 2, 4) : v; }
  int IX(int n) const { return sc ? fdiv(n * 25 + 16, 32) : n; }   // native → logisch
  int IY(int n) const { return sc ? fdiv(n * 4 + 2, 5) : n; }
  float XF(float v) const { return sc ? v * 1.28f : v; }
  float YF(float v) const { return sc ? v * 1.25f : v; }
  int R(int r) const { return Y(r); }
  int W(int x, int w) const { return X(x + w) - X(x); }
  int H(int y, int h) const { return Y(y + h) - Y(y); }
  void mapFont(const lgfx::IFont* a, const lgfx::IFont* b) { if (fn < 8) { fmap[fn][0] = a; fmap[fn][1] = b; fn++; } }

  void fillRect(int x, int y, int w, int h, uint16_t c) { s.fillRect(X(x), Y(y), W(x, w), H(y, h), c); }
  void drawRect(int x, int y, int w, int h, uint16_t c) { s.drawRect(X(x), Y(y), W(x, w), H(y, h), c); }
  void drawRoundRect(int x, int y, int w, int h, int r, uint16_t c) { s.drawRoundRect(X(x), Y(y), W(x, w), H(y, h), R(r), c); }
  void fillRectAlpha(int x, int y, int w, int h, uint8_t a, uint16_t c) { s.fillRectAlpha(X(x), Y(y), W(x, w), H(y, h), a, c); }
  void drawPixel(int x, int y, uint16_t c) { if (sc) fillRect(x, y, 1, 1, c); else s.drawPixel(x, y, c); }
  void drawFastHLine(int x, int y, int w, uint16_t c) { s.drawFastHLine(X(x), Y(y), W(x, w), c); }
  void drawFastVLine(int x, int y, int h, uint16_t c) { s.drawFastVLine(X(x), Y(y), H(y, h), c); }
  void drawLine(int x0, int y0, int x1, int y1, uint16_t c) { s.drawLine(X(x0), Y(y0), X(x1), Y(y1), c); }
  void fillCircle(int x, int y, int r, uint16_t c) { s.fillCircle(X(x), Y(y), R(r), c); }
  void drawCircle(int x, int y, int r, uint16_t c) { s.drawCircle(X(x), Y(y), R(r), c); }
  void fillTriangle(int x0, int y0, int x1, int y1, int x2, int y2, uint16_t c) { s.fillTriangle(X(x0), Y(y0), X(x1), Y(y1), X(x2), Y(y2), c); }
  void drawTriangle(int x0, int y0, int x1, int y1, int x2, int y2, uint16_t c) { s.drawTriangle(X(x0), Y(y0), X(x1), Y(y1), X(x2), Y(y2), c); }
  void drawArc(int x, int y, int r0, int r1, float a0, float a1, uint16_t c) { s.drawArc(X(x), Y(y), R(r0), R(r1), a0, a1, c); }
  void fillScreen(uint16_t c) { s.fillScreen(c); }
  void qrcode(const char* t, int x, int y, int w, int v) { s.qrcode(t, X(x), Y(y), R(w), v); }
  void setClipRect(int x, int y, int w, int h) { s.setClipRect(X(x), Y(y), W(x, w), H(y, h)); }
  // Text
  void setFont(const lgfx::IFont* f) {
    if (sc) for (int i = 0; i < fn; i++) if (fmap[i][0] == f) { f = fmap[i][1]; break; }
    s.setFont(f);
  }
  void setTextColor(uint16_t c) { s.setTextColor(c); }
  void setTextColor(uint16_t c, uint16_t b) { s.setTextColor(c, b); }
  void setTextDatum(textdatum_t d) { s.setTextDatum(d); }
  void setTextSize(float z) { s.setTextSize(z); }
  int textWidth(const char* t) { int w = s.textWidth(t); return sc ? fdiv(w * 25 + 16, 32) : w; }
  int textWidth(const String& t) { return textWidth(t.c_str()); }
  int fontHeight() { int h = s.fontHeight(); return sc ? fdiv(h * 4 + 2, 5) : h; }
  void drawString(const char* t, int x, int y) { s.drawString(t, X(x), Y(y)); }
  void drawString(const String& t, int x, int y) { drawString(t.c_str(), x, y); }
};

static esp_lcd_panel_handle_t rgbPanel = nullptr;

static bool rgbInit() {
  esp_lcd_rgb_panel_config_t c = {};
  c.clk_src = LCD_CLK_SRC_DEFAULT;
  if (is7B) {   // Timing aus dem Waveshare-Demo (06_LCD), Pixeltakt reduziert: weniger PSRAM-Last als deren 30 MHz
    LCD_W = 1024; LCD_H = 600;
    c.timings.pclk_hz = 24 * 1000 * 1000;   // ~26 Hz Bildrate
    c.timings.hsync_pulse_width = 162;
    c.timings.hsync_back_porch = 152;
    c.timings.hsync_front_porch = 48;
    c.timings.vsync_pulse_width = 45;
    c.timings.vsync_back_porch = 13;
    c.timings.vsync_front_porch = 3;
  } else {
    c.timings.pclk_hz = 14 * 1000 * 1000;
    c.timings.hsync_pulse_width = 4;
    c.timings.hsync_back_porch = 20;   // längere Austastung = Luft fürs Nachfüllen (DE-Modus: Bildlage unverändert)
    c.timings.hsync_front_porch = 20;
    c.timings.vsync_pulse_width = 4;
    c.timings.vsync_back_porch = 8;
    c.timings.vsync_front_porch = 8;
  }
  c.timings.h_res = LCD_W;
  c.timings.v_res = LCD_H;
  c.timings.flags.pclk_active_neg = 1;
  c.data_width = 16;
  c.bits_per_pixel = 16;
  c.num_fbs = 1;
  // Bounce-Buffer (ohne: Bild ruckte). Mit dem Arduino-Fertigpaket war das Nachfüllen gelegentlich zu knapp
  // (Zeilenreste links) — deshalb wird mit ESP-IDF gebaut (firmware-idf/): Code im PSRAM, Display-Interrupt im IRAM.
  c.bounce_buffer_size_px = 10 * LCD_W;
  c.dma_burst_size = 64;
  c.hsync_gpio_num = 46;
  c.vsync_gpio_num = 3;
  c.de_gpio_num = 5;
  c.pclk_gpio_num = 7;
  c.disp_gpio_num = -1;
  // B3..B7, G2..G7, R3..R7 (Waveshare-Belegung)
  const int d[16] = {14, 38, 18, 17, 10, 39, 0, 45, 48, 47, 21, 1, 2, 42, 41, 40};
  for (int i = 0; i < 16; i++) c.data_gpio_nums[i] = d[i];
  c.flags.fb_in_psram = 1;
  if (esp_lcd_new_rgb_panel(&c, &rgbPanel) != ESP_OK) return false;
  esp_lcd_panel_reset(rgbPanel);
  esp_lcd_panel_init(rgbPanel);
  void* fb0 = nullptr;
  if (esp_lcd_rgb_panel_get_frame_buffer(rgbPanel, 1, &fb0) == ESP_OK && fb0) memset(fb0, 0, LCD_W * LCD_H * 2);
  return true;
}

// native Zeilen y..y+h (Breite LCD_W) in den Framebuffer, in Portionen zu 8 Zeilen mit kurzer Pause:
// 64 KB am Stück ins PSRAM zu schreiben bremste das Nachfüllen des Bounce-Buffers
static void rgbPushBand(int y, int h, const void* buf) {
  const uint16_t* p = (const uint16_t*)buf;
  for (int r = 0; r < h; r += 8) {
    int n = min(8, h - r);
    esp_lcd_panel_draw_bitmap(rgbPanel, 0, y + r, LCD_W, y + r + n, p + r * LCD_W);
    vTaskDelay(1);
  }
}
