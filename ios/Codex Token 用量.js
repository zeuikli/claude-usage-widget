// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: light-blue; icon-glyph: chart-line;
// Codex token 用量小工具（獨立腳本）。資料來自 Mac 上 ~/.claude/token-usage/export_usage.py
// 寫到 iCloud Drive 的 codex-usage.json（Mac 每 5 分鐘更新一次）；與 Claude Token 用量互不相干。
// 頁面：在「編輯小工具」的 Script 選「Codex Token 用量」（預設頁）或「Codex Token 用量・<頁名>」（額度、紀錄）。
// 本檔的繪圖共用部分由 tools/build_codex_script.py 從 Claude 腳本切出；Codex 專屬部分在該工具裡。

const fm = FileManager.iCloud();
const path = fm.joinPath(fm.documentsDirectory(), "codex-usage.json");

// ---------- 共用 ----------
// Large widgets use bigger type and more room (set in build()).
let BIG = false;
// Text and spacing scale for widgets smaller than an iPhone's (iPad, Mac): set in build(), 1 on iPhone.
let FONT_K = 1, SPACE_K = 1;
const gap = n => Math.max(1, Math.round(n * SPACE_K));
const S = (small, big) => BIG ? big : small;
const C = {
  bg: Color.dynamic(new Color("#faf9f5"), new Color("#1f1e1d")),
  card: Color.dynamic(new Color("#f0ede4"), new Color("#2b2a27")),
  text: Color.dynamic(new Color("#1f1e1d"), new Color("#f5f4ef")),
  dim: Color.dynamic(new Color("#73726c"), new Color("#a3a29c")),
  track: new Color("#9a9893", 0.25),
  actual: new Color("#d97757"),
  cache: new Color("#6a9bcc"),
  good: new Color("#5fa55a"),
  warn: new Color("#e0a050"),
  bad: new Color("#d0554a"),
};

// ---------- 設定（存在 iCloud 的 Scriptable 資料夾；在 App 裡執行腳本即可修改） ----------
const VERSION = "2026.12.22.6";
const REPO = "zeuikli/claude-usage-widget";
const SETTINGS_PATH = fm.joinPath(fm.documentsDirectory(), "codex-usage-settings.json");
const STATE_PATH = fm.joinPath(fm.documentsDirectory(), "codex-usage-state.json");
const TEXT_FLAG_PATH = fm.joinPath(fm.documentsDirectory(), "codex-usage-sync-text.flag");
const MAIN_SCRIPT = "Codex Token 用量";
const DEFAULTS = {
  notifyReset: true,       // 5 小時／每週額度重置時推播
  notifyHigh: true,        // 5 小時額度超過門檻時推播
  highAt: 80,              // 門檻（%）
  transparent: false,      // 透明背景（iOS 27.2 以上）
  theme: "default",        // default | warm | night
  checkUpdates: true,      // 每 12 小時查一次 GitHub 有沒有新版
  refreshButton: true,     // 點標題列就地重畫（iOS 17 以上）
  syncTranscript: false,   // 讓 Mac 把各 Codex session 最後幾則對話文字放進 iCloud（「紀錄」頁點進去可讀）
};
function readJSON(p) {
  try { return fm.fileExists(p) ? JSON.parse(fm.readString(p)) || {} : {}; } catch (e) { return {}; }
}
function writeJSON(p, v) { try { fm.writeString(p, JSON.stringify(v)); } catch (e) { console.log("寫入失敗：" + e); } }
const SETTINGS = Object.assign({}, DEFAULTS, readJSON(SETTINGS_PATH));
const MEMO = readJSON(STATE_PATH);

// Themes change the palette and the widget background; the transparent style shows the wallpaper.
function applyTheme(w) {  // returns true when it set a gradient background
  if (SETTINGS.theme === "night") {
    Object.assign(C, { bg: new Color("#141a33"), card: new Color("#ffffff", 0.08), text: new Color("#f3f1ea"),
                       dim: new Color("#aab0c6"), track: new Color("#ffffff", 0.18) });
    const g = new LinearGradient();
    g.colors = [new Color("#232c57"), new Color("#0d1124")];
    g.locations = [0, 1];
    w.backgroundGradient = g;
    return true;
  } else if (SETTINGS.theme === "warm") {
    const g = new LinearGradient();
    g.colors = [Color.dynamic(new Color("#f7cdb4"), new Color("#4a2a1e")), Color.dynamic(new Color("#faf9f5"), new Color("#1f1e1d"))];
    g.locations = [0, 0.75];
    w.backgroundGradient = g;
    C.card = Color.dynamic(new Color("#ffffff", 0.55), new Color("#ffffff", 0.07));
  }
  if (SETTINGS.transparent) {
    w.backgroundStyle = "transparent";   // iOS / iPadOS 27.2+; ignored before
    C.card = Color.dynamic(new Color("#ffffff", 0.45), new Color("#000000", 0.3));
  }
  return SETTINGS.theme === "warm";
}

// Apple's SF Symbols; falls back to a text glyph if the symbol is missing.
function sym(stack, name, size, color, fallback) {
  try {
    const s = SFSymbol.named(name);
    if (s) {
      s.applyFont(Font.boldSystemFont(size));
      const i = stack.addImage(s.image);
      i.imageSize = new Size(size * 1.1, size * 1.1);
      i.tintColor = color;
      return i;
    }
  } catch (e) {}
  return label(stack, fallback || "•", size, color, "bold");
}

function fmt(n) {
  if (n >= 1e8) return (n / 1e8).toFixed(n >= 1e10 ? 0 : 1) + "億";
  if (n >= 1e4) return (n / 1e4).toFixed(n >= 1e6 ? 0 : 1) + "萬";
  return String(n);
}
function change(cur, prev) {
  if (!prev) return "";
  const p = Math.round((cur / prev - 1) * 100);
  return (p >= 0 ? "↑" : "↓") + Math.abs(p) + "%";
}
function num(n) { return Number(n).toLocaleString("en-US"); }
function usd(n) { return "$" + Math.round(n).toLocaleString("en-US"); }
function md(s) { return s.slice(5).replace("-", "/").replace(/^0/, "").replace("/0", "/"); }
function shortTime(iso) { const df = new DateFormatter(); df.dateFormat = "M/d HH:mm"; return df.string(new Date(iso)); }
function hourName(h) {
  if (h === 0) return "午夜 12 點";
  if (h < 6) return "凌晨 " + h + " 點";
  if (h < 12) return "上午 " + h + " 點";
  if (h === 12) return "中午 12 點";
  if (h < 18) return "下午 " + (h - 12) + " 點";
  return "晚上 " + (h - 12) + " 點";
}

// weight: "bold" | "round" (big rounded numbers) | undefined
function label(stack, text, size, color, weight) {
  const t = stack.addText(text);
  size = Math.round(size * FONT_K * 2) / 2;
  t.font = weight === "round" ? Font.boldRoundedSystemFont(size) : weight === "bold" ? Font.boldSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  // Text may shrink a little to fit, never below 85%: past that it is cut with … (readable beats complete).
  t.minimumScaleFactor = 0.85;
  return t;
}

// Widget sizes (pt) on the device, from Apple's Human Interface Guidelines (widgets → Specifications), keyed by the
// screen's short side: [small, medium width]. Large has the medium width. iPad uses the on-device sizes, not the
// bigger "canvas" ones. A 402 pt iPhone (17 Pro) is not in the table; its 169 / 360 were measured on the phone.
const PHONE_SIZES = [[320, 141, 292], [360, 155, 329], [375, 148, 321, 667], [375, 155, 329], [390, 158, 338],
  [393, 158, 338], [402, 169, 360], [414, 159, 348, 736], [414, 169, 360], [428, 170, 364], [430, 170, 364], [440, 170, 364]];
const PAD_SIZES = [[744, 120, 260], [768, 120, 260], [810, 124, 272], [820, 136, 300], [834, 132, 288, 1112],
  [834, 136, 300], [954, 162, 350], [970, 162, 350], [1024, 160, 356], [1192, 188, 412]];
// Mac: the guidelines give no table; a widget there is never narrower than this, so content always fits.
const MAC_SIZE = [158, 329];
function widgetWidths() {
  const ss = Device.screenSize(), sw = Math.min(ss.width, ss.height), sh = Math.max(ss.width, ss.height);
  const sys = String((Device.systemName && Device.systemName()) || "").toLowerCase();
  if (sys.includes("mac")) return MAC_SIZE;
  const table = Device.isPad && Device.isPad() ? PAD_SIZES : sw >= 700 ? null : PHONE_SIZES;
  if (!table) return MAC_SIZE;  // an iPad-sized screen that is not an iPad: an iPad app on a Mac
  // A row with a 4th value is for that exact screen (same width, other height); otherwise the closest row at or below.
  const exact = table.find(r => r[3] && r[0] === Math.round(sw) && Math.abs(r[3] - sh) < 2);
  if (exact) return [exact[1], exact[2]];
  let best = table[0];
  for (const r of table) if (r[0] <= sw && !r[3]) best = r;
  return [best[1], best[2]];
}
// Content width inside a medium/large widget (padding 14 on each side). A fixed-size row wider than this
// makes iOS shrink every text in it.
// iPad / Mac extra large: about two mediums wide (the guidelines' iPad sizes are 2 × medium + 20 to 36 pt;
// the smallest gap keeps it safe).
let XL = false;
function contentWidth() { const m = widgetWidths()[1]; return (XL ? 2 * m + 20 : m) - 28; }
// Content width inside a small widget: never wider than the 146 pt the small layouts were drawn for.
// A large widget noticeably shorter than an iPhone's (iPad, iPad mini, Mac): pages drop a section there.
function shortLarge() { return BIG && widgetWidths()[1] < 330; }
// A medium widget shorter than an iPhone's (iPad: 120–136 pt tall instead of 155–170).
function shortMedium() { return !BIG && widgetWidths()[0] < 150; }
function smallWidth() { return Math.min(146, widgetWidths()[0] - 24); }

function newImage(w, h) {
  const dc = new DrawContext();
  dc.size = new Size(w, h);
  dc.opaque = false;
  dc.respectScreenScale = true;
  return dc;
}
function addImg(stack, img, w, h) {
  const i = stack.addImage(img);
  i.imageSize = new Size(w, h);
  i.leftAlignImage();
  return i;
}

// Header: ✻ title ……… 3 分鐘前（orange after 90 minutes）
function header(w, d, title) {
  const h = w.addStack();
  h.centerAlignContent();
  sym(h, "sparkle", S(12, 14), C.actual, "✻");
  h.addSpacer(gap(4));
  label(h, title, S(12, 14), C.text, "bold");
  h.addSpacer();
  if (d) ageLabel(h, d, S(10, 11));
  // Tapping the title bar reloads the widget in place (a stack action, iOS 17+), so you need not open Scriptable.
  // The system refresh button (addRefreshButton) is a 40 pt circle that made iOS shrink the whole page,
  // so the bar itself is the button and a small ↻ glyph only marks it. The render ignores the action id.
  // Older Scriptable versions lack the method, so check before calling.
  if (SETTINGS.refreshButton && typeof h.setAction === "function") {
    h.addSpacer(gap(3));
    sym(h, "arrow.clockwise", S(9, 10), C.dim, "↻");
    h.setAction("重新整理", { id: "refresh" });
  }
  return h;
}
// Live date text: iOS redraws it every second on its own, so it stays right between widget refreshes.
// style: "relative" (「3 分鐘」) or "timer" (「1:45:12」). The box has a fixed width because a live date
// text otherwise takes all the room it can get.
function liveDate(stack, date, style, size, color, width, weight, left) {
  const box = stack.addStack();
  box.size = new Size(width, 0);
  const t = box.addDate(date);
  if (style === "timer") t.applyTimerStyle(); else t.applyRelativeStyle();
  t.font = weight === "bold" ? Font.boldSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.7;
  // Right-aligned keeps 「還有 ▢」 steady; with nothing in front of it (large rings) it must sit on the left edge.
  if (left) t.leftAlignText(); else t.rightAlignText();
  return t;
}
// Time left until x resets, ticking: 「1:45:12」. Only under 24 hours (a timer reads badly beyond that).
function canTick(x) {
  if (!x || !x.resets || x.source === "desktop") return false;
  const ms = new Date(x.resets) - Date.now();
  return ms > 0 && ms < 86400000;
}
// Plain text, worked out when the widget is drawn. (A live relative date follows the phone's region
// format and came out as 「20 min, 44 sec前」.)
function ageLabel(stack, d, size) {
  const gen = new Date(d.generated);
  const mins = Math.max(0, Math.round((Date.now() - gen.getTime()) / 60000));
  const color = mins > 90 ? C.warn : C.dim;
  const text = mins < 1 ? "剛剛" : mins < 60 ? mins + " 分鐘前" : mins < 1440 ? Math.floor(mins / 60) + " 小時前" : shortTime(d.generated);
  label(stack, text, size, color);
}

function card(parent, width, pad) {
  const s = parent.addStack();
  s.layoutVertically();
  s.backgroundColor = C.card;
  s.cornerRadius = S(10, 12);
  const p = pad || S([6, 8, 6, 8], [9, 10, 9, 10]);
  s.setPadding(p[0], p[1], p[2], p[3]);
  if (width) s.size = new Size(width, 0);
  return s;
}
function tile(parent, title, value, sub, color, width, valueSize) {
  const s = card(parent, width);
  label(s, title, S(10, 11), color, "bold");
  if (BIG) s.addSpacer(gap(2));
  label(s, value, valueSize || S(19, 22), C.text, "round");
  if (sub) label(s, sub, S(9, 10), C.dim);
  return s;
}
// A row of n equal tiles across the content width.
function tiles(w, items, width, valueSize) {
  const row = w.addStack();
  row.spacing = S(6, 8);
  const tw = Math.floor((width - S(6, 8) * (items.length - 1)) / items.length);
  items.forEach(([t, v, s, c]) => tile(row, t, v, s, c, tw, valueSize));
  return row;
}

function oldData(w, title, d, msg) {
  header(w, d, title);
  w.addSpacer(gap(8));
  label(w, msg || "這份資料還沒有這一頁", 13, C.text, "bold");
  // Say which copy the phone has, so it is clear the phone is behind (not the Mac).
  const t = label(w, "手機上的資料是 " + (d ? shortTime(d.generated) : "舊的") + " 產生的，早於這一頁上線。Mac 每 5 分鐘更新；" +
    "點一下小工具會打開 Scriptable 重新讀取，回到主畫面就會出現。", 10, C.dim);
  t.lineLimit = 4;
  w.addSpacer();
}

// ---------- 圖 ----------
function bars(values, color, w, h, highlight) {
  const dc = newImage(w, h);
  const max = Math.max(...values, 1), gap = values.length > 24 ? 2 : 2.5;
  const bw = (w - gap * (values.length - 1)) / values.length;
  values.forEach((v, i) => {
    const bh = Math.max(v > 0 ? 2 : 0, (v / max) * h);
    const p = new Path();
    p.addRoundedRect(new Rect(i * (bw + gap), h - bh, bw, bh), 1.5, 1.5);
    dc.addPath(p);
    dc.setFillColor(i === highlight ? C.actual : color);
    dc.fillPath();
  });
  return dc.getImage();
}
// Bars plus labels underneath: [index, text] pairs.
function labeledBars(values, color, w, h, ticks, highlight) {
  const dc = newImage(w, h + 12);
  const max = Math.max(...values, 1), gap = 2;
  const bw = (w - gap * (values.length - 1)) / values.length;
  values.forEach((v, i) => {
    const bh = Math.max(v > 0 ? 2 : 0, (v / max) * h);
    const p = new Path();
    p.addRoundedRect(new Rect(i * (bw + gap), h - bh, bw, bh), 1.5, 1.5);
    dc.addPath(p);
    dc.setFillColor(i === highlight ? C.actual : color);
    dc.fillPath();
  });
  dc.setFont(Font.systemFont(9));
  dc.setTextColor(Color.gray());
  ticks.forEach(([i, text]) => {
    const x = i * (bw + gap);
    if (i === values.length - 1) { dc.setTextAlignedRight(); dc.drawTextInRect(text, new Rect(x + bw - 40, h + 2, 40, 11)); }
    else if (i === 0) { dc.setTextAlignedLeft(); dc.drawTextInRect(text, new Rect(0, h + 2, 40, 11)); }
    else { dc.setTextAlignedCenter(); dc.drawTextInRect(text, new Rect(x + bw / 2 - 20, h + 2, 40, 11)); }
  });
  return dc.getImage();
}
function dailyChart(w, d, key, color, cw, ch) {
  const n = d.daily.length;
  addImg(w, labeledBars(d.daily.map(x => x[key]), color, cw, ch,
    [[0, md(d.daily[0].date)], [Math.floor(n / 2), md(d.daily[Math.floor(n / 2)].date)], [n - 1, md(d.daily[n - 1].date)]]), cw, ch + 12);
}
function hourChart(w, d, cw, ch) {
  const vals = d.hours.map(x => x[0]);
  addImg(w, labeledBars(vals, C.cache, cw, ch, [[0, "0"], [6, "6"], [12, "12"], [18, "18"], [23, "23"]],
    vals.indexOf(Math.max(...vals))), cw, ch + 12);
}
function progress(width, pct, color, h) {
  const dc = newImage(width, h);
  const t = new Path();
  t.addRoundedRect(new Rect(0, 0, width, h), h / 2, h / 2);
  dc.addPath(t);
  dc.setFillColor(C.track);
  dc.fillPath();
  if (pct > 0) {
    const f = new Path();
    f.addRoundedRect(new Rect(0, 0, Math.max(h, width * Math.min(pct, 100) / 100), h), h / 2, h / 2);
    dc.addPath(f);
    dc.setFillColor(color);
    dc.fillPath();
  }
  return dc.getImage();
}
// Name ███████ value rows.
function rankBars(list, w, rowH, nameW, fmtValue, fontSize, scale) {
  const fs = fontSize || 10;
  const dc = newImage(w, rowH * list.length);
  const max = scale || Math.max(...list.map(x => x[1]), 1);
  const numW = 46, barW = w - nameW - numW - 6;
  list.forEach(([name, n], i) => {
    const y = i * rowH;
    dc.setFont(Font.systemFont(fs));
    dc.setTextColor(Color.gray());
    dc.setTextAlignedLeft();
    const ty = y + (rowH - fs * 1.25) / 2;
    dc.drawTextInRect(name, new Rect(0, ty, nameW - 4, rowH));
    const p = new Path();
    const bh = Math.min(rowH - 7, fs * 0.9);
    p.addRoundedRect(new Rect(nameW, y + (rowH - bh) / 2, Math.max(3, n / max * barW), bh), bh / 2, bh / 2);
    dc.addPath(p);
    dc.setFillColor(i === 0 ? C.actual : C.cache);
    dc.fillPath();
    dc.setTextAlignedRight();
    dc.drawTextInRect(fmtValue(n), new Rect(w - numW, ty, numW, rowH));
  });
  return dc.getImage();
}
// Ring gauge with the percentage in the middle.
function ring(size, pct, color, sub) {
  const dc = newImage(size, size);
  const lw = Math.max(5, size * 0.11), r = (size - lw) / 2, cx = size / 2, cy = size / 2;
  const arc = (from, to, col) => {
    const p = new Path();
    const steps = Math.max(2, Math.ceil((to - from) * 60));
    for (let i = 0; i <= steps; i++) {
      const a = -Math.PI / 2 + 2 * Math.PI * (from + (to - from) * i / steps);
      const pt = new Point(cx + r * Math.cos(a), cy + r * Math.sin(a));
      if (i === 0) p.move(pt); else p.addLine(pt);
    }
    dc.addPath(p);
    dc.setStrokeColor(col);
    dc.setLineWidth(lw);
    dc.strokePath();
  };
  arc(0, 1, C.track);
  if (pct > 0) arc(0, Math.min(pct, 100) / 100, color);
  dc.setTextAlignedCenter();
  dc.setFont(Font.boldRoundedSystemFont(size * 0.25));
  dc.setTextColor(color);
  dc.drawTextInRect(pct + "%", new Rect(0, cy - size * (sub ? 0.2 : 0.16), size, size * 0.34));
  if (sub) {
    dc.setFont(Font.systemFont(size * 0.12));
    dc.setTextColor(Color.gray());
    dc.drawTextInRect(sub, new Rect(0, cy + size * 0.1, size, size * 0.2));
  }
  return dc.getImage();
}

// ---------- 額度與心跳 ----------
function limitColor(p) { return p >= 80 ? C.bad : p >= 50 ? C.warn : C.good; }
function limitPct(x) { return x.resets && new Date(x.resets) <= Date.now() ? 0 : x.percent; }
function resetText(x, short) {
  if (x.source === "desktop") return (short ? "舊紀錄 " : "Desktop 舊紀錄 ") + shortTime(x.at);
  if (!x.resets) return "";
  const t = new Date(x.resets), mins = Math.round((t - Date.now()) / 60000);
  if (mins <= 0) return "已重置";
  const left = mins >= 60 ? Math.floor(mins / 60) + " 小時 " + (mins % 60) + " 分" : mins + " 分";
  if (mins < 1440) {
    const df = new DateFormatter();
    df.dateFormat = "HH:mm";
    return short ? left + "後重置" : df.string(t) + " 重置・還有 " + left;
  }
  const wd = "日一二三四五六"[t.getDay()];
  return short ? "週" + wd + "重置" : "週" + wd + " " + shortTime(x.resets).split(" ")[1] + " 重置";
}
function mainLimits(d) { return (d.limits || []).filter(x => !x.label.startsWith("每週 ")); }
// 「5 小時 10%・2 小時後重置｜每週 13%」
function limitsLine(w, d, size) {
  const L = mainLimits(d);
  if (!L.length) return;
  const r = w.addStack();
  r.centerAlignContent();
  L.forEach((x, i) => {
    if (i) label(r, "｜", size, C.dim);
    const p = limitPct(x);
    label(r, x.label + " ", size, C.dim);
    label(r, p + "%", size, limitColor(p), "bold");
    if (i === 0) label(r, "・" + resetText(x, true), size, C.dim);
  });
}
function limitRow(w, x, width) {
  const p = limitPct(x);
  const h = w.addStack();
  h.centerAlignContent();
  label(h, x.label, S(11, 13), C.text, "bold");
  h.addSpacer(gap(6));
  label(h, p + "%", S(11, 13), limitColor(p), "bold");
  h.addSpacer();
  if (canTick(x)) {
    const df = new DateFormatter();
    df.dateFormat = "HH:mm";
    label(h, df.string(new Date(x.resets)) + " 重置・還有 ", S(9, 11), C.dim);
    liveDate(h, new Date(x.resets), "timer", S(9, 11), C.dim, S(9, 11) * 4);
  } else label(h, resetText(x, false), S(9, 11), C.dim);
  w.addSpacer(gap(S(3, 5)));
  addImg(w, progress(width, p, limitColor(p), S(6, 8)), width, S(6, 8));
}

function heartbeat(d) {
  const h = d.heartbeat;
  if (!h) return { ok: false, known: false, short: "沒有心跳資料", text: "還沒有心跳資料" };
  // Judge the heartbeat against the moment the Mac wrote this data, not the phone's clock: when the phone
  // shows an old copy (iOS refreshed late, iCloud slow), that is stale data, not a stopped heartbeat.
  // How old the data itself is shows in the header (orange after 90 minutes).
  const age = (new Date(d.generated).getTime() - new Date(h.beat).getTime()) / 60000;
  const problems = [];
  if (age > 6) problems.push("心跳停了 " + Math.round(age) + " 分鐘（Mac 可能睡著）");
  if (!h.app_running) problems.push(h.paused ? "Claude 沒開（已暫停自動重開）" : "Claude 沒開");
  if (h.rc_serve === false) problems.push("Remote Control 關著");
  if (!h.online) problems.push("連不到 Anthropic");
  if (!h.keep_awake && h.on_ac && h.keep_awake_expected !== false) problems.push("防睡眠沒在跑");
  if (problems.length) return { ok: false, known: true, short: problems[0].replace(/（.*）/, ""), text: problems.join("・") };
  return { ok: true, known: true, short: "連線正常",
    text: "Claude 開著・Remote Control 服務中" + (h.on_ac ? "・插電不睡" : "・用電池（會睡）") };
}
function heartbeatLine(w, d, size, short) {
  const hb = heartbeat(d);
  const r = w.addStack();
  r.centerAlignContent();
  sym(r, hb.ok ? "heart.fill" : hb.known ? "heart.slash.fill" : "heart", size, hb.ok ? C.good : hb.known ? C.bad : C.dim, "♥");
  r.addSpacer(gap(4));
  label(r, short ? hb.short : hb.text, size, hb.ok ? C.dim : C.text);
  return r;
}

function monoRing(size, pct, center, sub) {
  const dc = newImage(size, size);
  const lw = size * 0.12, r = (size - lw) / 2, c = size / 2;
  const arc = (to, col) => {
    const p = new Path();
    const steps = Math.max(2, Math.ceil(to * 60));
    for (let i = 0; i <= steps; i++) {
      const a = -Math.PI / 2 + 2 * Math.PI * to * i / steps;
      const pt = new Point(c + r * Math.cos(a), c + r * Math.sin(a));
      if (i === 0) p.move(pt); else p.addLine(pt);
    }
    dc.addPath(p);
    dc.setStrokeColor(col);
    dc.setLineWidth(lw);
    dc.strokePath();
  };
  arc(1, new Color("#ffffff", 0.3));
  if (pct > 0) arc(Math.min(pct, 100) / 100, Color.white());
  dc.setTextAlignedCenter();
  dc.setTextColor(Color.white());
  dc.setFont(Font.boldRoundedSystemFont(size * 0.28));
  dc.drawTextInRect(center, new Rect(0, c - size * 0.2, size, size * 0.34));
  dc.setFont(Font.systemFont(size * 0.13));
  dc.drawTextInRect(sub, new Rect(0, c + size * 0.1, size, size * 0.2));
  return dc.getImage();
}

function mbText(mb) { return (mb >= 100 ? Math.round(mb) : mb.toFixed(1)) + " MB"; }

// Codex-only pieces of the Codex script. Cut out of the Claude script when the two were separated; the Claude script has none of this.
// tools/build_codex_script.py puts this file into ios/Codex Token 用量.js.
// ---------- Codex（OpenAI）：5 小時／每週額度、今日 token、模型速度、API 估價 ----------
// d.codex 由 Mac 的 codex_usage.py 寫入（只有計數）；沒有 Codex 資料時所有區塊都不畫，Claude 顯示不變。
// 費用是「若以 API 牌價計」的估算：用 ChatGPT 方案時 Codex 並不按 token 計費。沒有牌價的模型不編數字。
function hasCodex(d) { return !!(d && d.codex && d.codex.tokens && d.codex.tokens.last30); }
function codexModelName(m) { const n = String(m).replace(/^gpt-/, "").replace("-", " "); return n.length > 16 ? n.slice(0, 15) + "…" : n; }
function codexLimit(d, key) {
  const x = d.codex && d.codex.limits && d.codex.limits[key];
  if (!x) return null;
  const expired = !!x.expired || (x.resets && new Date(x.resets) <= Date.now());
  return { percent: expired ? null : x.percent, resets: x.resets, expired: expired };  // an old percentage is never shown
}
// "9%" or, when the window has reset since the Mac last saw it, "已重置".
function codexPct(x) { return !x ? "—" : x.expired ? "已重置" : x.percent + "%"; }
function codexPctColor(x) { return x && !x.expired ? limitColor(x.percent) : C.dim; }
// Relative reset time, rounded down so it never says more time is left than there is:
// 「4 小時 23 分後重置」「6 天 18 小時後重置」; short: 「4時23分」「6天18時」 for small lines; "tiny": 「4時」「6天」 for the lock-screen line.
function codexReset(x, short) {
  if (!x || !x.resets || x.expired) return "";
  const m = Math.max(1, Math.floor((new Date(x.resets) - Date.now()) / 60000)), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60), n = m % 60;
  if (short === "tiny") return d ? d + "天" : h ? h + "時" : n + "分";  // the one lock-screen line: largest unit only
  if (short) return d ? d + "天" + (h ? h + "時" : "") : h ? h + "時" + (n ? n + "分" : "") : n + "分";
  return (d ? d + " 天" + (h ? " " + h + " 小時" : "") : h ? h + " 小時" + (n ? " " + n + " 分" : "") : n + " 分") + "後重置";
}
function codexMoney(n) { if (typeof n === "string") return n || "—"; return n < 10 ? "$" + n.toFixed(2) : usd(n); }
// The model that did most of today's work (else of the last 30 days) and its speed.
function codexMain(d) {
  const ms = d.codex.models || [];
  const key = ms.some(m => m.today.total > 0) ? "today" : "last30";
  return ms.slice().sort((a, b) => b[key].total - a[key].total)[0] || null;
}
function codexSpeedText(m) { return m && m.speed ? Math.round(m.speed.p50) + " tok/s" : "—"; }
// Dollar text, or "" when nothing can be priced (no price table, or the model has no price).
function codexCost(d, win) {
  const c = d.codex;
  if (c.price_source === "none" || (c.unpriced_models || []).length >= (c.models || []).length) return "";
  return codexMoney(c.cost_usd[win] || 0) + ((c.unpriced_models || []).length ? "＊" : "");
}
// Codex pieces that sit inside a page's own layout (額度, 用量, 費用, 速度): never a footer on every page.
// One Codex limit as a bar row: name, %, relative reset time, bar.
function codexLimitRow(w, x, name, width, size) {
  const h = w.addStack();
  h.centerAlignContent();
  label(h, name, size, C.cache, "bold");
  h.addSpacer(gap(6));
  label(h, codexPct(x), size, codexPctColor(x), "bold");
  h.addSpacer();
  label(h, codexReset(x), size - 2, C.dim);
  w.addSpacer(gap(2));
  addImg(w, progress(width, x && !x.expired ? x.percent : 0, codexPctColor(x), 5), width, 5);
}
// Both Codex limits on one line: 「Codex 5h 9%（4時23分）・週 1%（5天2時）」.
function codexLimitLine(w, d, size) {
  const f = codexLimit(d, "five_hour"), k = codexLimit(d, "weekly");
  const r = w.addStack();
  r.centerAlignContent();
  label(r, "Codex 5h ", size, C.cache, "bold");
  label(r, codexPct(f), size, codexPctColor(f), "bold");
  if (codexReset(f)) label(r, "（" + codexReset(f, true) + "）", size, C.dim);
  label(r, "・週 ", size, C.dim);
  label(r, codexPct(k), size, codexPctColor(k), "bold");
  if (codexReset(k)) label(r, "（" + codexReset(k, true) + "）", size, C.dim);
}
// Codex models as [name, value] list entries for the ranked bars.
function codexShortName(m) { const n = String(m).replace(/^gpt-/, "").replace("-", " "); return "Codex " + (n.length > 10 ? n.slice(0, 9) + "…" : n); }  // the bar charts clip names at a fixed column
function codexModelList(d, n, valueOf) {
  return hasCodex(d) ? (d.codex.models || []).map(m => [codexShortName(m.model), valueOf(m)]).filter(x => x[1] !== null && x[1] !== undefined && x[1] > 0).slice(0, n) : [];
}

function codexRow(parent, cells, widths, size, color, weight) {
  const r = parent.addStack();
  r.centerAlignContent();
  cells.forEach((txt, i) => {
    const s = r.addStack();
    s.size = new Size(widths[i], 0);
    if (i) s.addSpacer();
    label(s, txt, size, color, weight);
  });
  return r;
}
function codexPage(w, d, family) {
  if (!hasCodex(d)) return oldData(w, "Codex", d, "還沒有 Codex 資料");
  const c = d.codex, t = c.tokens, five = codexLimit(d, "five_hour"), week = codexLimit(d, "weekly"), main = codexMain(d);
  const cost = codexCost(d, "today"), cost30 = codexCost(d, "last30");
  const pc = codexPct;
  const reset = x => codexReset(x, true) && codexReset(x, true) + "後重置";
  if (family === "small") {
    header(w, d, "Codex");
    w.addSpacer(gap(6));
    label(w, "5 小時額度", 10, C.cache, "bold");
    label(w, pc(five), 26, codexPctColor(five), "round");
    label(w, "每週 " + pc(week) + (reset(week) ? "（" + reset(week) + "）" : ""), 9, C.dim);
    label(w, (reset(five) ? reset(five) + "・" : "") + "今日 " + fmt(t.today.actual), 9, C.dim);
    w.addSpacer();
    label(w, (main ? codexModelName(main.model) + " " + codexSpeedText(main) : "速度 —"), 10, C.text);
    if (cost) label(w, "今日 " + cost + "・30 天 " + (cost30 || "—"), 9, C.dim);
    return;
  }
  const cw = contentWidth();
  header(w, d, "Codex");
  w.addSpacer(gap(family === "large" ? 10 : 6));
  tiles(w, [
    ["5 小時", pc(five), reset(five), codexPctColor(five)],
    ["每週", pc(week), reset(week), codexPctColor(week)],
    ["今日", fmt(t.today.actual), "快取 " + fmt(t.today.cached), C.cache],
  ], cw, family === "large" ? 20 : 17);
  w.addSpacer(gap(family === "large" ? 12 : 5));
  const ms = (c.models || []).slice(0, family === "large" ? (shortLarge() ? 4 : 5) : shortMedium() ? 1 : 2);
  const wd = [cw - 150, 50, 50, 50];
  codexRow(w, ["模型（30 天）", "tokens", "tok/s", "估價"], wd, 10, C.dim, "bold");
  w.addSpacer(gap(3));
  ms.forEach(m => {
    const priced = m.priced && c.price_source !== "none";
    codexRow(w, [codexModelName(m.model), fmt(m.last30.actual), m.speed ? String(Math.round(m.speed.p50)) : "—",
      priced ? codexMoney(m.cost.last30) : "未定價"], wd, 11, C.text);
    w.addSpacer(gap(2));
  });
  if (family === "large" && !shortLarge() && (c.daily_actual || []).length) {
    w.addSpacer(gap(8));
    label(w, "每日 tokens（近 30 天）", 11, C.dim, "bold");
    w.addSpacer(gap(4));
    const da = c.daily_actual, vals = da.map(x => x[1]), n = da.length;
    addImg(w, labeledBars(vals, C.cache, cw, 26, [[0, md(da[0][0])], [Math.floor(n / 2), md(da[Math.floor(n / 2)][0])], [n - 1, md(da[n - 1][0])]], n - 1), cw, 38);
  }
  w.addSpacer();
  label(w, cost ? "今日 " + cost + "・30 天 " + (cost30 || "—") + "（API 估算）" : "沒有牌價可估費用", 9, C.dim);
}
// App: one row per model (tokens, speed, estimate), plus where the numbers come from.
async function codexDetail(d) {
  const t = new UITable();
  t.showSeparators = true;
  const head = s => { const r = new UITableRow(); r.isHeader = true; r.addText(s); t.addRow(r); };
  const row = (a, b) => { const r = new UITableRow(); r.height = b ? 60 : 44; r.addText(a, b); t.addRow(r); };
  if (!hasCodex(d)) { row("沒有 Codex 資料", "Mac 上沒有 ~/.codex/sessions，或匯出還沒更新"); await t.present(false); return; }
  const c = d.codex, five = codexLimit(d, "five_hour"), week = codexLimit(d, "weekly");
  head("額度");
  if (five) row("5 小時 " + codexPct(five), five.expired ? "資料時間 " + shortTime(c.limits.as_of) : codexReset(five) + "（" + resetText({ resets: five.resets }, false) + "）");
  if (week) row("每週 " + codexPct(week), week.expired ? "資料時間 " + shortTime(c.limits.as_of) : codexReset(week) + "（" + resetText({ resets: week.resets }, false) + "）");
  const rc = c.limits && c.limits.reset_credits;
  if (rc && rc.available) row("重置券 " + rc.available + " 張", rc.expires.length ? "最早 " + shortTime(rc.expires[0]) + " 到期" : "");
  if (c.limits) row("額度來源", c.limits.source === "official" ? "Codex 伺服器（與 ChatGPT 用量頁相同）" : "Codex 對話紀錄（伺服器讀不到時的備援，可能稍舊）");
  const cost = (m, win) => m.priced && c.price_source !== "none" ? codexMoney(m.cost[win]) : "未定價";
  head("各模型");
  (c.models || []).forEach(m => {
    row(codexModelName(m.model) + "　速度 " + (m.speed ? Math.round(m.speed.p50) + " tok/s（" + m.speed.n + " 次中位數）" : "—"),
      ["今日", "7 日", "30 日"].map((k, i) => { const x = m[["today", "last7", "last30"][i]]; return k + " " + fmt(x.actual) + "・" + cost(m, ["today", "last7", "last30"][i]); }).join("　"));
  });
  head("合計");
  ["today", "last7", "last30"].forEach((k, i) => row(["今日", "近 7 天", "近 30 天"][i] + "：" + fmt(c.tokens[k].actual) + " tokens（含快取 " + fmt(c.tokens[k].total) + "）",
    codexCost(d, k) ? "API 估算 " + codexCost(d, k) : "沒有牌價可估"));
  head("說明");
  row("估價來源：" + ({ official: "OpenAI 官方牌價頁", cache: "上次讀到的官方牌價", none: "沒有牌價" }[c.price_source] || c.price_source),
    "這是若以 API 牌價計的估算；用 ChatGPT 方案時 Codex 不按 token 計費。" + ((c.unpriced_models || []).length ? "＊有模型沒有牌價，未計入。" : ""));
  row("速度算法", "輸出 tokens ÷ 一次回應的耗時（含等第一個字與思考）；少於 100 tokens 的回應不算");
  await t.present(false);
}


function codexHandoffPrompt(x, h) {
  const L = ["接手 Codex session（" + x.id + "，模型 " + codexModelName(x.model) + "）。"];
  if (x.path) L.push("原始紀錄：" + x.path + "（" + mbText(x.mb) + "，.zst 是壓縮檔，不要整份讀）");
  L.push("", "session-transcript skill 有 codex 指令就用它（transcript.py codex-read " + x.id + "）；沒有的話用 python 的 compression.zstd 逐行讀，" +
    "只看 type 為 response_item、payload.type 為 message、role 為 user／assistant 的文字（略過 developer 與工具輸出）。");
  return handoffTail(L, h);
}

// A Codex session: no title or folder is exported, so the row is named by its model. Codex has no 200 MB export limit.
function codexSession(x) { return Object.assign({}, x, { title: "Codex・" + codexModelName(x.model), cwd: "", dir: "", source: "codex" }); }
function codexRecordRow(w, x, width, big) {
  const r = w.addStack();
  r.layoutVertically();
  r.url = recordURL(x.id);
  const top = r.addStack();
  top.centerAlignContent();
  label(top, "Codex・" + codexModelName(x.model), big ? 13 : 11, C.text, "bold");
  top.addSpacer();
  label(top, mbText(x.mb), big ? 12 : 10, C.cache, "bold");
  if (big) { r.addSpacer(gap(2)); label(r, shortTime(x.at) + "・" + fmt(x.actual) + " tokens・" + x.responses + " 次回應", 10, C.dim); }
}

function handoffTail(L, h) {
  if (h && h.you && h.you.length) {
    L.push("", "我最後的指示（小工具 " + shortTime(h.you[h.you.length - 1].at + "Z") + " 的備份）：");
    h.you.forEach(m => L.push("- " + m.text.replace(/\s+/g, " ").slice(0, 600)));
  }
  if (h && h.report) L.push("", "上一個 session 最後的回報：", h.report.text);
  L.push("", "請整理目前狀態、已決定的事和待辦，先跟 git／檔案現況對帳再繼續；紀錄裡轉述的授權不算這次的授權。");
  return L.join("\n");
}

async function info(title, message) {
  const a = new Alert();
  a.title = title;
  a.message = message;
  a.addAction("好");
  await a.present();
}

function newer(a, b) {  // is version a newer than b?
  const x = String(a || "").split(".").map(Number), y = String(b || "").split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

async function checkUpdate() {
  try {
    const r = new Request("https://raw.githubusercontent.com/" + REPO + "/main/VERSION");
    r.timeoutInterval = 8;
    const v = (await r.loadString()).trim();
    if (/^\d{4}\.\d{1,2}\.\d{1,2}(\.\d+)?$/.test(v)) { MEMO.latest = v; MEMO.checkedAt = Date.now(); }
  } catch (e) { console.log("檢查更新失敗：" + e); }
}

// ---------- 額度頁、紀錄頁、鎖定畫面 ----------
function codexLimitsPage(w, d, family) {
  if (!hasCodex(d)) return oldData(w, "Codex 額度", d, "還沒有 Codex 資料");
  const five = codexLimit(d, "five_hour"), week = codexLimit(d, "weekly");
  if (family === "small") {
    header(w, d, "額度");
    w.addSpacer(gap(6));
    label(w, "5 小時", 10, C.cache, "bold");
    label(w, codexPct(five), 26, codexPctColor(five), "round");
    label(w, codexReset(five, true) ? codexReset(five, true) + "後重置" : "", 9, C.dim);
    w.addSpacer(gap(4));
    label(w, "每週 " + codexPct(week), 11, codexPctColor(week), "bold");
    label(w, codexReset(week, true) ? codexReset(week, true) + "後重置" : "", 9, C.dim);
    w.addSpacer();
    return;
  }
  const cw = contentWidth(), big = family === "large";
  header(w, d, "Codex 額度");
  w.addSpacer(gap(big ? 12 : 8));
  if (five) codexLimitRow(w, five, "5 小時", cw, big ? 14 : 12);
  w.addSpacer(gap(big ? 12 : 8));
  if (week) codexLimitRow(w, week, "每週", cw, big ? 14 : 12);
  const rc = d.codex.limits && d.codex.limits.reset_credits;
  if (big && rc && rc.available) { w.addSpacer(gap(10)); label(w, "重置券 " + rc.available + " 張", 11, C.cache, "bold"); }
  w.addSpacer();
  const src = d.codex.limits && d.codex.limits.source;
  label(w, src === "official" ? "來源：Codex 伺服器（與 ChatGPT 用量頁相同）" : "來源：Codex 對話紀錄（備援，可能稍舊）", 9, C.dim);
}
function codexRecordsPage(w, d, family) {
  if (!hasCodex(d)) return oldData(w, "Codex 紀錄", d, "還沒有 Codex 資料");
  const list = d.codex.sessions || [], big = family === "large";
  if (family === "small") {
    header(w, d, "紀錄");
    w.addSpacer(gap(6));
    const x = list[0];
    if (!x) { label(w, "沒有最近的 session", 11, C.dim); w.addSpacer(); return; }
    w.url = recordURL(x.id);
    label(w, mbText(x.mb), 26, C.cache, "round");
    label(w, "Codex・" + codexModelName(x.model), 10, C.text).lineLimit = 2;
    w.addSpacer();
    label(w, "無匯出大小上限", 9, C.dim);
    return;
  }
  const cw = contentWidth();
  header(w, d, "Codex 紀錄");
  w.addSpacer(gap(6));
  const max = big ? (shortLarge() ? 4 : 6) : shortMedium() ? 1 : 3;
  if (!list.length) label(w, "最近沒有 session", 12, C.dim);
  list.slice(0, max).forEach(x => { codexRecordRow(w, x, cw, big); w.addSpacer(gap(big ? 7 : 4)); });
  w.addSpacer();
  if (big) label(w, "點一列取回那個 session 的紀錄", 9, C.dim);
}
function codexOverviewPage(w, d, family) {
  if (!hasCodex(d)) return oldData(w, "Codex 總覽", d, "還沒有 Codex 資料");
  const cx = d.codex, t = cx.tokens || {}, main = codexMain(d);
  header(w, d, "Codex 總覽");
  w.addSpacer(gap(6));
  if (family === "small") {
    label(w, "今日實際 Tokens", 9, C.dim, "bold");
    label(w, fmt((t.today && t.today.actual) || 0), 26, C.actual, "round");
    w.addSpacer();
    label(w, "7 天 " + fmt((t.last7 && t.last7.actual) || 0), 10, C.text);
    if (main) label(w, codexModelName(main.model) + " " + codexSpeedText(main), 9, C.dim);
    return;
  }
  const big = family === "large";
  const row = w.addStack();
  row.spacing = gap(8);
  const cards = [
    ["今日實際", fmt((t.today && t.today.actual) || 0), "30 天 " + fmt((t.last30 && t.last30.actual) || 0), C.actual],
    ["7 天實際", fmt((t.last7 && t.last7.actual) || 0), main ? codexModelName(main.model) : "—", C.cache],
  ];
  if (big) cards.push(["30 天估價", codexCost(d, "last30") || "—", "API 等效", C.good]);
  cards.forEach(([k, v, sub, col]) => {
    const c = row.addStack();
    c.layoutVertically();
    c.backgroundColor = C.card;
    c.cornerRadius = 10;
    c.setPadding(7, 9, 7, 9);
    label(c, k, 9, C.dim, "bold");
    label(c, v, big ? 20 : 18, col, "round");
    label(c, sub, 8, C.dim);
  });
  w.addSpacer(gap(8));
  const list = (cx.models || []).filter(m => m.last30 && m.last30.actual > 0)
    .sort((a, b) => b.last30.actual - a.last30.actual).slice(0, big ? 6 : 3);
  const maxV = Math.max(1, ...list.map(m => m.last30.actual));
  const cw = contentWidth();
  label(w, "各模型近 30 天實際 Tokens", 9, C.dim, "bold");
  w.addSpacer(gap(4));
  list.forEach((m, i) => {
    const r = w.addStack();
    r.centerAlignContent();
    label(r, codexModelName(m.model), 10, i === 0 ? C.text : C.dim, i === 0 ? "bold" : undefined).size = new Size(106, 0);
    r.addSpacer();
    const frac = Math.max(0.04, m.last30.actual / maxV);
    const barBox = r.addStack();
    barBox.size = new Size(Math.max(40, cw - 190), 6);
    barBox.backgroundColor = C.track;
    barBox.cornerRadius = 3;
    const fill = barBox.addStack();
    fill.size = new Size(Math.max(6, Math.round((cw - 190) * frac)), 6);
    fill.backgroundColor = i === 0 ? C.actual : i === 1 ? C.cache : C.good;
    fill.cornerRadius = 3;
    barBox.addSpacer();
    r.addSpacer(gap(6));
    label(r, fmt(m.last30.actual), 10, C.text, "bold").size = new Size(64, 0);
    w.addSpacer(gap(big ? 5 : 3));
  });
  w.addSpacer();
  label(w, "Codex・近 30 天統計", 8, C.dim);
}
function codexSpeedPage(w, d, family) {
  if (!hasCodex(d)) return oldData(w, "Codex 速度", d, "還沒有 Codex 資料");
  const list = (d.codex.models || []).filter(m => m.speed && m.speed.p50 > 0)
    .sort((a, b) => b.speed.n - a.speed.n);
  header(w, d, "Codex 速度");
  w.addSpacer(gap(6));
  if (family === "small") {
    const m = list[0];
    if (!m) { label(w, "還沒有速度樣本", 11, C.dim); w.addSpacer(); return; }
    label(w, codexModelName(m.model), 10, C.dim, "bold");
    const r = w.addStack();
    r.bottomAlignContent();
    label(r, String(Math.round(m.speed.p50)), 30, C.text, "round");
    r.addSpacer(3);
    label(r, "tok/s", 10, C.actual, "bold");
    w.addSpacer();
    label(w, "中位數 p50・n=" + m.speed.n, 9, C.dim);
    return;
  }
  const big = family === "large", cw = contentWidth();
  const maxS = Math.max(1, ...list.map(m => m.speed.p50));
  label(w, "各模型生成速度（p50 tok/s・含 TTFT 與推論）", 9, C.dim, "bold");
  w.addSpacer(gap(4));
  list.slice(0, big ? 8 : 4).forEach((m, i) => {
    const r = w.addStack();
    r.centerAlignContent();
    label(r, codexModelName(m.model), 10, i === 0 ? C.text : C.dim, i === 0 ? "bold" : undefined).size = new Size(106, 0);
    r.addSpacer();
    const bw = Math.max(40, cw - (big ? 210 : 170));
    const barBox = r.addStack();
    barBox.size = new Size(bw, 6);
    barBox.backgroundColor = C.track;
    barBox.cornerRadius = 3;
    const fill = barBox.addStack();
    fill.size = new Size(Math.max(6, Math.round(bw * (m.speed.p50 / maxS))), 6);
    fill.backgroundColor = i === 0 ? C.actual : i === 1 ? C.cache : C.good;
    fill.cornerRadius = 3;
    barBox.addSpacer();
    r.addSpacer(gap(6));
    label(r, Math.round(m.speed.p50) + " tok/s", 10, C.text, "bold").size = new Size(56, 0);
    if (big) label(r, "n=" + m.speed.n, 8, C.dim).size = new Size(36, 0);
    w.addSpacer(gap(big ? 6 : 4));
  });
  w.addSpacer();
  label(w, "統計條件：output ≥ 100 tok、1–600 s", 8, C.dim);
}
// 分析：哪個模型占回覆、哪個占費用；用量集中在哪天。
function codexAnalysisPage(w, d, family) {
  const c = d && d.codex;
  if (!c || !c.tokens) return oldData(w, "Codex 分析", d, "暫時沒有 Codex 資料");
  const models = c.models || [];
  const replies = models.reduce((a, m) => a + (m.last30.responses || 0), 0);
  const total = models.reduce((a, m) => a + ((m.cost && m.cost.last30) || 0), 0);
  const pct = (x, t) => t ? Math.round(x / t * 100) : 0;
  const rows = models.map(m => [m.model, pct((m.cost && m.cost.last30) || 0, total), pct(m.last30.responses || 0, replies), m.priced])
    .sort((a, b) => b[1] - a[1]);
  const line = r => r[0] + "　" + (r[3] ? "費用 " + r[1] + "%" : "未定價") + "・回覆 " + r[2] + "%";
  const cached = pct(c.tokens.last30.cached || 0, c.tokens.last30.input || 0);
  const days = (c.daily_cost || []).filter(x => x[1] > 0);
  const peak = days.reduce((a, b) => (b[1] > a[1] ? b : a), ["", 0]);
  const lastDay = (c.daily_actual || []).filter(x => x[1] > 0).map(x => x[0]).pop();
  const money = n => "$" + Math.round(n).toLocaleString("en-US");
  header(w, d, family === "small" ? "分析" : "Codex 分析（近 30 天）");
  w.addSpacer(gap(6));
  if (family === "small") {
    label(w, "API 估價", 10, C.actual, "bold");
    label(w, money(total), 26, C.text, "round");
    label(w, "快取輸入 " + cached + "%", 9, C.dim);
    w.addSpacer();
    if (rows.length) {
      label(w, rows[0][0], 10, C.text, "bold");
      label(w, "費用 " + rows[0][1] + "%・回覆 " + rows[0][2] + "%", 9, C.dim);
    }
    return;
  }
  label(w, "估價 " + money(total) + "・回覆 " + replies.toLocaleString("en-US") + "・快取輸入 " + cached + "%", 11, C.text, "bold");
  w.addSpacer(gap(6));
  rows.slice(0, family === "large" ? (shortLarge() ? 3 : 5) : 3).forEach(r => { label(w, line(r), 11, C.text); w.addSpacer(2); });
  if (family === "large") {
    const chart = (title, series, color) => {
      if (!series.length) return;
      w.addSpacer(gap(6));
      label(w, title, 10, C.dim, "bold");
      w.addSpacer(3);
      const n = series.length, cw = contentWidth();
      addImg(w, labeledBars(series.map(x => x[1]), color, cw, 28, [[0, md(series[0][0])], [Math.floor(n / 2), md(series[Math.floor(n / 2)][0])], [n - 1, md(series[n - 1][0])]]), cw, 40);
    };
    chart("每日估價（近 30 天）", c.daily_cost || [], C.actual);
    if (!shortLarge()) chart("每日實際 token", c.daily_actual || [], C.cache);
    w.addSpacer(gap(8));
    label(w, "有用量 " + days.length + " 天" + (peak[0] ? "・最高 " + md(peak[0]) + " " + money(peak[1]) : ""), 10, C.dim);
    label(w, lastDay ? "最後用量 " + md(lastDay) : "近 30 天沒有用量", 10, C.dim);
    label(w, "估價是 API 牌價換算，ChatGPT 方案不按 token 計費", 9, C.dim);
  }
  w.addSpacer();
}

function codexCostPage(w, d, family) {
  if (!hasCodex(d)) return oldData(w, "Codex 費用", d, "還沒有 Codex 資料");
  header(w, d, "Codex 費用");
  w.addSpacer(gap(6));
  const cToday = codexCost(d, "today"), c7 = codexCost(d, "last7"), c30 = codexCost(d, "last30");
  if (family === "small") {
    label(w, "30 天 API 等效", 9, C.dim, "bold");
    label(w, codexMoney(c30), 28, C.good, "round");
    w.addSpacer();
    label(w, "今日 " + codexMoney(cToday) + "・7 天 " + codexMoney(c7), 9, C.dim);
    return;
  }
  const big = family === "large";
  const row = w.addStack();
  row.spacing = gap(8);
  [["今日", codexMoney(cToday), C.actual], ["近 7 天", codexMoney(c7), C.cache], ["近 30 天", codexMoney(c30), C.good]]
    .forEach(([k, v, col]) => {
      const c = row.addStack();
      c.layoutVertically();
      c.backgroundColor = C.card;
      c.cornerRadius = 10;
      c.setPadding(7, 9, 7, 9);
      label(c, k, 9, C.dim, "bold");
      label(c, v, big ? 20 : 17, col, "round");
    });
  w.addSpacer(gap(8));
  const list = (d.codex.models || []).filter(m => m.cost && m.cost.last30 > 0)
    .sort((a, b) => b.cost.last30 - a.cost.last30).slice(0, big ? 7 : 3);
  label(w, "各模型近 30 天估價（OpenAI API 牌價估算）", 9, C.dim, "bold");
  w.addSpacer(gap(4));
  list.forEach((m, i) => {
    const r = w.addStack();
    r.centerAlignContent();
    label(r, codexModelName(m.model), 10, i === 0 ? C.text : C.dim, i === 0 ? "bold" : undefined);
    r.addSpacer();
    label(r, codexMoney(m.cost.last30), 10, C.text, "bold");
    w.addSpacer(gap(big ? 5 : 3));
  });
  w.addSpacer();
  label(w, "訂閱制不按 token 計費，此為 API 等效估算", 8, C.dim);
}
function codexCalendarPage(w, d, family) {
  if (!hasCodex(d)) return oldData(w, "Codex 日曆", d, "還沒有 Codex 資料");
  header(w, d, "Codex 日曆");
  w.addSpacer(gap(6));
  const daily = (d.codex.daily_actual || {});
  const keys = Array.isArray(daily) ? daily.map(x => x[0]) : Object.keys(daily).sort();
  const valOf = k => Array.isArray(daily) ? ((daily.find(x => x[0] === k) || [0, 0])[1]) : (daily[k] || 0);
  const tail = keys.slice(-(family === "large" ? 14 : 7));
  if (family === "small") {
    const last = tail[tail.length - 1];
    label(w, "最近活躍日", 9, C.dim, "bold");
    label(w, last ? md(last) : "—", 24, C.cache, "round");
    w.addSpacer();
    label(w, last ? fmt(valOf(last)) + " tok" : "尚無資料", 10, C.text);
    return;
  }
  const maxV = Math.max(1, ...tail.map(valOf));
  const big = family === "large";
  label(w, "近 " + tail.length + " 天實際 Tokens", 9, C.dim, "bold");
  w.addSpacer(gap(8));
  const chart = w.addStack();
  chart.bottomAlignContent();
  chart.spacing = gap(big ? 4 : 6);
  const colW = Math.max(12, Math.floor((contentWidth() - (tail.length - 1) * gap(big ? 4 : 6)) / Math.max(1, tail.length)));
  tail.forEach((k, i) => {
    const v = valOf(k);
    const col = chart.addStack();
    col.layoutVertically();
    col.centerAlignContent();
    const h = Math.max(4, Math.round((v / maxV) * (big ? 96 : 56)));
    const pill = col.addStack();
    pill.size = new Size(colW, h);
    pill.cornerRadius = 3;
    pill.backgroundColor = i === tail.length - 1 ? C.actual : C.cache;
    col.addSpacer(3);
    if (!big || i % 2 === 0 || i === tail.length - 1) label(col, md(k), 7, C.dim);
    else label(col, " ", 7, C.dim);
  });
  w.addSpacer();
  label(w, "共 " + keys.length + " 天有 Codex 紀錄", 8, C.dim);
}
function codexInsightsPage(w, d, family) {
  if (!hasCodex(d)) return oldData(w, "Codex 洞察", d, "還沒有 Codex 資料");
  const t30 = (d.codex.tokens && d.codex.tokens.last30) || {};
  const inp = t30.input || 0, cached = t30.cached || 0, out = t30.output || 0, reas = t30.reasoning || 0;
  const hit = inp > 0 ? Math.round((cached / inp) * 100) : 0;
  const reasPct = out > 0 ? Math.round((reas / out) * 100) : 0;
  header(w, d, "Codex 洞察");
  w.addSpacer(gap(6));
  if (family === "small") {
    label(w, "快取命中率", 9, C.dim, "bold");
    label(w, hit + "%", 30, C.cache, "round");
    w.addSpacer();
    label(w, "推論佔輸出 " + reasPct + "%", 10, C.text);
    label(w, (t30.responses || 0) + " 次回覆", 9, C.dim);
    return;
  }
  const big = family === "large";
  const row = w.addStack();
  row.spacing = gap(8);
  [["快取命中率", hit + "%", C.cache], ["推論佔輸出", reasPct + "%", C.actual], ["回覆數", num(t30.responses || 0), C.good]]
    .slice(0, big ? 3 : 2).forEach(([k, v, col]) => {
      const c = row.addStack();
      c.layoutVertically();
      c.backgroundColor = C.card;
      c.cornerRadius = 10;
      c.setPadding(7, 9, 7, 9);
      label(c, k, 9, C.dim, "bold");
      label(c, v, big ? 20 : 18, col, "round");
    });
  w.addSpacer(gap(8));
  label(w, "30 天輸入 " + fmt(inp) + "（快取 " + fmt(cached) + "）", 10, C.text);
  label(w, "30 天輸出 " + fmt(out) + "（推論 " + fmt(reas) + "）", 10, C.dim);
  if (big) {
    w.addSpacer(gap(6));
    const models = (d.codex.models || []).filter(m => m.last30 && m.last30.responses > 0)
      .sort((a, b) => b.last30.responses - a.last30.responses).slice(0, 5);
    label(w, "主力模型回覆分佈", 9, C.dim, "bold");
    w.addSpacer(gap(3));
    models.forEach(m => {
      const r = w.addStack();
      label(r, codexModelName(m.model), 10, C.text);
      r.addSpacer();
      label(r, num(m.last30.responses) + " 次・" + codexSpeedText(m), 9, C.dim);
      w.addSpacer(gap(2));
    });
  }
  w.addSpacer();
  label(w, "近 30 天聚合統計", 8, C.dim);
}
function lockPage(w, d, family) {
  w.setPadding(0, 0, 0, 0);  // iOS draws no widget background on the lock screen
  w.url = "scriptable:///run/" + encodeURIComponent(MAIN_SCRIPT);
  const white = Color.white(), soft = new Color("#ffffff", 0.75);
  const five = hasCodex(d) ? codexLimit(d, "five_hour") : null, week = hasCodex(d) ? codexLimit(d, "weekly") : null;
  const cell = x => !x ? "—" : x.expired ? "重置" : x.percent + "%";
  if (family === "accessoryInline") {
    label(w, "Cx 5h " + cell(five) + "・週 " + cell(week), 12, white);
    return;
  }
  if (family === "accessoryCircular") {
    w.addAccessoryWidgetBackground = true;
    const r = w.addStack();
    r.addSpacer();
    addImg(r, monoRing(56, five && !five.expired ? five.percent : 0, five ? codexPct(five) : "—", "Codex"), 56, 56);
    r.addSpacer();
    return;
  }
  const cs = x => codexReset(x, "tiny");
  label(w, "Codex", 12, white, "bold");
  w.addSpacer(gap(2));
  label(w, "5h " + codexPct(five) + (cs(five) ? " " + cs(five) : "") + "・週 " + codexPct(week) + (cs(week) ? " " + cs(week) : ""), 11, white, "bold");
  if (hasCodex(d)) { w.addSpacer(gap(2)); label(w, "今天 " + fmt(d.codex.tokens.today.actual) + " tokens", 11, soft); }
}
function spokenSummary(d) {
  if (!hasCodex(d)) return "手機上還沒有 Codex 的資料。";
  const five = codexLimit(d, "five_hour"), week = codexLimit(d, "weekly");
  const say = (n, x) => x ? n + (x.expired ? "已重置" : "用了百分之" + x.percent + (codexReset(x) ? "，" + codexReset(x) : "")) : "";
  return "Codex：" + [say("5 小時", five), say("每週", week), "今天 " + fmt(d.codex.tokens.today.actual) + " token"].filter(Boolean).join("，") + "。";
}

// ---------- 紀錄：一個 Codex session 的接手資料 ----------
function recordURL(id) {
  return "scriptable:///run/" + encodeURIComponent(Script.name() || MAIN_SCRIPT) + "?session=" + encodeURIComponent(id);
}
function handoffPrompt(x, h) { return codexHandoffPrompt(x, h); }
async function readTranscriptText() {
  const p = fm.joinPath(fm.documentsDirectory(), "codex-transcripts.json");
  try {
    if (!fm.fileExists(p)) return null;
    await fm.downloadFileFromiCloud(p);
    return JSON.parse(fm.readString(p) || "null");
  } catch (e) { console.log("讀取 codex-transcripts.json 失敗：" + e); return null; }
}
function syncTextFlag() {
  try {
    if (SETTINGS.syncTranscript && !fm.fileExists(TEXT_FLAG_PATH)) fm.writeString(TEXT_FLAG_PATH, "on");
    else if (!SETTINGS.syncTranscript && fm.fileExists(TEXT_FLAG_PATH)) fm.remove(TEXT_FLAG_PATH);
  } catch (e) { console.log("同步對話文字開關失敗：" + e); }
}
async function recordView(data, id) {
  const cs = hasCodex(data) ? (data.codex.sessions || []).find(s => s.id === id) : null;
  if (!cs) { await info("找不到這個 session", "手機上的資料裡沒有它（可能太舊，或 Mac 還沒更新）。"); return; }
  const x = codexSession(cs);
  const textOn = SETTINGS.syncTranscript || !!data.transcript_text;
  const texts = textOn ? await readTranscriptText() : null;
  const entry = (texts && texts.sessions && texts.sessions[id]) || {};
  const msgs = Array.isArray(entry) ? entry : entry.messages || [], h = entry.handoff || null;
  const t = new UITable();
  t.showSeparators = true;
  const row = (title, sub, ht, fn) => {
    const r = new UITableRow();
    r.height = ht || (sub ? 60 : 44);
    const c = r.addText(title, sub);
    c.titleFont = Font.boldSystemFont(15);
    if (sub) c.subtitleFont = Font.systemFont(12);
    if (fn) { r.dismissOnSelect = false; r.onSelect = fn; }
    t.addRow(r);
  };
  const head = text => { const r = new UITableRow(); r.isHeader = true; r.addText(text); t.addRow(r); };
  head(x.title);
  row(mbText(x.mb) + "　無匯出大小上限", "最後活動 " + shortTime(x.at) + "・" + fmt(x.actual) + " tokens・" + x.responses + " 次回應", 60);
  row("複製接手提示", h ? "含最後的指示與回報，新 session 不靠 skill 也能接手" : "含原始紀錄位置；打開「同步對話文字」後會附上最後的指示", 60, async () => {
    Pasteboard.copy(handoffPrompt(x, h));
    await info("已複製", "到 Mac 開一個新的 Codex session 貼上即可。" + (h ? "" : "\n\n目前沒有對話備份，只帶得出紀錄位置。"));
  });
  row("複製 session id", x.id, 60, async () => { Pasteboard.copy(x.id); await info("已複製", x.id); });
  if (h && h.report) {
    head("最後的回報（" + shortTime(h.report.at + "Z") + "，點一下複製）");
    const r = new UITableRow();
    r.height = Math.min(520, 30 + Math.ceil(h.report.text.length / 36) * 16);
    r.addText(h.report.text).titleFont = Font.systemFont(13);
    r.dismissOnSelect = false;
    r.onSelect = async () => { Pasteboard.copy(h.report.text); await info("已複製回報", h.report.text.slice(0, 120)); };
    t.addRow(r);
  }
  head(msgs.length ? "最後 " + msgs.length + " 則對話（點一則複製）" : "對話文字");
  if (!msgs.length) row(textOn ? "Mac 還沒送來這個 session 的文字" : "沒有同步對話文字", textOn ? "Mac 每 5 分鐘更新一次，稍後再開" : "在設定頁打開「同步對話文字」後，Mac 下次更新就會送來最後幾則", 66);
  msgs.slice().reverse().forEach(m => {
    const r = new UITableRow();
    r.height = 34 + Math.min(12, Math.ceil(m.text.length / 38) + m.text.split("\n").length) * 16;
    const c = r.addText((m.role === "you" ? "你" : "Codex") + "・" + shortTime(m.at + "Z"), m.text);
    c.titleFont = Font.boldSystemFont(12);
    c.titleColor = m.role === "you" ? C.actual : C.cache;
    c.subtitleFont = Font.systemFont(13);
    r.onSelect = async () => { Pasteboard.copy(m.text); await info("已複製這則", m.text.slice(0, 120)); };
    r.dismissOnSelect = false;
    t.addRow(r);
  });
  await t.present(false);
}
async function pickRecord(data) {
  const list = hasCodex(data) ? (data.codex.sessions || []) : [];
  if (!list.length) { await info("沒有 session", "手機上的資料裡沒有最近的 Codex session。"); return; }
  const t = new UITable();
  t.showSeparators = true;
  list.forEach(s => {
    const x = codexSession(s), r = new UITableRow();
    r.height = 56;
    r.addText(x.title, mbText(x.mb) + "・" + shortTime(x.at)).subtitleColor = C.dim;
    r.dismissOnSelect = false;
    r.onSelect = () => recordView(data, x.id);
    t.addRow(r);
  });
  await t.present(false);
}

// ---------- 通知與版本檢查（每次腳本執行時順便做；任何一項失敗都不影響小工具） ----------
async function notify(id, title, body, opts) {
  const n = new Notification();
  n.identifier = id;
  n.title = title;
  n.body = body;
  n.threadIdentifier = "codex-usage";
  n.sound = (opts && opts.sound) || "default";
  if (opts && opts.at) n.setTriggerDate(opts.at);
  await n.schedule();
}
async function sideEffects(d) {
  const now = new Date();
  if (hasCodex(d) && d.codex.limits) {
    for (const [key, id, name] of [["five_hour", "5h", "5 小時"], ["weekly", "week", "每週"]]) {
      const x = d.codex.limits[key];
      try {
        if (SETTINGS.notifyReset && x && x.resets && new Date(x.resets) > now && x.percent > 0 && !x.expired) {
          await notify("codex-reset-" + id, "Codex " + name + "額度回滿了", "剛重置，可以繼續放心用。", { at: new Date(x.resets), sound: "complete" });
        } else await Notification.removePending(["codex-reset-" + id]);
      } catch (e) { console.log("排定 Codex 重置通知失敗：" + e); }
    }
    const f5 = d.codex.limits.five_hour;
    if (SETTINGS.notifyHigh && f5 && !f5.expired && f5.percent >= SETTINGS.highAt && MEMO.cxHighFor !== f5.resets) {
      try {
        await notify("codex-high", "Codex 5 小時額度用了 " + f5.percent + "%", codexReset(codexLimit(d, "five_hour")) + "。", {});
        MEMO.cxHighFor = f5.resets;
      } catch (e) { console.log("Codex 高用量通知失敗：" + e); }
    }
  }
  syncTextFlag();
  if (SETTINGS.checkUpdates && (!MEMO.checkedAt || Date.now() - MEMO.checkedAt > 12 * 3600 * 1000)) await checkUpdate();
  writeJSON(STATE_PATH, MEMO);
}
function hasUpdate() { return SETTINGS.checkUpdates && newer(MEMO.latest, VERSION); }
// Replace this script with the newest one from GitHub (only when you tap it in the settings page).
async function selfUpdate() {
  // Cache-busting query + no-cache header: raw.githubusercontent.com may serve an older copy for a few minutes.
  const r = new Request("https://raw.githubusercontent.com/" + REPO + "/main/ios/" + encodeURIComponent(MAIN_SCRIPT + ".js") + "?t=" + Date.now());
  r.timeoutInterval = 20;
  r.headers = { "Cache-Control": "no-cache" };
  const code = await r.loadString();
  const m = code.match(/const VERSION = "([^"]+)"/);
  if (!code.includes("Script.setWidget") || !m) throw new Error("下載的內容不像這個小工具");
  // Write the main script and every page copy ("<name>・<頁名>"), so the phone does not wait for the Mac to rewrite them.
  const dir = fm.documentsDirectory();
  fm.writeString(fm.joinPath(dir, MAIN_SCRIPT + ".js"), code);
  let copies = 0;
  for (const f of fm.listContents(dir)) {
    if (f.startsWith(MAIN_SCRIPT + "・") && f.endsWith(".js")) { fm.writeString(fm.joinPath(dir, f), code); copies++; }
  }
  return { version: m[1], copies };
}
async function forceUpdate() {
  try {
    const res = await selfUpdate();
    MEMO.latest = res.version; MEMO.checkedAt = Date.now(); writeJSON(STATE_PATH, MEMO);
    const stale = newer(VERSION, res.version) ? "\n注意：GitHub 上的腳本（" + res.version + "）比目前的（" + VERSION + "）舊。" : "";
    await info("已寫入 " + res.version, "含 " + res.copies + " 個頁面副本。請關掉 Scriptable 後重新執行，小工具要重新選一次腳本才會換新。" + stale);
  } catch (e) { await info("更新失敗", String(e)); }
}

// ---------- App 裡的設定頁 ----------
async function settingsPage(data) {
  const t = new UITable();
  t.showSeparators = true;
  const save = () => writeJSON(SETTINGS_PATH, SETTINGS);
  const header = text => { const r = new UITableRow(); r.isHeader = true; r.addText(text); t.addRow(r); };
  const action = (title, sub, fn) => {
    const r = new UITableRow();
    r.height = sub ? 60 : 44;
    r.addText(title, sub);
    r.dismissOnSelect = false;
    r.onSelect = async () => { await fn(); render(); };
    t.addRow(r);
  };
  const toggle = (key, title, sub) => action((SETTINGS[key] ? "☑︎  " : "☐  ") + title, sub, () => { SETTINGS[key] = !SETTINGS[key]; save(); });
  const preview = async (page, fam) => {
    BIG = fam === "large";
    const w = build(page, data, fam);
    if (fam === "accessoryRectangular") await w.presentAccessoryRectangular();
    else if (fam === "accessoryCircular") await w.presentAccessoryCircular();
    else if (fam === "small") await w.presentSmall();
    else if (fam === "medium") await w.presentMedium();
    else await w.presentLarge();
  };
  const sizeRow = (name, page) => {
    const r = new UITableRow();
    r.height = 48;
    r.addText(name).widthWeight = 40;
    [["小", "small"], ["中", "medium"], ["大", "large"]].forEach(([lab, fam]) => {
      const b = r.addButton(lab);
      b.widthWeight = 20;
      b.centerAligned();
      b.onTap = async () => { await preview(page, fam); render(); };
    });
    t.addRow(r);
  };
  function render() {
    t.removeAllRows();
    header("預覽（點小／中／大）");
    PAGES.forEach(([name, page]) => sizeRow(name, page));
    action("鎖定畫面・長方形", null, () => preview(codexPage, "accessoryRectangular"));
    action("鎖定畫面・圓形", null, () => preview(codexPage, "accessoryCircular"));
    header("Codex");
    action("Codex 各模型明細", "5 小時／每週額度、各模型 tokens、速度與 API 估價", () => codexDetail(data));
    action("取回某個 session 的紀錄", "選一個最近的 Codex session，複製接手提示", () => pickRecord(data));
    header("通知");
    toggle("notifyReset", "額度重置時通知", "5 小時與每週額度回滿的那一刻");
    toggle("notifyHigh", "5 小時額度用到 " + SETTINGS.highAt + "% 時通知", "每個 5 小時區段最多一次");
    action("　門檻：" + SETTINGS.highAt + "%（點一下切換 70／80／90）", null, () => { SETTINGS.highAt = SETTINGS.highAt >= 90 ? 70 : SETTINGS.highAt + 10; save(); });
    header("外觀與資料");
    action("主題：" + ({ default: "預設", warm: "暖色", night: "夜間" }[SETTINGS.theme] || SETTINGS.theme) + "（點一下切換）", null, () => {
      SETTINGS.theme = SETTINGS.theme === "default" ? "warm" : SETTINGS.theme === "warm" ? "night" : "default"; save(); });
    toggle("transparent", "透明背景", "iOS 27.2 以上");
    toggle("refreshButton", "點標題列就地重畫", "iOS 17 以上");
    toggle("syncTranscript", "同步對話文字", "讓 Mac 把最近 8 個 Codex session 的最後幾則對話放進 iCloud");
    header("版本");
    toggle("checkUpdates", "自動檢查新版", "每 12 小時一次");
    action("目前版本 " + VERSION + (hasUpdate() ? "；有新版 " + MEMO.latest + "，點一下更新" : ""), null, async () => {
      if (!hasUpdate()) { await checkUpdate(); writeJSON(STATE_PATH, MEMO); return; }
      await forceUpdate();
    });
    action("強制更新（重新下載最新腳本）", "不看版本號，直接從 GitHub 覆蓋這個腳本與所有頁面副本", forceUpdate);
  }
  render();
  await t.present(true);
}

// ---------- 主程式 ----------
const PAGES = [
  ["分析", codexAnalysisPage],
  ["總覽", codexOverviewPage],
  ["額度", codexLimitsPage],
  ["速度", codexSpeedPage],
  ["費用", codexCostPage],
  ["日曆", codexCalendarPage],
  ["洞察", codexInsightsPage],
  ["紀錄", codexRecordsPage],
];
// Page copies made by the Mac are named "Codex Token 用量・<頁名>", so they pick their page from their own name.
function pageFromName() {
  const n = String(Script.name() || "");
  const i = n.lastIndexOf("・");
  return i >= 0 ? n.slice(i + 1) : "";
}
function pickPage(param) {
  const p = String(param || "").replace(/\s+/g, "").toLowerCase();
  if (p.includes("分析") || p.includes("analy")) return codexAnalysisPage;
  if (p.includes("總覽") || p.includes("overview")) return codexOverviewPage;
  if (p.includes("額度") || p.includes("limit")) return codexLimitsPage;
  if (p.includes("速度") || p.includes("speed") || p.includes("tok")) return codexSpeedPage;
  if (p.includes("費用") || p.includes("cost") || p.includes("price")) return codexCostPage;
  if (p.includes("日曆") || p.includes("calendar") || p.includes("cal")) return codexCalendarPage;
  if (p.includes("洞察") || p.includes("insight")) return codexInsightsPage;
  if (p.includes("紀錄") || p.includes("record") || p.includes("session")) return codexRecordsPage;
  return codexPage;
}
function newWidget() {
  const w = new ListWidget();
  w.setPadding(12, 14, 12, 14);
  w.refreshAfterDate = nextRefresh(null);
  return w;
}
// iCloud may hand back nothing while the Mac is rewriting the file, so fall back to the last good copy on the phone.
async function loadData() {
  const local = FileManager.local();
  const cache = local.joinPath(local.cacheDirectory(), "codex-usage-last-good.json");
  try {
    if (fm.fileExists(path)) {
      await fm.downloadFileFromiCloud(path);
      const d = JSON.parse(fm.readString(path) || "null");
      if (d && d.codex) {
        local.writeString(cache, JSON.stringify(d));
        return d;
      }
    }
  } catch (e) {
    console.log("讀取 codex-usage.json 失敗：" + e);
  }
  if (local.fileExists(cache)) {
    try { return JSON.parse(local.readString(cache)); } catch (e) {}
  }
  return null;
}
// Refresh in 5 minutes, or 30 s after the next Codex limit resets if that comes sooner.
function nextRefresh(data) {
  const stale = data && data.generated && Date.now() - new Date(data.generated).getTime() > 10 * 60 * 1000;
  let t = Date.now() + (stale ? 2 : 5) * 60 * 1000;
  const lim = (data && data.codex && data.codex.limits) || {};
  ["five_hour", "weekly"].forEach(k => {
    const r = lim[k] && lim[k].resets ? new Date(lim[k].resets).getTime() + 30000 : 0;
    if (r > Date.now() && r < t) t = r;
  });
  return new Date(t);
}

function build(page, data, family) {
  XL = family === "extraLarge";
  if (family === "extraLarge" || family === "extraLargePortrait") family = "large";
  BIG = family === "large";
  const ww = widgetWidths(), padLarge = family === "large" && Device.isPad && Device.isPad();
  const fit = family === "small" ? ww[0] / 158
    : Math.min(ww[1] / 338, family === "large" ? (padLarge ? ww[1] : ww[1] * 1.047) / 354 : ww[0] / 158);
  FONT_K = String(family).startsWith("accessory") ? 1 : Math.max(0.72, Math.min(1, fit));
  SPACE_K = String(family).startsWith("accessory") ? 1 : Math.max(0.5, Math.min(1, fit) ** 2);
  const w = newWidget();
  if (!String(family).startsWith("accessory")) {
    if (!applyTheme(w)) w.backgroundColor = C.bg;
  }
  w.refreshAfterDate = nextRefresh(data);
  if (!data) {
    header(w, null, "Codex");
    w.addSpacer(gap(8));
    label(w, "暫時讀不到 Codex 資料", 13, C.text, "bold");
    label(w, "iCloud 可能還在同步，稍後會自動重試；Mac 上沒有 ~/.codex/sessions 時也不會有資料。", 10, C.dim).lineLimit = 3;
    w.addSpacer();
  } else if (String(family).startsWith("accessory")) {
    lockPage(w, data, family);
  } else {
    page(w, data, family);
    if (hasUpdate() && family !== "small") {
      w.addSpacer(gap(2));
      const u = w.addStack();
      u.addSpacer();
      sym(u, "arrow.down.circle.fill", 9, C.cache, "↓");
      u.addSpacer(gap(3));
      label(u, "有新版 " + MEMO.latest + "，在 Scriptable 執行腳本即可更新", 8, C.cache);
    }
  }
  return w;
}

const data = await loadData();
if (config.runsInWidget) {
  Script.setWidget(build(pickPage(args.widgetParameter || pageFromName()), data, config.widgetFamily || "large"));
  try { await sideEffects(data); } catch (e) { console.log(e); }
} else if (!config.runsInApp) {
  Script.setShortcutOutput(spokenSummary(data));
  if (config.runsWithSiri) Speech.speak(spokenSummary(data));
  try { await sideEffects(data); } catch (e) { console.log(e); }
} else {
  try { await sideEffects(data); } catch (e) { console.log(e); }
  const q = (args.queryParameters || {}).session;
  if (q) await recordView(data, q);
  else await settingsPage(data);
}
Script.complete();
