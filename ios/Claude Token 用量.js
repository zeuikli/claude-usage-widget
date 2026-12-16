// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-brown; icon-glyph: chart-bar;
// Claude token 用量小工具。資料來自 Mac 上 ~/.claude/token-usage/export_usage.py
// 寫到 iCloud Drive 的 claude-usage.json（Mac 每 5 分鐘更新一次）。
// 頁面：在「編輯小工具」的 Script 選「Claude Token 用量」或「Claude Token 用量・<頁名>」（趣味、更多、狀態、寵物、額度、日曆、洞察、速度、費用、Codex）。

const fm = FileManager.iCloud();
const path = fm.joinPath(fm.documentsDirectory(), "claude-usage.json");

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

// ---------- 設定（存在 iCloud 的 Scriptable 資料夾，App 與小工具共用；在 App 裡執行腳本即可修改） ----------
const VERSION = "2026.12.16.5";
const REPO = "zeuikli/claude-usage-widget";
const SETTINGS_PATH = fm.joinPath(fm.documentsDirectory(), "claude-usage-settings.json");
const STATE_PATH = fm.joinPath(fm.documentsDirectory(), "claude-usage-state.json");
const DEFAULTS = {
  notifyReset: true,       // 5 小時／每週額度重置時推播
  notifyHigh: true,        // 5 小時額度超過門檻時推播
  highAt: 80,              // 門檻（%）
  notifyWaiting: true,     // 有 session 等你回應時推播
  transparent: false,      // 透明背景（iOS 27.2 以上）
  theme: "default",        // default | warm | night
  weeklyReminder: false,   // 每週額度超過門檻時建一則提醒事項
  calendarReset: false,    // 每週額度重置時間寫進行事曆
  checkUpdates: true,      // 每 12 小時查一次 GitHub 有沒有新版
  refreshButton: true,     // 點標題列就地重畫（iOS 17 以上）
  planUSD: 100,            // 費用頁比較用的訂閱月費（美元）
  notifySize: true,        // session 紀錄接近／超過 200 MB 時推播（該開新 session）
  syncTranscript: false,   // 讓 Mac 把各 session 最後幾則對話文字放進 iCloud（「紀錄」頁點進去可讀）
};
function readJSON(p) {
  try { return fm.fileExists(p) ? JSON.parse(fm.readString(p)) || {} : {}; } catch (e) { return {}; }
}
function writeJSON(p, v) { try { fm.writeString(p, JSON.stringify(v)); } catch (e) { console.log("寫入失敗：" + e); } }
const SETTINGS = Object.assign({}, DEFAULTS, readJSON(SETTINGS_PATH));
const MEMO = readJSON(STATE_PATH);    // what has already been notified / created, and the update check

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

// ---------- 狀態 ----------
const STATE = {
  question: ["等你回答", C.warn],
  approval: ["可能等核可", C.warn],
  decide: ["等你決定", C.warn],
  unread: ["有新回覆", C.cache],
  running: ["執行中", C.good],
};
const STATE_ICON = { question: "questionmark.circle.fill", approval: "hand.raised.fill", decide: "exclamationmark.circle.fill",
                     unread: "envelope.badge.fill", running: "bolt.fill" };
function counts(d) {
  const live = d.live || [];
  return {
    waiting: live.filter(x => ["question", "approval", "decide"].includes(x.state)).length,
    unread: live.filter(x => x.state === "unread").length,
    // A session whose turn ended (e.g. new reply) but still has background tasks running counts as running too.
    running: live.filter(x => x.state === "running" || x.bg > 0).length,
    // Background tasks (Bash commands, sub-agents, Workflows) still running, summed over all sessions.
    bgTasks: live.reduce((n, x) => n + (x.bg || 0), 0),
    bgSessions: live.filter(x => x.bg > 0).length,
    bgKinds: live.reduce((k, x) => { Object.entries(x.bg_kinds || {}).forEach(([t, n]) => { k[t] = (k[t] || 0) + n; }); return k; }, {}),
  };
}
const BG_KIND = { workflow: "流程", agent: "子代理", bash: "指令" };
// Sub-agents running right now: background sub-agents plus the unfinished agents of running Workflows.
function agentsRunning(d) {
  return (d.bg_tasks || []).reduce((n, t) => n + (t.kind === "agent" ? 1 : t.agents_total ? Math.max(0, t.agents_total - t.agents_done) : 0), 0);
}
function agentText(d) {
  const a = d.agents;
  if (!a) return "";
  return "代理：在跑 " + agentsRunning(d) + "・今天 " + num(a.today) + "・30 天 " + num(a.d30);
}
// 「2 小時 5 分」 from minutes.
function minText(m) {
  m = Math.round(m || 0);
  if (m >= 2880) return Math.floor(m / 1440) + " 天" + (Math.floor(m % 1440 / 60) ? " " + Math.floor(m % 1440 / 60) + " 小時" : "");
  return m < 60 ? m + " 分" : Math.floor(m / 60) + " 小時" + (m % 60 ? " " + (m % 60) + " 分" : "");
}
// 「流程 1・子代理 2」: what kind of background tasks are running (older exports have no bg_kinds: empty).
function bgKindText(kinds) {
  return ["workflow", "agent", "bash"].filter(t => kinds && kinds[t] > 0).map(t => BG_KIND[t] + " " + kinds[t]).join("・");
}
function sessionCard(w, x, width, withAsk) {
  const st = STATE[x.state] || [x.state, C.dim];
  const c = w.addStack();
  c.backgroundColor = C.card;
  c.cornerRadius = S(8, 10);
  if (BIG) c.setPadding(8, 10, 8, 10); else c.setPadding(5, 8, 5, 8);
  c.size = new Size(width, 0);
  c.layoutVertically();
  // Tap a row (medium/large) to open that session through Remote Control in the Claude app.
  if (x.bridge && /^session_[A-Za-z0-9]+$/.test(x.bridge)) c.url = "https://claude.ai/code/" + x.bridge;
  const r = c.addStack();
  r.centerAlignContent();
  sym(r, STATE_ICON[x.state] || "circle.fill", S(10, 12), st[1], "●");
  r.addSpacer(gap(S(5, 7)));
  // A long title gives way (slight shrink, then …) so the state on the right always shows.
  label(r, x.title, S(11, 13), C.text).minimumScaleFactor = 0.85;
  r.addSpacer();
  label(r, st[0], S(10, 12), st[1], "bold");
  if (x.bg > 0) {
    r.addSpacer(gap(S(4, 6)));
    sym(r, STATE_ICON.running, S(9, 11), C.good, "⚡");
    label(r, "背景 " + x.bg, S(9, 11), C.good, "bold");
  }
  // Large: which kinds of background tasks this session is waiting on.
  if (BIG && x.bg > 0 && bgKindText(x.bg_kinds)) label(c, "背景工作：" + bgKindText(x.bg_kinds), S(9, 11), C.good);
  if (withAsk && x.ask) { if (BIG) c.addSpacer(gap(2)); label(c, x.ask, S(9, 11), C.dim); }
}

function drawPet(mood, remoteOn, S) {
  const dc = new DrawContext();
  dc.size = new Size(S, S);
  dc.opaque = false;
  dc.respectScreenScale = true;
  const k = S / 100;
  const R = (x, y, w, h) => new Rect(x * k, y * k, w * k, h * k);
  const P = (x, y) => new Point(x * k, y * k);
  const body = new Color("#d97757"), dark = new Color("#3b2a22"), cheek = new Color("#f2a594");
  const bob = mood === "call" ? -4 : mood === "sleep" || mood === "sleepy" ? 3 : 0;

  // Antenna (the Remote Control): green with signal arcs when on, grey when off.
  dc.setStrokeColor(dark);
  dc.setLineWidth(2 * k);
  const ant = new Path();
  ant.move(P(50, 30 + bob));
  ant.addQuadCurve(P(56, 12 + bob), P(46, 20 + bob));
  dc.addPath(ant);
  dc.strokePath();
  dc.setFillColor(remoteOn ? new Color("#5fa55a") : new Color("#9a9893"));
  dc.fillEllipse(R(52, 6 + bob, 9, 9));
  if (remoteOn) {
    dc.setStrokeColor(new Color("#5fa55a"));
    dc.setLineWidth(1.6 * k);
    [7, 12].forEach(r => {
      const a = new Path();
      a.move(P(56.5 + r * 0.7, 10.5 + bob - r * 0.7));
      a.addQuadCurve(P(56.5 + r * 0.7, 10.5 + bob + r * 0.7), P(56.5 + r * 1.25, 10.5 + bob));
      dc.addPath(a);
      dc.strokePath();
    });
  }

  // Feet, arms, body.
  dc.setFillColor(body);
  dc.fillEllipse(R(30, 84, 14, 9));
  dc.fillEllipse(R(56, 84, 14, 9));
  if (mood === "call") dc.fillEllipse(R(77, 34 + bob, 12, 20));   // waving arm up
  else dc.fillEllipse(R(78, 56 + bob, 12, 16));
  dc.fillEllipse(R(10, 56 + bob, 12, 16));
  dc.fillEllipse(R(16, 28 + bob, 68, 60));

  // Eyes.
  dc.setFillColor(dark);
  dc.setStrokeColor(dark);
  dc.setLineWidth(2.4 * k);
  const eyeY = 50 + bob;
  if (mood === "sleep" || mood === "sleepy") {
    [36, 58].forEach(x => {
      const e = new Path();
      e.move(P(x, eyeY));
      e.addQuadCurve(P(x + 8, eyeY), P(x + 4, eyeY + 4));
      dc.addPath(e);
      dc.strokePath();
    });
  } else if (mood === "happy" || mood === "chill") {
    [36, 58].forEach(x => {
      const e = new Path();
      e.move(P(x, eyeY + 2));
      e.addQuadCurve(P(x + 8, eyeY + 2), P(x + 4, eyeY - 4));
      dc.addPath(e);
      dc.strokePath();
    });
  } else {
    const big = mood === "call" ? 11 : 9;
    [40, 62].forEach(x => {
      dc.setFillColor(dark);
      dc.fillEllipse(R(x - big / 2, eyeY - big / 2, big, big));
      dc.setFillColor(Color.white());
      dc.fillEllipse(R(x - big / 2 + 2, eyeY - big / 2 + 1.5, big / 3, big / 3));
    });
  }
  // Cheeks and mouth.
  dc.setFillColor(cheek);
  dc.fillEllipse(R(26, 57 + bob, 10, 6));
  dc.fillEllipse(R(66, 57 + bob, 10, 6));
  dc.setFillColor(dark);
  if (mood === "call") dc.fillEllipse(R(47, 60 + bob, 7, 7));
  else if (mood === "sleep" || mood === "sleepy") dc.fillEllipse(R(48, 62 + bob, 5, 3));
  else {
    const m = new Path();
    m.move(P(46, 61 + bob));
    m.addQuadCurve(P(56, 61 + bob), P(51, 66 + bob));
    dc.setLineWidth(2 * k);
    dc.addPath(m);
    dc.strokePath();
  }

  // Extras by mood.
  dc.setFont(Font.boldSystemFont(14 * k));
  if (mood === "call") {
    dc.setFillColor(new Color("#e0a050"));
    dc.fillEllipse(R(2, 8, 22, 22));
    dc.setTextColor(Color.white());
    dc.drawText("!", P(10, 9.5));
  } else if (mood === "sleep" || mood === "sleepy") {
    dc.setTextColor(new Color("#6a9bcc"));
    dc.setFont(Font.boldSystemFont(11 * k));
    dc.drawText("Z", P(74, 18));
    dc.setFont(Font.boldSystemFont(8 * k));
    dc.drawText("z", P(84, 10));
  } else if (mood === "work") {
    dc.setFillColor(new Color("#6a9bcc"));
    const drop = new Path();
    drop.move(P(80, 30));
    drop.addQuadCurve(P(80, 42), P(74, 40));
    drop.addQuadCurve(P(80, 30), P(86, 40));
    dc.addPath(drop);
    dc.fillPath();
  } else if (mood === "happy") {
    dc.setTextColor(new Color("#e0a050"));
    dc.setFont(Font.boldSystemFont(12 * k));
    dc.drawText("✦", P(4, 22));
    dc.drawText("✦", P(84, 24));
  }
  return dc.getImage();
}

// ---------- 頁面 ----------
function usagePage(w, d, family) {
  const L = d.last30, P = d.prev30;
  const cacheShare = L.total ? Math.round(L.cache / L.total * 1000) / 10 : 0;
  if (family === "small") {
    header(w, d, "Claude");
    w.addSpacer(gap(6));
    label(w, "近 30 天實際使用", 10, C.actual, "bold");
    label(w, fmt(L.actual), 26, C.text, "round");
    label(w, "快取 " + fmt(L.cache) + "・今天 " + fmt(d.today.actual), 9, C.dim);
    w.addSpacer();
    addImg(w, bars(d.daily.map(x => x.actual), C.actual, smallWidth(), 22), smallWidth(), 22);
    const five = mainLimits(d)[0];
    if (five) {
      w.addSpacer(gap(6));
      const r = w.addStack();
      r.centerAlignContent();
      label(r, five.label + " ", 9, C.dim);
      label(r, limitPct(five) + "%", 9, limitColor(limitPct(five)), "bold");
      r.addSpacer(gap(5));
      addImg(r, progress(Math.max(24, Math.min(80, smallWidth() - 66)), limitPct(five), limitColor(limitPct(five)), 5), Math.max(24, Math.min(80, smallWidth() - 66)), 5);
    }
    return;
  }
  const cw = contentWidth();
  header(w, d, "Claude 用量");
  w.addSpacer(gap(6));
  tiles(w, [
    ["近 30 天實際", fmt(L.actual), "前 30 天 " + change(L.actual, P.actual), C.actual],
    ["快取", fmt(L.cache), "占全部 " + cacheShare + "%", C.cache],
    ["今天", fmt(d.today.actual), "快取 " + fmt(d.today.cache), C.actual],
  ], cw);
  if (family === "medium") {
    w.addSpacer(gap(6));
    // iPad mini's medium is only 120 pt tall: the three numbers and the limits line, no chart.
    if (!shortMedium()) dailyChart(w, d, "actual", C.actual, cw, hasCodex(d) ? 14 : 26);
    w.addSpacer(gap(3));
    limitsLine(w, d, 10);
    if (hasCodex(d) && !shortMedium()) {
      w.addSpacer(gap(2));
      label(w, "Codex 今日 " + fmt(d.codex.tokens.today.actual) + "・30 天 " + fmt(d.codex.tokens.last30.actual) + " tokens", 10, C.cache);
    }
    w.addSpacer();
    return;
  }
  const cxd = hasCodex(d) && (d.codex.daily_actual || []).length ? d.codex.daily_actual : null;
  w.addSpacer(gap(cxd ? 10 : 16));
  label(w, "每日實際使用", 12, C.dim, "bold");
  w.addSpacer(gap(6));
  dailyChart(w, d, "actual", C.actual, cw, cxd ? (shortLarge() ? 30 : 40) : shortLarge() ? 72 : 92);
  if (cxd) {
    // Codex's own daily tokens (input minus cache, plus output): a second series under Claude's.
    w.addSpacer(gap(6));
    label(w, "Codex 每日 tokens", 12, C.cache, "bold");
    w.addSpacer(gap(4));
    addImg(w, bars(cxd.map(x => x[1]), C.cache, cw, shortLarge() ? 24 : 34), cw, shortLarge() ? 24 : 34);
  }
  w.addSpacer();
  mainLimits(d).forEach((x, i) => { if (i) w.addSpacer(gap(12)); limitRow(w, x, cw); });
}

function funPage(w, d, family) {
  if (!d.hours || !d.busiest) return oldData(w, "Claude 趣味", d);
  const vals = d.hours.map(x => x[0]);
  const peak = vals.indexOf(Math.max(...vals));
  const days = ["一", "二", "三", "四", "五", "六", "日"];
  const wk = d.weekdays || [];
  const topDay = wk.indexOf(Math.max(...wk));
  const saved = d.cost_nocache_usd ? Math.round((1 - d.cost_usd / d.cost_nocache_usd) * 100) : 0;
  if (family === "small") {
    header(w, d, "趣味");
    w.addSpacer(gap(6));
    label(w, "連續使用", 10, C.actual, "bold");
    label(w, d.streak + " 天", 26, C.text, "round");
    label(w, "30 天裡用了 " + d.active_days + " 天", 9, C.dim);
    w.addSpacer();
    const r = w.addStack();
    r.centerAlignContent();
    label(r, "快取省下 ", 10, C.dim);
    label(r, saved + "%", 13, C.cache, "round");
    w.addSpacer(gap(4));
    addImg(w, bars(vals, C.cache, smallWidth(), 18, peak), smallWidth(), 18);
    return;
  }
  const cw = contentWidth();
  header(w, d, "Claude 趣味統計");
  w.addSpacer(gap(6));
  tiles(w, [
    ["連續使用", d.streak + " 天", "30 天中 " + d.active_days + " 天", C.actual],
    ["最常用的時段", peak + " 點", "最常在週" + days[topDay], C.actual],
    ["快取省下", saved + "%", "約省 " + usd((d.cost_nocache_usd || 0) - (d.cost_usd || 0)), C.cache],
  ], cw);
  w.addSpacer(gap(family === "large" ? 16 : 6));
  if (family === "large") { label(w, "一天裡各時段的回覆數", 12, C.dim, "bold"); w.addSpacer(gap(6)); }
  // The hour chart gives up height first on a short large widget (iPad).
  hourChart(w, d, cw, family === "large" ? (shortLarge() ? 24 : 46) : shortMedium() ? 14 : 28);
  if (family === "medium") { w.addSpacer(); return; }

  w.addSpacer();
  const app = d.apps || {}, appTotal = (app.Desktop || 0) + (app.CLI || 0);
  const tw = Math.floor((cw - 8) / 2);
  const g1 = w.addStack(); g1.spacing = 8;
  tile(g1, "最忙的一天", md(d.busiest.date), "實際 " + fmt(d.busiest.actual), C.actual, tw, 20);
  tile(g1, "最長的一次回覆", fmt((d.longest_reply || [0])[0]) + " token", "一次寫出的量", C.actual, tw, 20);
  w.addSpacer(gap(shortLarge() ? 5 : 8));
  const g2 = w.addStack(); g2.spacing = 8;
  const top = (d.projects || [])[0];
  tile(g2, "最常待的專案", top ? top[0] : "—", top ? num(top[2]) + " 次回覆" : "", C.cache, tw, 17);
  tile(g2, "Desktop／CLI", appTotal ? Math.round((app.Desktop || 0) / appTotal * 100) + "%／" + Math.round((app.CLI || 0) / appTotal * 100) + "%" : "—",
    "占實際使用", C.cache, tw, 20);
}

const TOOL_NAMES = {
  Bash: "終端機指令", Read: "讀檔", Edit: "改檔", Write: "寫新檔", Grep: "搜尋程式碼", Glob: "找檔案",
  control: "操作模擬器", Monitor: "盯著背景工作", Agent: "派出子代理", SubagentHandback: "子代理交回",
  WebSearch: "上網搜尋", WebFetch: "讀網頁", ToolSearch: "找工具", TaskStop: "停止背景工作",
  Artifact: "發布頁面", Skill: "叫用技能", advisor: "請教顧問",
  Workflow: "多代理流程", SendMessage: "傳訊息給代理", AskUserQuestion: "問你問題", ReadNotifications: "讀通知",
};
function morePage(w, d, family) {
  if (!d.tools) return oldData(w, "Claude 花絮", d);
  const L = d.last30;
  const vals = (d.hours || []).map(x => x[0]);
  const allR = vals.reduce((a, b) => a + b, 0) || 1;
  const night = Math.round(vals.slice(0, 6).reduce((a, b) => a + b, 0) / allR * 100);
  const wk = d.weekdays || [];
  const weekend = Math.round(((wk[5] || 0) + (wk[6] || 0)) / allR * 100);
  const perDay = Math.round(d.tool_calls / Math.max(1, d.active_days));
  const subShare = Math.round(d.subagent_replies / allR * 100);
  const tools = d.tools.map(([n, c]) => [TOOL_NAMES[n] || n, c]);
  if (family === "small") {
    header(w, d, "花絮");
    w.addSpacer(gap(6));
    label(w, "動手次數", 10, C.actual, "bold");
    label(w, fmt(d.tool_calls), 26, C.text, "round");
    label(w, "每天約 " + num(perDay) + " 次", 9, C.dim);
    w.addSpacer();
    label(w, "最常：" + tools[0][0] + " " + fmt(tools[0][1]), 10, C.text);
    w.addSpacer(gap(2));
    const r = w.addStack();
    r.centerAlignContent();
    label(r, "夜貓指數 ", 10, C.dim);
    label(r, night + "%", 13, C.cache, "round");
    return;
  }
  const cw = contentWidth();
  header(w, d, "Claude 花絮");
  w.addSpacer(gap(6));
  tiles(w, [
    ["動手次數", fmt(d.tool_calls), "每天約 " + num(perDay) + " 次", C.actual],
    ["對話", d.sessions + " 個", "子代理占 " + subShare + "%", C.actual],
    ["夜貓指數", night + "%", "凌晨 0–5 點", C.cache],
  ], cw);
  w.addSpacer(gap(family === "large" ? 16 : 7));
  if (family === "large") { label(w, "最常用的工具", 12, C.dim, "bold"); w.addSpacer(gap(6)); }
  const n = family === "large" ? (shortLarge() ? 3 : 4) : shortMedium() ? 1 : 3, rh = family === "large" ? 22 : 15;
  addImg(w, rankBars(tools.slice(0, n), cw, rh, family === "large" ? 96 : 84, fmt, family === "large" ? 12 : 10), cw, rh * n);
  if (family === "medium") { w.addSpacer(); return; }

  w.addSpacer();
  const tw = Math.floor((cw - 8) / 2);
  const ls = d.longest_session || [0, "", ""];
  const books = L.output / 100000;
  const g = w.addStack(); g.spacing = 8;
  tile(g, "最長的對話", num(ls[0]) + " 次回覆", (ls[1] || "") + (ls[2] ? "・" + md(ls[2]) : ""), C.actual, tw, 20);
  tile(g, "30 天寫出", (books >= 10 ? Math.round(books) : books.toFixed(1)) + " 本書", "一本 10 萬字粗估", C.cache, tw, 20);
}

function statusPage(w, d, family) {
  w.url = "claude://";  // tap outside a session row: open the Claude app
  if (!d.live) return oldData(w, "Claude 狀態", d);
  const c = counts(d), live = d.live;
  if (family === "small") {
    header(w, d, "狀態");
    w.addSpacer(gap(8));
    const r = w.addStack();
    [["等你", c.waiting, c.waiting ? C.warn : C.dim], ["新回覆", c.unread, C.cache],
     [c.bgTasks ? "執行・背景 " + c.bgTasks : "執行中", c.running, C.good]].forEach(([t, n, col], i) => {
      if (i) r.addSpacer();
      const s = r.addStack();
      s.layoutVertically();
      label(s, String(n), 26, col, "round");
      label(s, t, 9, C.dim, "bold");
    });
    w.addSpacer();
    heartbeatLine(w, d, 10, true);
    w.addSpacer(gap(3));
    const five = mainLimits(d)[0];
    if (five) label(w, five.label + " " + limitPct(five) + "%・" + resetText(five, true), 9, C.dim);
    return;
  }
  const cw = contentWidth(), big = family === "large";
  header(w, d, "Claude 工作狀態");
  w.addSpacer(gap(6));
  tiles(w, [
    // Medium has no room for a second line in the tiles: the background count goes in the running tile's title.
    // Large gives the running tile a second line, and the others a blank one so the three stay the same height.
    ["等你回應", c.waiting + " 個", big && c.bgTasks ? " " : "", c.waiting ? C.warn : C.dim],
    ["有新回覆", c.unread + " 個", big && c.bgTasks ? " " : "", C.cache],
    [!big && c.bgTasks ? "執行中・背景 " + c.bgTasks : "執行中", c.running + " 個", "", C.good],
  ], cw, family === "large" ? 22 : 16);
  // Large: one line with the background task breakdown over all sessions.
  if (family === "large" && c.bgTasks) {
    w.addSpacer(gap(6));
    label(w, "背景工作 " + c.bgTasks + " 個（" + c.bgSessions + " 個 session）" + (bgKindText(c.bgKinds) ? "：" + bgKindText(c.bgKinds) : ""), 11, C.good);
  }

  w.addSpacer(gap(family === "large" ? 14 : 6));
  // Large: four rows, or three when the background and agent lines above take their place.
  const max = family === "large" ? (shortLarge() ? 2 : c.bgTasks || d.agents ? 3 : 4) : shortMedium() ? 1 : 2;
  if (!live.length) label(w, "目前沒有執行中或等你回應的 session", family === "large" ? 13 : 11, C.dim);
  live.slice(0, max).forEach(x => { sessionCard(w, x, cw, family === "large"); w.addSpacer(gap(family === "large" ? 6 : 4)); });
  // Sessions archived in the Claude app are left out of the counts; say so, so they are not missed or wondered about.
  const more = [];
  if (live.length > max) more.push("還有 " + (live.length - max) + " 個");
  if (d.archived_sessions > 0) more.push("已封存 " + d.archived_sessions + " 個不列入");
  if (more.length && family === "large") label(w, more.join("・"), 11, C.dim);
  w.addSpacer();
  if (family === "large") {
    heartbeatLine(w, d, 12, !heartbeat(d).ok);  // problems: the first one only, so the line fits
    w.addSpacer(gap(6));
    limitsLine(w, d, 12);
  } else {
    const f = w.addStack();
    f.centerAlignContent();
    heartbeatLine(f, d, 9, true);
    f.addSpacer();
    const five = mainLimits(d)[0];
    if (more.length) label(f, more.join("・"), 9, C.dim);
    else if (five) label(f, five.label + " " + limitPct(five) + "%・" + resetText(five, true), 9, C.dim);
  }
}

// ---- 寵物頁：小克 ----
function petMood(d) {
  const c = counts(d);
  const mins = (Date.now() - new Date(d.generated).getTime()) / 60000;
  const h = new Date().getHours();
  if (mins > 90) return { mood: "sleepy", text: "Mac 睡著了，我也想睡……" };
  if (c.waiting) return { mood: "call", text: "主人～有 " + c.waiting + " 個 session 在等你回應！" };
  if (c.running) return { mood: "work", text: c.running + " 個 session 努力中" +
    (c.bgTasks ? "（背景 " + c.bgTasks + " 個）" : "") + "，我在旁邊加油" };
  if (c.unread) return { mood: "happy", text: "有 " + c.unread + " 個新回覆，快來看看～" };
  if (h < 6) return { mood: "sleep", text: "大家都休息了……Zzz" };
  return { mood: "chill", text: "今天也一起加油吧！" };
}
function statBar(parent, name, pct, color, note, width) {
  const r = parent.addStack();
  r.centerAlignContent();
  const n = r.addStack();
  n.size = new Size(S(28, 32), 0);
  label(n, name, S(9, 11), C.dim, "bold");
  addImg(r, progress(width, pct, color, S(6, 7)), width, S(6, 7));
  r.addSpacer(gap(5));
  if (note && note.tick) {  // live countdown until the 5-hour window refills
    liveDate(r, new Date(note.tick), "timer", S(9, 10), C.dim, S(9, 10) * 4);
    label(r, " 後回滿", S(9, 10), C.dim);
  } else label(r, note, S(9, 10), C.dim);
}
function petPage(w, d, family) {
  w.url = "claude://";  // tap: open the Claude app, where Remote Control sessions are
  if (!("live" in d) || !("remote_sessions" in d)) return oldData(w, "小克", d, "小克還在睡");
  const m = petMood(d);
  const hb = heartbeat(d);
  const remoteOn = d.remote_sessions > 0 && (!hb.known || hb.ok);
  const L = d.last30;
  const avg = L.actual / Math.max(1, d.active_days || 1);
  const full = Math.min(100, Math.round(d.today.actual / Math.max(1, avg) * 100));
  const lv = Math.floor(Math.sqrt(L.replies / 10));
  const five = (d.limits || []).find(x => x.label === "5 小時");
  const hp = five ? 100 - limitPct(five) : null;

  if (family === "small") {
    const top = w.addStack();
    top.addSpacer();
    const ps = Math.round(84 * SPACE_K ** 0.5);  // 84 on iPhone, ~66 on iPad mini's 120 pt widget
    addImg(top, drawPet(m.mood, remoteOn, ps), ps, ps);
    top.addSpacer();
    w.addSpacer(gap(2));
    const t = label(w, m.text, 10, C.text, "bold");
    t.lineLimit = 2;
    t.centerAlignText();
    w.addSpacer();
    if (hp !== null) {
      const r = w.addStack();
      r.addSpacer();
      label(r, "體力 " + hp + "%・Lv." + lv, 9, C.dim);
      r.addSpacer();
    }
    return;
  }
  const cw = contentWidth();
  // The pet shrinks on narrow widgets (iPad, Mac) so the bars beside it keep a usable width.
  const big = Math.round(Math.min(family === "large" ? 112 : 96, cw * 0.32));
  const row = w.addStack();
  row.centerAlignContent();
  addImg(row, drawPet(m.mood, remoteOn, big), big, big);
  row.addSpacer(gap(10));
  const col = row.addStack();
  col.layoutVertically();
  const nameRow = col.addStack();
  nameRow.centerAlignContent();
  label(nameRow, "小克", S(15, 18), C.actual, "bold");
  nameRow.addSpacer(gap(6));
  label(nameRow, "Lv." + lv, S(11, 13), C.dim, "bold");
  col.addSpacer(gap(S(4, 6)));
  const colW = cw - big - 14;  // 4 pt to spare so iOS never has to shrink this column
  const bubble = card(col, colW, S([5, 8, 5, 8], [7, 10, 7, 10]));
  const t = label(bubble, m.text, S(11, 13), C.text, "bold");
  t.lineLimit = 2;
  col.addSpacer(gap(S(6, 10)));
  const bw = Math.max(24, colW - S(28, 32) - Math.min(S(92, 100), Math.round(colW * 0.42)));
  if (hp !== null) statBar(col, "體力", hp, limitColor(100 - hp), five.source === "desktop" ? "舊紀錄" : hp >= 100 ? "滿滿的" : canTick(five) ? { tick: five.resets } : resetText(five, true).replace("重置", "回滿"), bw);
  col.addSpacer(gap(S(3, 6)));
  statBar(col, "飽足", full, C.actual, "吃了 " + fmt(d.today.actual), bw);
  col.addSpacer(gap(S(3, 6)));
  const ant = col.addStack();
  ant.centerAlignContent();
  const an = ant.addStack();
  an.size = new Size(S(28, 32), 0);
  label(an, "天線", S(9, 11), C.dim, "bold");
  label(ant, remoteOn ? d.remote_sessions + " 個 session 可遙控" : hb.known && !hb.ok ? hb.short : "沒有開 Remote Control", S(9, 10),
    remoteOn ? C.good : hb.known && !hb.ok ? C.bad : C.dim, "bold");

  if (family === "large") {
    w.addSpacer(gap(shortLarge() ? 8 : 16));
    // Sessions waiting on you first, then the running ones; at most three rows.
    const order = { question: 0, approval: 0, decide: 0, unread: 1, running: 2 };
    const rows = (d.live || []).slice().sort((a, b) => order[a.state] - order[b.state]).slice(0, 3);
    if (rows.length) {
      label(w, "小克幫你看著", 12, C.dim, "bold");
      w.addSpacer(gap(6));
      rows.forEach((x, i) => { if (i) w.addSpacer(gap(shortLarge() ? 5 : 8)); sessionCard(w, x, cw, false); });
    } else label(w, "沒有在跑或等你的 session，小克在發呆。", 13, C.dim);
    if (d.archived_sessions > 0) { w.addSpacer(gap(4)); label(w, "已封存 " + d.archived_sessions + " 個不列入", 11, C.dim); }
    w.addSpacer();
    const f = w.addStack();
    f.centerAlignContent();
    heartbeatLine(f, d, 11, true);
    f.addSpacer();
    ageLabel(f, d, 11);
  }
}

// At the current pace, how full the window will be when it resets (null when too early to tell).
function pace(x, windowHours) {
  if (!x.resets || x.source === "desktop") return null;
  const left = (new Date(x.resets) - Date.now()) / 3600000, used = windowHours - left;
  if (left <= 0 || used < 0.25) return null;
  return Math.min(999, Math.round(limitPct(x) / used * windowHours));
}
// When the window runs out at the current pace (only meaningful when pace >= 100).
function runOutAt(x, windowHours) {
  const used = windowHours - (new Date(x.resets) - Date.now()) / 3600000, pct = limitPct(x);
  if (pct <= 0 || used <= 0) return null;
  return new Date(Date.now() + (100 - pct) / (pct / used) * 3600000);
}
// The projection is judged on its own scale: 58% at reset is fine, only near 100% is a warning.
function paceHex(p) { return p >= 100 ? "#d0554a" : p >= 85 ? "#e0a050" : "#5fa55a"; }
// Bar with today's use solid and the projected use at reset lighter behind it.
function paceBar(width, now, proj, hex, h) {
  const dc = newImage(width, h);
  const fill = (pct, c) => {
    const f = new Path();
    f.addRoundedRect(new Rect(0, 0, Math.max(h, width * Math.min(pct, 100) / 100), h), h / 2, h / 2);
    dc.addPath(f);
    dc.setFillColor(c);
    dc.fillPath();
  };
  fill(100, C.track);
  if (proj > 0) fill(proj, new Color(hex, 0.35));
  if (now > 0) fill(now, new Color(hex));
  return dc.getImage();
}
// 「每週・照目前速度／重置時約 58%／▆▆▃▃░░／夠用，會剩約 42%」
function paceTile(parent, x, p, windowHours, width) {
  const hex = paceHex(p), color = new Color(hex), s = card(parent, width);
  label(s, x.label + "・照目前速度", S(10, 11), C.dim, "bold");
  s.addSpacer(gap(2));
  const v = s.addStack();
  v.bottomAlignContent();
  label(v, p >= 100 ? "重置前" : "重置時約 ", S(10, 12), C.text, "bold");
  label(v, p >= 100 ? "會用完" : p + "%", S(18, 21), color, "round");
  s.addSpacer(gap(4));
  const bw = width - S(16, 20);
  addImg(s, paceBar(bw, limitPct(x), p, hex, 6), bw, 6);
  s.addSpacer(gap(4));
  let sub = "夠用，會剩約 " + (100 - p) + "%", sub2 = "";
  if (p >= 100) {
    const t = runOutAt(x, windowHours);
    if (t) {
      // 「預計明天 09:25 用完」+「比重置早 19 小時」: a bare clock time does not say which day, or how bad it is.
      const df = new DateFormatter();
      df.dateFormat = "HH:mm";
      const day0 = new Date(); day0.setHours(0, 0, 0, 0);
      const dn = Math.round((new Date(t).setHours(0, 0, 0, 0) - day0.getTime()) / 86400000);
      const dayName = dn <= 0 ? "今天" : dn === 1 ? "明天" : dn === 2 ? "後天" : "週" + "日一二三四五六"[t.getDay()];
      sub = "預計" + dayName + " " + df.string(t) + " 用完";
      const early = (new Date(x.resets) - t) / 3600000;
      if (early >= 1) sub2 = "比重置早 " + (early < 48 ? Math.round(early) + " 小時" : Math.floor(early / 24) + " 天 " + Math.round(early % 24) + " 小時");
    } else sub = "預計重置前用完";
  }
  label(s, sub, S(9, 10), p >= 100 ? C.bad : C.dim);
  if (sub2) label(s, sub2, S(9, 10), C.dim);
}

function limitsPage(w, d, family) {
  w.url = "claude://";
  if (!("limits" in d)) return oldData(w, "Claude 額度", d);
  const list = d.limits || [];
  if (!list.length) return oldData(w, "Claude 額度", d, "這次沒讀到額度");
  const main = mainLimits(d);
  if (family === "small") {
    header(w, d, "額度");
    w.addSpacer(gap(6));
    const r = w.addStack();
    // Two rings side by side must fit the small widget (iPad mini's is only 120 pt wide).
    const cxS = hasCodex(d) && codexLimit(d, "five_hour");
    const rs0 = Math.min(cxS ? 44 : 64, Math.floor((smallWidth() - 8) / 2));
    main.slice(0, 2).forEach((x, i) => {
      if (i) r.addSpacer();
      const s = r.addStack();
      s.layoutVertically();
      s.centerAlignContent();
      addImg(s, ring(rs0, limitPct(x), limitColor(limitPct(x))), rs0, rs0);
      s.addSpacer(gap(3));
      label(s, x.label, 10, C.text, "bold");
    });
    w.addSpacer();
    if (cxS) {
      // Codex's two limits with reset times take two lines; Claude's two reset lines fold into one.
      label(w, [main[0] && "5h " + resetText(main[0], true).replace("後重置", ""), main[1] && "週 " + resetText(main[1], true)].filter(Boolean).join("・"), 9, C.dim);
      const f = codexLimit(d, "five_hour"), k = codexLimit(d, "weekly");
      label(w, "Codex 5h " + codexPct(f) + (codexReset(f) ? " " + codexReset(f, true) : ""), 9, codexPctColor(f), "bold");
      label(w, "Codex 週 " + codexPct(k) + (codexReset(k) ? " " + codexReset(k, true) : ""), 9, codexPctColor(k), "bold");
      return;
    }
    if (main[0]) label(w, main[0].label + "：" + resetText(main[0], true), 9, C.dim);
    if (main[1]) label(w, main[1].label + "：" + resetText(main[1], true), 9, C.dim);
    return;
  }
  const cw = contentWidth();
  header(w, d, "Claude 方案額度");
  w.addSpacer(gap(family === "large" ? 10 : 6));
  const cx = hasCodex(d) && (codexLimit(d, "five_hour") || codexLimit(d, "weekly"));
  const size = Math.round((family === "large" ? (cx ? 60 : 76) : (cx ? 50 : 62)) * FONT_K);
  const half = Math.floor((cw - 8) / 2);
  const r = w.addStack();
  r.spacing = 8;
  main.slice(0, 2).forEach(x => {
    const c = r.addStack();
    c.size = new Size(half, 0);
    c.centerAlignContent();
    const p = limitPct(x);
    addImg(c, ring(size, p, limitColor(p)), size, size);
    c.addSpacer(gap(8));
    const t = c.addStack();
    t.layoutVertically();
    label(t, x.label, S(12, 15), C.text, "bold");
    t.addSpacer(gap(S(2, 4)));
    const rs = resetText(x, true);
    // Large: just the time left (「1 小時 49 分」) so it fits beside the ring; medium keeps 「還有 …」.
    let left = rs.endsWith("後重置") ? rs.replace("後重置", "") : rs;
    const minsLeft = x.resets ? Math.round((new Date(x.resets) - Date.now()) / 60000) : 0;
    if (x.source !== "desktop" && minsLeft >= 1440) left = Math.floor(minsLeft / 1440) + " 天 " + Math.floor(minsLeft % 1440 / 60) + " 小時";
    if (canTick(x)) {
      const lr = t.addStack();
      lr.centerAlignContent();
      if (!BIG) label(lr, "還有 ", S(10, 12), limitColor(p), "bold");
      liveDate(lr, new Date(x.resets), "timer", S(10, 13), limitColor(p), S(10, 13) * 4.2, "bold", BIG);
    } else label(t, x.source === "desktop" ? "舊紀錄" : BIG || rs === "已重置" ? left : "還有 " + left, S(10, 12), limitColor(p), "bold");
    if (x.resets && x.source !== "desktop") {
      const df = new DateFormatter();
      const rt = new Date(x.resets), soon = rt - Date.now() < 86400000;
      df.dateFormat = "HH:mm";
      // 「週一 09:58」: the line above already says how long until the reset.
      label(t, (soon ? df.string(rt) + " 重置" : "週" + "日一二三四五六"[rt.getDay()] + " " + df.string(rt)), S(9, 11), C.dim);
    } else if (x.at) label(t, shortTime(x.at), S(9, 11), C.dim);
  });
  const extra = list.filter(x => x.label.startsWith("每週 "));
  w.addSpacer(gap(family === "large" ? (cx ? 8 : 18) : 6));
  if (family === "medium") {
    if (cx) { codexLimitLine(w, d, 9); w.addSpacer(gap(3)); }
    heartbeatLine(w, d, 9, false);
    w.addSpacer();
    return;
  }
  const paces = main.slice(0, 2).map(x => [x, pace(x, x.label === "5 小時" ? 5 : 168)]).filter(([, p]) => p !== null);
  if (paces.length) {
    const tw = Math.floor((cw - 8 * (paces.length - 1)) / paces.length);
    const pr = w.addStack();
    pr.spacing = 8;
    paces.forEach(([x, p]) => paceTile(pr, x, p, x.label === "5 小時" ? 5 : 168, tw));
    w.addSpacer(gap(cx ? 8 : 16));
  }
  if (cx) {
    const f = codexLimit(d, "five_hour"), k = codexLimit(d, "weekly");
    if (f) codexLimitRow(w, f, "Codex 5 小時", cw, 12);
    if (f && k) w.addSpacer(gap(6));
    if (k) codexLimitRow(w, k, "Codex 每週", cw, 12);
  } else extra.forEach(x => { limitRow(w, x, cw); });
  w.addSpacer();
  if (list[0].source === "desktop") label(w, "Claude Code 沒回應，暫時用 Desktop 最後一筆紀錄", 11, C.warn);
  else heartbeatLine(w, d, 11, true);
}

// ---- 日曆：半年熱力圖 ----
function calendarGrid(cal, weeks, width, gap, showMonths) {
  const cell = (width - gap * (weeks - 1)) / weeks;
  const top = showMonths ? 13 : 0;
  const dc = newImage(width, top + cell * 7 + gap * 6);
  const today = new Date(cal[cal.length - 1][0] + "T12:00:00");
  const wd = (today.getDay() + 6) % 7;                   // Monday = 0
  const start = new Date(today.getTime() - ((weeks - 1) * 7 + wd) * 86400000);
  const byDate = {};
  cal.forEach(([day, v]) => { byDate[day] = v; });
  const nz = cal.map(x => x[1]).filter(v => v > 0).sort((a, b) => a - b);
  const q = f => nz.length ? nz[Math.min(nz.length - 1, Math.floor(nz.length * f))] : 1;
  const cuts = [q(0.25), q(0.5), q(0.75)];
  const alpha = v => v <= 0 ? 0 : v <= cuts[0] ? 0.3 : v <= cuts[1] ? 0.5 : v <= cuts[2] ? 0.75 : 1;
  dc.setFont(Font.systemFont(9));
  dc.setTextColor(Color.gray());
  let lastMonth = -1;
  for (let col = 0; col < weeks; col++) {
    for (let row = 0; row < 7; row++) {
      const t = new Date(start.getTime() + (col * 7 + row) * 86400000);
      if (t > today) continue;
      const key = t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
      const a = alpha(byDate[key] || 0);
      const p = new Path();
      p.addRoundedRect(new Rect(col * (cell + gap), top + row * (cell + gap), cell, cell), cell * 0.22, cell * 0.22);
      dc.addPath(p);
      dc.setFillColor(a ? new Color("#d97757", a) : C.track);
      dc.fillPath();
      if (showMonths && row === 0 && t.getMonth() !== lastMonth) {
        if (col > 0 && col < weeks - 1) dc.drawText((t.getMonth() + 1) + "月", new Point(col * (cell + gap), 0));
        lastMonth = t.getMonth();
      }
    }
  }
  return dc.getImage();
}
function calendarPage(w, d, family) {
  if (!d.calendar) return oldData(w, "Claude 日曆", d);
  const cal = d.calendar;
  if (family === "small") {
    header(w, d, "日曆");
    w.addSpacer(gap(6));
    const cw = smallWidth();
    const img = calendarGrid(cal.slice(-84), 12, cw, 2, false);
    addImg(w, img, cw, img.size.height);
    w.addSpacer();
    const r = w.addStack();
    r.centerAlignContent();
    label(r, "連續 ", 10, C.dim);
    label(r, d.streak + " 天", 13, C.actual, "round");
    label(r, "・最長 " + d.best_streak, 10, C.dim);
    return;
  }
  const cw = contentWidth();
  const active = cal.filter(x => x[1] > 0).length;
  header(w, d, "Claude 日曆");
  w.addSpacer(gap(family === "large" ? 10 : 6));
  if (family === "large") {
    tiles(w, [
      ["目前連續", d.streak + " 天", "今天也有用", C.actual],
      ["最長連續", (d.best_streak || d.streak) + " 天", "有紀錄以來", C.actual],
      ["半年用了", active + " 天", "共 " + cal.length + " 天", C.cache],
    ], cw);
    w.addSpacer(gap(14));
  }
  // Large: 20 weeks so the squares are bigger and easier to read; medium fits half a year.
  const weeks = family === "large" ? 20 : 26;
  const img = calendarGrid(cal.slice(-(weeks * 7)), weeks, cw, family === "large" ? 3 : 2, true);
  addImg(w, img, cw, img.size.height);
  if (family === "large") w.addSpacer(); else w.addSpacer(gap(4));  // large: legend sits at the bottom
  if (family === "medium") {
    label(w, "近半年用了 " + active + " 天・目前連續 " + d.streak + " 天・最長 " + (d.best_streak || d.streak) + " 天", 10, C.dim);
    w.addSpacer();
    return;
  }
  // Busiest week of the half year.
  let best = [0, 0];
  for (let i = 0; i + 7 <= cal.length; i += 7) {
    const sum = cal.slice(i, i + 7).reduce((a, x) => a + x[1], 0);
    if (sum > best[0]) best = [sum, i];
  }
  const legend = w.addStack();
  legend.centerAlignContent();
  label(legend, "最忙的一週：" + md(cal[best[1]][0]) + " 起，實際使用 " + fmt(best[0]), 11, C.text);
  legend.addSpacer();
  label(legend, "少 ", 9, C.dim);
  [0.3, 0.5, 0.75, 1].forEach(a => {
    const dc = newImage(10, 10);
    const p = new Path();
    p.addRoundedRect(new Rect(0, 0, 10, 10), 2.2, 2.2);
    dc.addPath(p);
    dc.setFillColor(new Color("#d97757", a));
    dc.fillPath();
    addImg(legend, dc.getImage(), 10, 10);
    legend.addSpacer(gap(2));
  });
  label(legend, " 多", 9, C.dim);
  w.addSpacer();
}

// ---- 鎖定畫面（iOS 16 以上：圓形、長方形、單行） ----
// iOS tints lock screen widgets itself, so everything is drawn in white.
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
function lockPage(w, d, family) {
  w.setPadding(0, 0, 0, 0);  // iOS draws no widget background on the lock screen
  const white = Color.white(), soft = new Color("#ffffff", 0.75);
  const five = mainLimits(d)[0], week = mainLimits(d)[1];
  const c = counts(d);
  const p5 = five ? limitPct(five) : null;
  if (family === "accessoryInline") {
    const parts = [];
    if (five) parts.push("5h " + p5 + "%");
    if (week) parts.push("週 " + limitPct(week) + "%");
    if (c.waiting) parts.push("等你 " + c.waiting);
    else if (c.running) parts.push("跑 " + c.running + (c.bgTasks ? "・背景 " + c.bgTasks : ""));
    if (hasCodex(d)) {
      const f = codexLimit(d, "five_hour"), k = codexLimit(d, "weekly");
      parts.push("Cx " + (f && k && f.expired && k.expired ? "已重置" : [f, k].map(x => !x ? "—" : x.expired ? "重置" : x.percent + "%").join("/")));
    }
    label(w, "✻ " + (parts.length ? parts.join("・") : fmt(d.today.actual) + " token"), 12, white);
    return;
  }
  if (family === "accessoryCircular") {
    w.addAccessoryWidgetBackground = true;
    const r = w.addStack();
    r.addSpacer();
    addImg(r, monoRing(56, p5 || 0, p5 === null ? "—" : p5 + "%", c.waiting ? "等你 " + c.waiting : hasCodex(d) ? "Cx " + codexPct(codexLimit(d, "five_hour")) : "5 小時"), 56, 56);
    r.addSpacer();
    return;
  }
  // accessoryRectangular
  const h = w.addStack();
  h.centerAlignContent();
  label(h, "✻ Claude", 12, white, "bold");
  h.addSpacer();
  if (c.waiting) label(h, "等你 " + c.waiting, 11, white, "bold");
  else if (c.running) label(h, "執行中 " + c.running, 11, soft);
  w.addSpacer(gap(2));
  if (five) {
    const r = w.addStack();
    r.centerAlignContent();
    label(r, "5 小時 " + p5 + "%", 12, white, "bold");
    r.addSpacer();
    if (canTick(five)) liveDate(r, new Date(five.resets), "timer", 11, soft, 52);
    w.addSpacer(gap(3));
    const dc = newImage(150, 5);
    const t = new Path();
    t.addRoundedRect(new Rect(0, 0, 150, 5), 2.5, 2.5);
    dc.addPath(t);
    dc.setFillColor(new Color("#ffffff", 0.3));
    dc.fillPath();
    if (p5 > 0) {
      const f = new Path();
      f.addRoundedRect(new Rect(0, 0, Math.max(5, 150 * Math.min(p5, 100) / 100), 5), 2.5, 2.5);
      dc.addPath(f);
      dc.setFillColor(white);
      dc.fillPath();
    }
    addImg(w, dc.getImage(), 150, 5);
    w.addSpacer(gap(3));
  }
  if (hasCodex(d)) {
    // Codex's two limits come first on the lock screen: Claude's progress bar gives way to a Codex line.
    const f5 = codexLimit(d, "five_hour"), wk = codexLimit(d, "weekly"), cs = x => codexReset(x, "tiny");
    label(w, "Codex 5h " + codexPct(f5) + (cs(f5) ? " " + cs(f5) : "") + "・週 " + codexPct(wk) + (cs(wk) ? " " + cs(wk) : ""), 10, white, "bold");
    w.addSpacer(gap(2));
  }
  label(w, (week ? "每週 " + limitPct(week) + "%・" : "") + "今天 " + fmt(d.today.actual), 11, soft);
}

// A sentence for Siri / Shortcuts: limits with time left, then who is waiting.
function spokenSummary(d) {
  if (!d) return "現在讀不到 Claude 的用量資料。";
  const parts = [];
  mainLimits(d).forEach(x => {
    let s = x.label + "用了百分之" + limitPct(x);
    if (canTick(x)) {
      const m = Math.round((new Date(x.resets) - Date.now()) / 60000);
      s += "，" + (m >= 60 ? Math.floor(m / 60) + " 小時 " : "") + (m % 60) + " 分後重置";
    }
    parts.push(s);
  });
  const c = counts(d);
  if (c.waiting) parts.push("有 " + c.waiting + " 個 session 在等你回應");
  if (c.running) parts.push(c.running + " 個 session 在執行" + (c.bgTasks ? "，背景工作 " + c.bgTasks + " 個（" + bgKindText(c.bgKinds) + "）" : ""));
  if (d.archived_sessions > 0) parts.push("已封存 " + d.archived_sessions + " 個不列入");
  if (!c.waiting && !c.running) parts.push("目前沒有 session 在跑");
  parts.push("今天用了 " + fmt(d.today.actual) + " token");
  if (hasCodex(d)) {
    const f5 = codexLimit(d, "five_hour"), wk = codexLimit(d, "weekly"), say = (n, x) => x ? n + (x.expired ? "已重置" : "用了百分之" + x.percent + (codexReset(x) ? "，" + codexReset(x) : "")) : "";
    parts.push("Codex：" + [say("5 小時", f5), say("每週", wk), "今天 " + fmt(d.codex.tokens.today.actual) + " token"].filter(Boolean).join("，"));
  }
  return "Claude 狀態：" + parts.join("；") + "。";
}

// ---- 洞察：每則回覆背後發生了什麼（近 30 天） ----
function modelName(m) {
  const x = String(m).replace("claude-", "").split("-");
  return x[0].charAt(0).toUpperCase() + x[0].slice(1) + " " + x.slice(1).join(".");
}
function pct(a, b) { return b ? Math.round(a / b * 1000) / 10 : 0; }
function insightPage(w, d, family) {
  const i = d.insights;
  if (!i || !i.prompts) return oldData(w, "Claude 洞察", d);
  const L = d.last30;
  const perPrompt = Math.round(L.replies / i.prompts);
  const turns = (i.stop_end_turn || 0) + (i.stop_tool_use || 0);
  const toolsPerTurn = i.stop_end_turn ? Math.round(i.stop_tool_use / i.stop_end_turn) : 0;
  const thinkShare = Math.round(pct(i.thinking_tokens, L.output));
  const okRate = i.tool_results ? Math.round((1 - i.tool_errors / i.tool_results) * 1000) / 10 : 100;
  const sec = ms => (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + " 秒";
  if (family === "small") {
    header(w, d, "洞察");
    w.addSpacer(gap(6));
    label(w, "你說一句，它回", 10, C.actual, "bold");
    label(w, perPrompt + " 次", 26, C.text, "round");
    label(w, "近 30 天 " + num(i.prompts) + " 句話", 9, C.dim);
    w.addSpacer();
    const r = w.addStack();
    r.centerAlignContent();
    label(r, "思考占輸出 ", 10, C.dim);
    label(r, thinkShare + "%", 13, C.cache, "round");
    return;
  }
  const cw = contentWidth();
  header(w, d, "Claude 洞察");
  w.addSpacer(gap(family === "large" ? 10 : 6));
  tiles(w, [
    ["你說一句，它回", perPrompt + " 次", "30 天 " + num(i.prompts) + " 句", C.actual],
    ["思考占輸出", thinkShare + "%", "中位數想 " + sec(i.think_ms_median), C.cache],
    ["工具成功率", okRate + "%", num(i.tool_errors) + " 次出錯", okRate >= 97 ? C.good : C.warn],
  ], cw);
  if (family === "medium") {
    w.addSpacer(gap(8));
    label(w, "每回合平均動手 " + toolsPerTurn + " 次・被你中斷 " + (i.interrupts || 0) + " 次・壓縮對話 " + (i.compactions || 0) + " 次", 10, C.dim);
    const top = (i.sub_models || [])[0], subTotal = (i.sub_models || []).reduce((a, x) => a + x[1], 0);
    if (top) {
      w.addSpacer(gap(3));
      label(w, "子代理最常用 " + modelName(top[0]) + "（" + Math.round(top[1] / subTotal * 100) + "%）・自動核准 " + num(i.perm_accept || 0) + " 次", 10, C.dim);
    }
    w.addSpacer();
    return;
  }
  w.addSpacer(gap(14));
  label(w, "子代理用的模型" + (d.agents ? "（30 天 " + num(d.agents.d30) + " 個代理）" : ""), 12, C.dim, "bold");
  w.addSpacer(gap(6));
  // A short large widget (iPad, iPad mini) lists three models instead of four so everything fits.
  const sm = (i.sub_models || []).slice(0, shortLarge() ? 2 : 3).map(([m, n]) => [modelName(m), n]);
  if (sm.length) addImg(w, rankBars(sm, cw, 20, 96, num, 12), cw, 20 * sm.length);
  w.addSpacer();
  const tw = Math.floor((cw - 8) / 2);
  const g1 = w.addStack(); g1.spacing = 8;
  tile(g1, "自動核准", num(i.perm_accept || 0) + " 次", "你親手核准 " + num(i.perm_user || 0) + "・擋下 " + num(i.perm_reject || 0), C.good, tw, 18);
  tile(g1, "壓縮對話", (i.compactions || 0) + " 次", "通常在 " + fmt(i.compact_tokens_median || 0) + " token 時", C.cache, tw, 18);
  w.addSpacer(gap(8));
  const g2 = w.addStack(); g2.spacing = 8;
  tile(g2, "每回合動手", toolsPerTurn + " 次", "被你中斷 " + (i.interrupts || 0) + " 次", C.actual, tw, 18);
  const v = i.versions || [];
  tile(g2, "Claude Code 版本", v.length ? v[2] + " 個" : "—", v.length ? v[0] + " → " + v[1] : "", C.actual, tw, 18);
}

// ---- 速度：各模型 tok/s（近 30 天中位數） ----
// speed rows: [model, replies, end-to-end, generation, time to first token (s), thinking, tool input]
function speedPage(w, d, family) {
  const sp = ((d.insights || {}).speed || []).filter(x => x[3]);
  if (!sp.length) return oldData(w, "Claude 速度", d);
  const main = sp[0], fastest = sp.slice().sort((a, b) => b[3] - a[3])[0];
  const tps = n => n === null || n === undefined ? "—" : Math.round(n) + "";
  if (family === "small") {
    header(w, d, "速度");
    w.addSpacer(gap(6));
    label(w, modelName(main[0]) + " 生成", 10, C.actual, "bold");
    const r = w.addStack();
    r.centerAlignContent();
    label(r, tps(main[3]), 28, C.text, "round");
    r.addSpacer(gap(3));
    label(r, "tok/s", 11, C.dim, "bold");
    label(w, "等第一個字 " + main[4] + " 秒", 9, C.dim);
    w.addSpacer();
    label(w, "最快：" + modelName(fastest[0]) + " " + tps(fastest[3]), 10, C.text);
    return;
  }
  const cw = contentWidth();
  header(w, d, "Claude 速度");
  w.addSpacer(gap(family === "large" ? 10 : 6));
  if (family === "large") {
    tiles(w, [
      ["最常用・tok/s", tps(main[3]), modelName(main[0]), C.actual],
      ["最快・tok/s", tps(fastest[3]), modelName(fastest[0]), C.good],
      ["等第一個字", main[4] + " 秒", "中位數", C.cache],
    ], cw, 20);
    w.addSpacer(gap(14));
    label(w, "生成速度（tok/s，扣掉等第一個字的時間）", 12, C.dim, "bold");
    w.addSpacer(gap(6));
  }
  const n = family === "large" ? 5 : shortMedium() ? 3 : 4, rh = family === "large" ? 22 : 21;
  // Codex models share the bars: its speed counts the wait for the first token (end to end), Claude's does not.
  const cxs = codexModelList(d, family === "large" ? 2 : shortMedium() ? 1 : 2, m => m.speed ? m.speed.p50 : null);
  const list = sp.slice(0, n - cxs.length).map(x => [modelName(x[0]), x[3]]).concat(cxs);
  addImg(w, rankBars(list, cw, rh, cxs.length ? (family === "large" ? 104 : 98) : family === "large" ? 96 : 90, v => Math.round(v) + "", family === "large" ? 12 : 11), cw, rh * list.length);
  if (family === "medium") { w.addSpacer(); label(w, cxs.length ? "中位數・tok/s；Codex 含等待" : "中位數・近 30 天・tok/s", 9, C.dim); return; }
  w.addSpacer();
  if (cxs.length) { label(w, "Codex 的速度含等待（Claude 為生成速度），不能直接比較", 10, C.cache); w.addSpacer(gap(3)); }
  sp.slice(0, cxs.length ? 1 : 2).forEach(x => {
    label(w, modelName(x[0]) + "　思考 " + tps(x[5]) + "・工具輸入 " + tps(x[6]) + "・含等待 " + tps(x[2]) + " tok/s", 11, C.dim);
    w.addSpacer(gap(3));
  });
}

// ---- 費用：照 API 牌價換算的費用（近 30 天，與訂閱月費比較） ----
// costs: daily [[date, usd]] × 30, models [[model, usd]], months [[YYYY-MM, usd, days with data]]
function costPage(w, d, family) {
  const c = d.costs;
  if (!c || !c.daily) return oldData(w, "Claude 費用", d);
  const total = d.cost_usd || 0, plan = SETTINGS.planUSD || 100;
  const times = total / plan >= 10 ? Math.round(total / plan) : Math.round(total / plan * 10) / 10;
  const today = c.daily[c.daily.length - 1][1];
  const month = (c.months || []).find(x => x[0] === c.daily[c.daily.length - 1][0].slice(0, 7));
  const vals = c.daily.map(x => x[1]);
  // Prices come from Anthropic's pricing page (read by the Mac at most once a day), else the built-in table.
  const priceDate = c.prices && c.prices.fetched ? md(c.prices.fetched.slice(0, 10)) : "";
  const priceNote = priceDate ? "API 牌價 " + priceDate + " 更新" : "內建 API 牌價";
  if (family === "small") {
    header(w, d, "費用");
    w.addSpacer(gap(6));
    label(w, "近 30 天 API 估價", 10, C.actual, "bold");
    label(w, usd(total), 26, C.text, "round");
    label(w, "是 $" + plan + " 方案的 " + times + " 倍", 9, C.dim);
    w.addSpacer();
    addImg(w, bars(vals, C.actual, smallWidth(), 22, vals.length - 1), smallWidth(), 22);
    w.addSpacer(gap(4));
    label(w, "今天 " + usd(today) + "・" + priceNote, 9, C.dim);
    return;
  }
  const cw = contentWidth();
  header(w, d, "Claude 費用（API 估價）");
  w.addSpacer(gap(family === "large" ? 10 : 6));
  tiles(w, [
    ["近 30 天", usd(total), "方案的 " + times + " 倍", C.actual],
    ["今天", usd(today), month ? "本月 " + usd(month[1]) : "", C.actual],
    ["快取省下", usd((d.cost_nocache_usd || 0) - total), "無快取 " + usd(d.cost_nocache_usd || 0), C.cache],
  ], cw, 18);
  const n = c.daily.length, ticks = [[0, md(c.daily[0][0])], [Math.floor(n / 2), md(c.daily[Math.floor(n / 2)][0])], [n - 1, md(c.daily[n - 1][0])]];
  if (family === "medium") {
    w.addSpacer(gap(6));
    addImg(w, labeledBars(vals, C.actual, cw, shortMedium() ? 16 : 26, ticks), cw, shortMedium() ? 28 : 38);
    w.addSpacer(gap(3));
    if (!shortMedium()) {
      const cc = hasCodex(d) ? codexCost(d, "last30") : "";
      label(w, cc ? "Codex 估價 今日 " + codexCost(d, "today") + "・30 天 " + cc + "（若以 API 計）" : priceNote + "；訂閱方案每月 $" + plan + "，不按 token 計費", 9, cc ? C.cache : C.dim);
    }
    w.addSpacer();
    return;
  }
  w.addSpacer(gap(12));
  label(w, "每日估價（" + priceNote + "；訂閱不按 token 計費）", 12, C.dim, "bold");
  w.addSpacer(gap(5));
  addImg(w, labeledBars(vals, C.actual, cw, 32, ticks), cw, 44);
  w.addSpacer(gap(8));
  label(w, "各模型（近 30 天）", 12, C.dim, "bold");
  w.addSpacer(gap(5));
  const cxm = codexModelList(d, shortLarge() ? 1 : 2, m => m.priced && d.codex.price_source !== "none" ? m.cost.last30 : null);
  const ml = (c.models || []).slice(0, 3).map(([m, v]) => [modelName(m), v]).concat(cxm);
  if (ml.length) addImg(w, rankBars(ml, cw, 17, cxm.length ? 104 : 96, usd, 12), cw, 17 * ml.length);
  // A short large widget (iPad, Mac), or one with Codex models listed, has no room for the months as well.
  if (shortLarge() || cxm.length) { if (cxm.length) { w.addSpacer(gap(3)); label(w, "Codex 為若以 API 計價的估算", 9, C.dim); } w.addSpacer(); return; }
  w.addSpacer(gap(8));
  label(w, "各月份（有紀錄的天數）", 12, C.dim, "bold");
  w.addSpacer(gap(5));
  const mo = (c.months || []).slice(-3).reverse().map(([k, v, days]) => [Number(k.slice(5)) + " 月・" + days + " 天", v]);
  if (mo.length) addImg(w, rankBars(mo, cw, 17, 96, usd, 12), cw, 17 * mo.length);
  w.addSpacer();
}

// ---------- 通知、提醒事項、行事曆、版本檢查（每次腳本執行時順便做；任何一項失敗都不影響小工具） ----------
async function notify(id, title, body, opts) {
  const n = new Notification();
  n.identifier = id;
  n.title = title;
  n.body = body;
  n.threadIdentifier = "claude-usage";
  n.sound = (opts && opts.sound) || "default";
  if (opts && opts.at) n.setTriggerDate(opts.at);
  if (opts && opts.url) { n.openURL = opts.url; n.addAction("打開 session", opts.url); }
  await n.schedule();
}
async function sideEffects(d) {
  if (!d) return;
  const now = Date.now();
  const main = mainLimits(d).filter(x => x.source !== "desktop");
  // 1. Reset reminders are scheduled ahead for the exact reset time (same identifier = rescheduled, not duplicated).
  for (const x of main) {
    const id = "claude-reset-" + (x.label === "5 小時" ? "5h" : "week");
    try {
      if (SETTINGS.notifyReset && x.resets && new Date(x.resets) > now && x.percent > 0) {
        await notify(id, "Claude " + x.label + "額度回滿了", "剛重置，可以繼續放心用。", { at: new Date(x.resets), sound: "complete" });
      } else await Notification.removePending([id]);
    } catch (e) { console.log("排定重置通知失敗：" + e); }
  }
  // 2. High use: once per 5-hour window.
  const five = main.find(x => x.label === "5 小時");
  if (SETTINGS.notifyHigh && five && limitPct(five) >= SETTINGS.highAt && MEMO.highFor !== five.resets) {
    try {
      await notify("claude-high", "Claude 5 小時額度用了 " + limitPct(five) + "%", resetText(five, false) + "。", {});
      MEMO.highFor = five.resets;
    } catch (e) { console.log("高用量通知失敗：" + e); }
  }
  // 3. A session waiting on you: once per session and turn.
  if (SETTINGS.notifyWaiting) {
    const seen = new Set(MEMO.waited || []);
    for (const x of (d.live || []).filter(x => ["question", "approval", "decide"].includes(x.state))) {
      const key = x.title + "|" + x.at;
      if (seen.has(key)) continue;
      try {
        const url = x.bridge && /^session_[A-Za-z0-9]+$/.test(x.bridge) ? "https://claude.ai/code/" + x.bridge : "claude://";
        await notify("claude-wait-" + key, "「" + x.title + "」" + STATE[x.state][0], x.ask || "點一下打開 Claude 回應。", { url });
        seen.add(key);
      } catch (e) { console.log("等待通知失敗：" + e); }
    }
    MEMO.waited = [...seen].slice(-50);
  }
  // Codex: the same reset and high-use notifications for its 5-hour and weekly windows (own identifiers and memo keys).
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
  // The Mac cannot open files the phone writes in iCloud, only see that they exist: the 「同步對話文字」 switch is
  // a flag file next to the data.
  syncTextFlag();
  // 4. A session's transcript near or past 200 MB (Export refuses it; time to start a new session): once per session
  //    and level.
  if (SETTINGS.notifySize) {
    const seen = new Set(MEMO.sizeWarned || []);
    for (const x of (d.transcripts || []).filter(x => x.mb >= SIZE_WARN)) {
      const level = x.mb >= SIZE_LIMIT ? "limit" : "warn", key = x.id + "|" + level;
      if (seen.has(key)) continue;
      try {
        await notify("claude-size-" + key, "「" + x.title + "」紀錄 " + mbText(x.mb),
          level === "limit" ? "超過 200 MB 匯出上限，請開新 session，用 session-transcript skill 從舊紀錄接手。"
            : "快到 200 MB，建議找個段落開新 session。", { url: recordURL(x.id) });
        seen.add(key);
      } catch (e) { console.log("紀錄大小通知失敗：" + e); }
    }
    MEMO.sizeWarned = [...seen].slice(-100);
  }
  // 8. Reminders and calendar (asks for permission the first time; turn on in the settings page).
  const week = main.find(x => x.label === "每週");
  if (SETTINGS.weeklyReminder && week && limitPct(week) >= SETTINGS.highAt && MEMO.reminderFor !== week.resets) {
    try {
      const r = new Reminder();
      r.title = "Claude 每週額度已用 " + limitPct(week) + "%";
      r.notes = resetText(week, false);
      r.dueDate = new Date(now + 60 * 60 * 1000);
      r.calendar = await Calendar.defaultForReminders();
      r.save();
      MEMO.reminderFor = week.resets;
    } catch (e) { console.log("建立提醒事項失敗：" + e); }
  }
  if (SETTINGS.calendarReset && week && week.resets && MEMO.eventFor !== week.resets) {
    try {
      const ev = new CalendarEvent();
      ev.title = "Claude 每週額度重置";
      ev.startDate = new Date(week.resets);
      ev.endDate = new Date(new Date(week.resets).getTime() + 15 * 60 * 1000);
      ev.calendar = await Calendar.defaultForEvents();
      ev.save();
      MEMO.eventFor = week.resets;
    } catch (e) { console.log("寫入行事曆失敗：" + e); }
  }
  // 5. New version on GitHub? Only reads a tiny text file, at most every 12 hours; nothing is sent.
  if (SETTINGS.checkUpdates && (!MEMO.checkedAt || now - MEMO.checkedAt > 12 * 3600 * 1000)) {
    await checkUpdate();
  }
  writeJSON(STATE_PATH, MEMO);
}
async function checkUpdate() {
  try {
    const r = new Request("https://raw.githubusercontent.com/" + REPO + "/main/VERSION");
    r.timeoutInterval = 8;
    const v = (await r.loadString()).trim();
    if (/^\d{4}\.\d{1,2}\.\d{1,2}(\.\d+)?$/.test(v)) { MEMO.latest = v; MEMO.checkedAt = Date.now(); }
  } catch (e) { console.log("檢查更新失敗：" + e); }
}
function newer(a, b) {  // is version a newer than b?
  const x = String(a || "").split(".").map(Number), y = String(b || "").split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
function hasUpdate() { return SETTINGS.checkUpdates && newer(MEMO.latest, VERSION); }

// Replace this script with the newest one from GitHub (only when you tap it in the settings page).
async function selfUpdate() {
  const r = new Request("https://raw.githubusercontent.com/" + REPO + "/main/ios/" + encodeURIComponent("Claude Token 用量.js"));
  r.timeoutInterval = 20;
  const code = await r.loadString();
  if (!code.includes("Script.setWidget") || !code.includes("const VERSION")) throw new Error("下載的內容不像這個小工具");
  // A page copy ("Claude Token 用量・速度") updates the main script; the Mac rewrites the copies from it.
  const own = module.filename;
  const target = fm.fileName(own).includes("・") ? fm.joinPath(fm.documentsDirectory(), MAIN_SCRIPT + ".js") : own;
  fm.writeString(target, code);
}

// ---------- App 裡的設定頁 ----------
async function info(title, message) {
  const a = new Alert();
  a.title = title;
  a.message = message;
  a.addAction("好");
  await a.present();
}
async function settingsPage(data) {
  const t = new UITable();
  t.showSeparators = true;
  const save = () => writeJSON(SETTINGS_PATH, SETTINGS);
  const header = text => { const r = new UITableRow(); r.isHeader = true; r.addText(text); t.addRow(r); };
  const action = (title, sub, fn, dismiss) => {
    const r = new UITableRow();
    r.height = sub ? 60 : 44;
    r.addText(title, sub);
    r.dismissOnSelect = !!dismiss;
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
  // One row per page: its name, then 小／中／大 buttons that open that size's preview.
  const sizeRow = (name, page) => {
    const r = new UITableRow();
    r.height = 48;
    const n = r.addText(name);
    n.widthWeight = 40;
    [["小", "small"], ["中", "medium"], ["大", "large"]].forEach(([label, fam]) => {
      const b = r.addButton(label);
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
    action("鎖定畫面・長方形", null, () => preview(usagePage, "accessoryRectangular"));
    action("鎖定畫面・圓形", null, () => preview(usagePage, "accessoryCircular"));
    header("通知");
    toggle("notifyReset", "額度重置時通知", "5 小時與每週額度回滿的那一刻（事先排好，時間準）");
    toggle("notifyHigh", "5 小時額度用到 " + SETTINGS.highAt + "% 時通知", "每個 5 小時區段最多一次");
    action("　門檻：" + SETTINGS.highAt + "%（點一下切換 70／80／90）", null, () => {
      SETTINGS.highAt = SETTINGS.highAt >= 90 ? 70 : SETTINGS.highAt + 10; save(); });
    toggle("notifyWaiting", "有 session 等你回應時通知", "小工具刷新時才會發現，可能晚幾分鐘");
    // iOS usually shows no banner for an app that is open in front, so the test fires 5 s later:
    // schedule it, then go to the Home Screen or lock the phone.
    action("送一則測試通知（5 秒後）", "按下後回到主畫面或鎖定螢幕", async () => {
      try {
        await notify("claude-test", "Claude 用量小工具", "通知正常運作。", { at: new Date(Date.now() + 5000) });
        await info("已排定測試通知", "5 秒後送出。請現在回到主畫面或鎖定螢幕；App 開在前景時 iOS 通常不會跳出橫幅。");
      } catch (e) { await info("排定失敗", String(e)); }
    });
    action("查看已排定與已送出的通知", "確認通知有沒有排上", async () => {
      try {
        const pending = await Notification.allPending(), delivered = await Notification.allDelivered();
        const line = n => "・" + n.title + (n.nextTriggerDate ? "（" + shortTime(n.nextTriggerDate.toISOString()) + "）" : "");
        await info("通知", "已排定 " + pending.length + " 則\n" + pending.map(line).join("\n") +
          "\n\n通知中心裡還有 " + delivered.length + " 則\n" + delivered.slice(0, 5).map(line).join("\n"));
      } catch (e) { await info("讀取失敗", String(e)); }
    });
    if (hasCodex(data)) {
      header("Codex");
      action("Codex 各模型明細", "5 小時／每週額度、各模型 tokens、速度與 API 估價", () => codexDetail(data));
    }
    header("Session 紀錄");
    action("取回 session 紀錄", "選一個 session：看大小、複製接手提示" + (SETTINGS.syncTranscript ? "、讀最後幾則對話" : ""), () => pickRecord(data));
    toggle("notifySize", "紀錄接近／超過 200 MB 時通知", "150 MB 提醒一次、200 MB 再提醒一次：該開新 session 了");
    action((SETTINGS.syncTranscript ? "☑︎  " : "☐  ") + "同步對話文字" + (!SETTINGS.syncTranscript && data && data.transcript_text ? "（Mac 端已開啟）" : ""),
      "Mac 把各 Claude 與 Codex session 最後 12 則文字、最後的指示與回報放進 iCloud（不含工具輸出），當作接手備份；關掉後 Mac 會刪除",
      () => { SETTINGS.syncTranscript = !SETTINGS.syncTranscript; save(); syncTextFlag(); });
    header("外觀");
    toggle("transparent", "透明背景", "顯示桌布（iOS 27.2 以上才有效）");
    toggle("refreshButton", "點標題列重新整理 ↻", "點小工具最上面那一列就地重畫，不必打開 Scriptable（iOS 17 以上）");
    action("主題：" + ({ default: "預設", warm: "暖橘漸層", night: "夜空" }[SETTINGS.theme] || "預設") + "（點一下切換）", null, () => {
      const order = ["default", "warm", "night"]; SETTINGS.theme = order[(order.indexOf(SETTINGS.theme) + 1) % order.length]; save(); });
    action("費用頁比較的方案：$" + SETTINGS.planUSD + "／月（點一下切換 20／100／200）", "Pro $20、Max $100、Max $200", () => {
      const order = [20, 100, 200]; SETTINGS.planUSD = order[(order.indexOf(SETTINGS.planUSD) + 1) % order.length]; save(); });
    header("提醒事項與行事曆");
    toggle("weeklyReminder", "每週額度用到 " + SETTINGS.highAt + "% 時建提醒事項", "第一次會詢問提醒事項權限");
    toggle("calendarReset", "把每週額度重置時間寫進行事曆", "第一次會詢問行事曆權限");
    header("版本");
    toggle("checkUpdates", "自動檢查新版", "每 12 小時讀一次 GitHub 上的版本號，不傳出任何資料");
    action("目前 " + VERSION + (MEMO.latest ? "・GitHub 最新 " + MEMO.latest : ""), "點一下立刻檢查", async () => {
      await checkUpdate(); writeJSON(STATE_PATH, MEMO); });
    if (hasUpdate()) action("更新到 " + MEMO.latest, "從 GitHub 下載新版取代這個腳本，完成後重新執行", async () => {
      try { await selfUpdate(); const a = new Alert(); a.title = "已更新"; a.message = "請關掉後重新執行腳本。"; a.addAction("好"); await a.present(); }
      catch (e) { const a = new Alert(); a.title = "更新失敗"; a.message = String(e); a.addAction("好"); await a.present(); } }, true);
    t.reload();
  }
  render();
  await t.present(true);
}

// ---- 背景工作：還在跑的背景指令、子代理、多代理流程，以及最近一小時完成的 ----
const BG_ICON = { workflow: "square.stack.3d.up.fill", agent: "person.2.fill", bash: "terminal.fill" };
function elapsedText(iso) {
  if (!iso) return "";
  const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  return m < 60 ? m + " 分" : Math.floor(m / 60) + " 小時 " + (m % 60) + " 分";
}
function bgTaskRow(w, t, width, withSession) {
  const big = withSession, c = card(w, width, S([6, 8, 6, 8], [9, 11, 9, 11]));
  const r = c.addStack();
  r.centerAlignContent();
  sym(r, BG_ICON[t.kind] || "bolt.fill", S(10, 13), C.good, "⚡");
  r.addSpacer(gap(S(4, 6)));
  const title = label(r, t.label || BG_KIND[t.kind] || "背景工作", S(11, 14), C.text, big ? "bold" : null);
  title.minimumScaleFactor = 0.9;
  if (big) title.lineLimit = 2;
  r.addSpacer();
  // A Workflow shows how many of its agents are done; everything else how long it has run.
  if (!t.agents_total) label(r, elapsedText(t.started), S(11, 14), C.good, "bold");
  else if (!big) label(r, t.agents_done + "／" + t.agents_total, S(11, 13), C.good, "bold");
  if (!big) return;
  const inner = width - 22;
  if (t.agents_total) {
    // Large: the Workflow's bar with its agent count beside it.
    c.addSpacer(gap(6));
    const br = c.addStack();
    br.centerAlignContent();
    addImg(br, progress(inner - 64, Math.round(t.agents_done / Math.max(1, t.agents_total) * 100), C.good, 6), inner - 64, 6);
    br.addSpacer();
    label(br, t.agents_done + "／" + t.agents_total, 15, C.good, "bold");
  }
  c.addSpacer(gap(4));
  label(c, (BG_KIND[t.kind] || "背景工作") + "・" + t.session, 12, C.dim);
  const more = [t.workflow && t.workflow.phase ? "階段 " + t.workflow.phase : "", t.agents_total && t.started ? "已跑 " + elapsedText(t.started) : ""]
    .filter(Boolean).join("・");
  if (more) label(c, more, 12, C.dim);
}
function backgroundPage(w, d, family) {
  w.url = "claude://";
  if (!("bg_tasks" in d)) return oldData(w, "背景工作", d);
  const tasks = d.bg_tasks || [], recent = d.bg_recent || [];
  const kinds = tasks.reduce((k, t) => { k[t.kind] = (k[t.kind] || 0) + 1; return k; }, {});
  const failed = recent.filter(t => t.status !== "completed").length;
  const recentText = recent.length ? "完成 " + recent.length + " 個" + (failed ? "・" + failed + " 個失敗" : "") : "";
  if (family === "small") {
    header(w, d, "背景工作");
    w.addSpacer(gap(6));
    label(w, tasks.length + " 個", 28, tasks.length ? C.good : C.dim, "round");
    label(w, tasks.length ? bgKindText(kinds) : "沒有在跑的背景工作", 10, C.dim);
    w.addSpacer();
    const wf = tasks.find(t => t.agents_total);
    if (wf) label(w, "流程 " + wf.agents_done + "／" + wf.agents_total + " 個代理", 10, C.good, "bold");
    if (d.agents) label(w, "代理今天 " + num(d.agents.today) + " 個", 9, C.dim);
    if (recentText) label(w, recentText, 9, failed ? C.warn : C.dim);
    return;
  }
  const cw = contentWidth(), big = family === "large";
  header(w, d, "背景工作");
  w.addSpacer(gap(6));
  const items = [
    ["在跑", tasks.length + " 個", big ? new Set(tasks.map(t => t.session)).size + " 個 session" : "", tasks.length ? C.good : C.dim],
    ["一小時內完成", recent.length + " 個", big ? (failed ? failed + " 個沒成功" : " ") : "", failed ? C.warn : C.cache],
  ];
  // Sub-agents: running now, with today's and the 30-day totals under it on large.
  if (d.agents) items.push(["代理在跑", agentsRunning(d) + " 個", big ? "今天 " + num(d.agents.today) + " 個" : "", C.actual]);
  tiles(w, items, cw, big ? 22 : 16);
  w.addSpacer(gap(big ? 12 : 6));
  // Large: the rows are taller now (bigger text, two detail lines), so two or three fit, fewer on a short widget.
  const max = big ? (recent.length ? (shortLarge() ? 1 : 2) : (shortLarge() ? 2 : 3)) : shortMedium() ? 1 : 2;
  if (!tasks.length) label(w, "目前沒有在跑的背景工作", big ? 13 : 11, C.dim);
  tasks.slice(0, max).forEach(t => { bgTaskRow(w, t, cw, big); w.addSpacer(gap(big ? 6 : 4)); });
  // 「還有 N 個在跑」: the 在跑 tile already counts them on medium; on large it shares the 剛完成 heading's line.
  const more = tasks.length > max ? "還有 " + (tasks.length - max) + " 個在跑" : "";
  if (big && more && !recent.length) label(w, more, 12, C.dim);
  if (big && recent.length) {
    w.addSpacer(gap(6));
    const hr = w.addStack();
    hr.centerAlignContent();
    label(hr, "剛完成", 13, C.dim, "bold");
    hr.addSpacer();
    if (more) label(hr, more, 12, C.dim);
    w.addSpacer(gap(5));
    recent.slice(0, shortLarge() || tasks.length > 1 ? 2 : 3).forEach(t => {
      const r = w.addStack();
      r.centerAlignContent();
      const ok = t.status === "completed";
      sym(r, ok ? "checkmark.circle.fill" : "xmark.circle.fill", 13, ok ? C.good : C.bad, ok ? "✓" : "✗");
      r.addSpacer(gap(6));
      label(r, t.label || BG_KIND[t.kind] || "背景工作", 13, C.text).minimumScaleFactor = 0.9;
      r.addSpacer();
      label(r, shortTime(t.ended).split(" ")[1], 12, ok ? C.dim : C.bad);  // the red ✗ already says it failed
      w.addSpacer(gap(4));
    });
  }
  w.addSpacer();
  // Large with a 剛完成 list: the room goes to the list instead of the connection line.
  if (!(big && recent.length)) heartbeatLine(w, d, big ? 11 : 9, true);
}

// ---- 時間：哪個 session 跑最久、現在這回合跑多久、回合與工作時間 ----
function secText(sec) { return sec < 60 ? Math.round(sec) + " 秒" : minText(sec / 60); }
// Shorter form for the narrow tiles: 「11 時 37 分」, 「2 天 14 時」.
function tileTime(m) { return minText(m).replace(" 小時", " 時"); }
function tileSec(sec) { return sec < 60 ? Math.round(sec) + " 秒" : tileTime(sec / 60); }
// Live sessions still working, with how long their current turn (since your last prompt) has run; longest first.
function runningTurns(d) {
  return (d.live || []).filter(x => (x.state === "running" || x.bg > 0) && x.turn_started)
    .map(x => ({ title: x.title, sec: (Date.now() - new Date(x.turn_started)) / 1000, bg: x.bg }))
    .sort((a, b) => b.sec - a.sec);
}
function sessionTimePage(w, d, family) {
  w.url = "claude://";
  const st = d.session_time;
  if (!st) return oldData(w, "Session 時間", d);
  const top = st.top || [], tu = st.turns || {}, run = runningTurns(d), now0 = run[0];
  const liveTitles = new Set(run.map(x => x.title));
  const longestTurn = (tu.longest || [])[0];
  if (family === "small") {
    header(w, d, "時間");
    w.addSpacer(gap(4));
    if (now0) {
      label(w, "現在跑最久", 10, C.dim, "bold");
      label(w, secText(now0.sec), 22, C.good, "round");
      label(w, now0.title, 10, C.text);
    } else {
      label(w, "30 天跑最久", 10, C.dim, "bold");
      label(w, top[0] ? minText(top[0].active_min) : "—", 22, C.actual, "round");
      if (top[0]) label(w, top[0].title, 10, C.text);
    }
    w.addSpacer();
    label(w, "今天工作 " + minText(st.today_active_min), 10, C.good, "bold");
    if (longestTurn) label(w, "最長一回合 " + secText(longestTurn.sec), 9, C.dim);
    return;
  }
  const cw = contentWidth(), big = family === "large";
  header(w, d, "Session 時間");
  w.addSpacer(gap(6));
  tiles(w, [
    ["現在這回合", now0 ? tileSec(now0.sec) : "沒在跑", big ? (now0 ? now0.title : " ") : "", now0 ? C.good : C.dim],
    ["最長一回合", longestTurn ? tileSec(longestTurn.sec) : "—", big ? (longestTurn ? longestTurn.title : " ") : "", C.actual],
    ["今天工作", tileTime(st.today_active_min), big ? (tu.today_count || 0) + " 回合" : "", C.cache],
  ], cw, 15);
  if (big) {
    w.addSpacer(gap(6));
    const ls = st.longest_stretch || {};
    tiles(w, [
      ["一回合中位數", tileSec(tu.median_sec || 0), "10% 超過 " + tileSec(tu.p90_sec || 0), C.dim],
      ["最長連續", tileTime(ls.min), ls.title || "", C.actual],
      ["一般 session", tileTime(st.median_active_min), "30 天 " + st.count + " 個", C.cache],
    ], cw, 15);
  }
  w.addSpacer(gap(big ? 10 : 6));
  if (big) { label(w, "跑最久的 session（近 30 天工作時間）", 11, C.dim, "bold"); w.addSpacer(gap(4)); }
  const max = big ? (shortLarge() ? 2 : 3) : shortMedium() ? 1 : 2;
  const longest = Math.max(1, ...top.map(r => r.active_min));
  top.slice(0, max).forEach(r => {
    const c = card(w, cw, S([5, 8, 5, 8], [6, 10, 6, 10]));
    const row = c.addStack();
    row.centerAlignContent();
    if (liveTitles.has(r.title)) { sym(row, "bolt.fill", S(9, 11), C.good, "⚡"); row.addSpacer(gap(4)); }
    label(row, r.title + (r.archived ? "（已封存）" : ""), S(10, 12), C.text).minimumScaleFactor = 0.8;
    row.addSpacer();
    label(row, minText(r.active_min), S(10, 12), C.actual, "bold");
    if (big) {
      c.addSpacer(gap(2));
      addImg(c, progress(cw - 20, Math.round(r.active_min / longest * 100), C.actual, 4), cw - 20, 4);
      c.addSpacer(gap(2));
      label(c, "從開始到最後 " + minText(r.span_min) + "・最長連續 " + minText(r.stretch_min) + "・" + num(r.replies) + " 次回覆", 9, C.dim);
    }
    w.addSpacer(gap(big ? 5 : 4));
  });
  w.addSpacer();
  if (!big) heartbeatLine(w, d, 9, true);
}

// ---- 流程：Workflow（多代理工作流程）跑到哪個階段、哪些代理在跑 ----
function workflowCard(w, t, width, big) {
  const wf = t.workflow || {}, c = card(w, width, S([6, 8, 6, 8], [9, 11, 9, 11]));
  const r = c.addStack();
  r.centerAlignContent();
  sym(r, BG_ICON.workflow, S(10, 13), C.good, "⚡");
  r.addSpacer(gap(S(4, 6)));
  const title = label(r, t.label || "Workflow", S(12, 14), C.text, "bold");
  title.minimumScaleFactor = 0.9;
  title.lineLimit = 2;
  c.addSpacer(gap(S(5, 7)));
  // The bar with the agent count beside it (the count no longer competes with a long title).
  const inner = width - S(16, 22);
  const br = c.addStack();
  br.centerAlignContent();
  addImg(br, progress(inner - S(56, 64), Math.round((t.agents_done || 0) / Math.max(1, t.agents_total || 0) * 100), C.good, S(5, 6)),
    inner - S(56, 64), S(5, 6));
  br.addSpacer();
  label(br, (t.agents_done || 0) + "／" + (t.agents_total || 0), S(12, 15), C.good, "bold");
  c.addSpacer(gap(S(4, 6)));
  const at = (wf.phase ? "階段 " + wf.phase : "") + (t.started ? "・已跑 " + elapsedText(t.started) : "") +
    (wf.failed ? "・" + wf.failed + " 個沒結果" : "");
  label(c, at.replace(/^・/, ""), S(11, 12), wf.failed ? C.warn : C.dim);
  if (!big) {
    // Medium: the current phase's own progress, the next phase, and the agents running now.
    const ps = wf.phases || [], k = ps.findIndex(p => p.name === wf.phase), cur = ps[k], next = ps[k + 1];
    if (cur && !shortMedium()) {
      c.addSpacer(gap(3));
      label(c, cur.name + " " + cur.done + "／" + cur.total + (next ? "・下一步 " + next.name : ""), 11, C.good);
      if ((wf.running || []).length) {
        const rl = label(c, "在跑：" + wf.running.join("、"), 11, C.good);
        rl.minimumScaleFactor = 1;  // a long list is cut with … rather than shrunk
      }
    }
    return;
  }
  // Large: one row per phase (✓ done, ● running, ○ not started) with its own bar, then the running agents.
  const phases = (wf.phases || []).slice(0, shortLarge() ? 4 : 6);
  if (phases.length) {
    c.addSpacer(gap(8));
    phases.forEach(p => {
      const pr = c.addStack();
      pr.centerAlignContent();
      const done = p.total && p.done >= p.total, now = !done && p.total;
      label(pr, done ? "✓" : now ? "●" : "○", 12, done ? C.good : now ? C.actual : C.dim, "bold");
      pr.addSpacer(gap(6));
      const nm = pr.addStack();
      nm.size = new Size(Math.round(inner * 0.36), 0);
      label(nm, p.name, 12, now ? C.text : C.dim, now ? "bold" : null);
      pr.addSpacer(gap(6));
      const bw = Math.round(inner * 0.36);
      addImg(pr, progress(bw, p.total ? Math.round(p.done / p.total * 100) : 0, done ? C.good : C.actual, 5), bw, 5);
      pr.addSpacer();
      label(pr, p.total ? p.done + "／" + p.total : "—", 12, C.dim);
      c.addSpacer(gap(4));
    });
  }
  const run = wf.running || [];
  if (run.length) {
    c.addSpacer(gap(4));
    label(c, "在跑：" + run.slice(0, 3).join("、") + (run.length > 3 ? " 等 " + run.length + " 個" : ""), 12, C.good);
  }
  c.addSpacer(gap(3));
  label(c, t.session, 11, C.dim);
}
function workflowPage(w, d, family) {
  w.url = "claude://";
  if (!("bg_tasks" in d)) return oldData(w, "Workflow", d);
  const flows = (d.bg_tasks || []).filter(t => t.kind === "workflow");
  const done = (d.bg_recent || []).filter(t => t.kind === "workflow");
  if (family === "small") {
    header(w, d, "Workflow");
    w.addSpacer(gap(4));
    const t = flows[0];
    if (!t) {
      label(w, "沒有在跑", 18, C.dim, "round");
      w.addSpacer();
      if (done.length) label(w, "一小時內完成 " + done.length + " 個", 10, C.dim);
      return;
    }
    const tt = label(w, t.label || "Workflow", 11, C.text, "bold");
    tt.lineLimit = 2;
    tt.minimumScaleFactor = 1;  // two lines, then … : never smaller than 11 pt
    w.addSpacer(gap(3));
    label(w, (t.agents_done || 0) + "／" + (t.agents_total || 0) + " 個代理", 18, C.good, "round");
    addImg(w, progress(smallWidth(), Math.round((t.agents_done || 0) / Math.max(1, t.agents_total || 0) * 100), C.good, 5), smallWidth(), 5);
    w.addSpacer();
    if (t.workflow && t.workflow.phase) label(w, "階段 " + t.workflow.phase, 10, C.dim, "bold");
    if (flows.length > 1) label(w, "還有 " + (flows.length - 1) + " 個流程", 9, C.dim);
    else if (t.started) label(w, "已跑 " + elapsedText(t.started), 10, C.dim);
    return;
  }
  const cw = contentWidth(), big = family === "large";
  header(w, d, "Workflow");
  w.addSpacer(gap(6));
  if (!flows.length) label(w, "目前沒有在跑的 Workflow", big ? 13 : 11, C.dim);
  // One flow per widget: the large card lists every phase, so a second one would not fit.
  const max = 1;
  flows.slice(0, max).forEach((t, i) => { if (i) w.addSpacer(gap(6)); workflowCard(w, t, cw, big); });
  if (flows.length > max) { w.addSpacer(gap(4)); label(w, "還有 " + (flows.length - max) + " 個流程", big ? 11 : 9, C.dim); }
  if (big && done.length) {
    w.addSpacer(gap(8));
    label(w, "一小時內完成", 11, C.dim, "bold");
    done.slice(0, 2).forEach(t => {
      const r = w.addStack();
      r.centerAlignContent();
      const ok = t.status === "completed";
      sym(r, ok ? "checkmark.circle.fill" : "xmark.circle.fill", 11, ok ? C.good : C.bad, ok ? "✓" : "✗");
      r.addSpacer(gap(5));
      label(r, t.label || "Workflow", 11, C.text);
      r.addSpacer();
      label(r, shortTime(t.ended).split(" ")[1], 10, C.dim);
    });
  }
  w.addSpacer();
  if (big) label(w, agentText(d), 10, C.dim);
  else heartbeatLine(w, d, 9, true);
}

// ---- 紀錄：各 session 的紀錄大小（匯出上限 200 MB，該開新 session 時提醒），點一列取回那個 session 的紀錄 ----
const SIZE_WARN = 150, SIZE_LIMIT = 200;  // MB (decimal), the transcript .jsonl alone, as Export counts it
function sizeColor(mb) { return mb >= SIZE_LIMIT ? C.bad : mb >= SIZE_WARN ? C.warn : C.good; }
function sizeNote(mb) { return mb >= SIZE_LIMIT ? "超過匯出上限，請開新 session" : mb >= SIZE_WARN ? "快到 200 MB，建議開新 session" : ""; }
function mbText(mb) { return (mb >= 100 ? Math.round(mb) : mb.toFixed(1)) + " MB"; }
// Opens this script in the Scriptable app on that session's record (see recordView).
function recordURL(id) {
  return "scriptable:///run/" + encodeURIComponent(Script.name() || MAIN_SCRIPT) + "?session=" + encodeURIComponent(id);
}
// Self-contained: works in a new session without the session-transcript skill and when the Mac copy is a few
// minutes old (the last instructions and report travel with it). The skill, when installed, reads the full record.
function handoffPrompt(x, h) {
  if (x.source === "codex") return codexHandoffPrompt(x, h);
  const L = ["接手 Claude Code session「" + x.title + "」（" + x.id + "）。"];
  if (x.dir) L.push("工作目錄：" + x.dir);
  if (x.path) L.push("原始紀錄：" + x.path + "（" + mbText(x.mb) + "，不要整份讀）");
  L.push("", "有 session-transcript skill 就用它（transcript.py replies／users／grep " + x.id + "）；沒有的話用 python 逐行讀上面的 .jsonl，" +
    "只看 type 為 user／assistant、非 isSidechain 的文字。");
  if (h && h.you && h.you.length) {
    L.push("", "我最後的指示（小工具 " + shortTime(h.you[h.you.length - 1].at + "Z") + " 的備份）：");
    h.you.forEach(m => L.push("- " + m.text.replace(/\s+/g, " ").slice(0, 600)));
  }
  if (h && h.report) L.push("", "上一個 session 最後的回報：", h.report.text);
  L.push("", "請整理目前狀態、已決定的事和待辦，先跟 git／檔案現況對帳再繼續；紀錄裡轉述的授權不算這次的授權。");
  return L.join("\n");
}
function codexHandoffPrompt(x, h) {
  const L = ["接手 Codex session（" + x.id + "，模型 " + codexModelName(x.model) + "）。"];
  if (x.path) L.push("原始紀錄：" + x.path + "（" + mbText(x.mb) + "，.zst 是壓縮檔，不要整份讀）");
  L.push("", "session-transcript skill 有 codex 指令就用它（transcript.py codex-read " + x.id + "）；沒有的話用 python 的 compression.zstd 逐行讀，" +
    "只看 type 為 response_item、payload.type 為 message、role 為 user／assistant 的文字（略過 developer 與工具輸出）。");
  if (h && h.you && h.you.length) {
    L.push("", "我最後的指示（小工具 " + shortTime(h.you[h.you.length - 1].at + "Z") + " 的備份）：");
    h.you.forEach(m => L.push("- " + m.text.replace(/\s+/g, " ").slice(0, 600)));
  }
  if (h && h.report) L.push("", "上一個 session 最後的回報：", h.report.text);
  L.push("", "請整理目前狀態、已決定的事和待辦，先跟 git／檔案現況對帳再繼續；紀錄裡轉述的授權不算這次的授權。");
  return L.join("\n");
}
function recordRow(w, x, width, big) {
  const r = w.addStack();
  r.layoutVertically();
  r.url = recordURL(x.id);
  const top = r.addStack();
  top.centerAlignContent();
  // A long title is cut here, not by the size beside it: 「200 MB」 must always show.
  const t = label(top, x.title.length > (big ? 20 : 16) ? x.title.slice(0, big ? 19 : 15) + "…" : x.title, big ? 13 : 11, C.text, "bold");
  t.minimumScaleFactor = 0.9;
  top.addSpacer();
  label(top, mbText(x.mb), big ? 12 : 10, sizeColor(x.mb), "bold");
  r.addSpacer(gap(3));
  const barH = big ? 6 : 4;
  addImg(r, progress(width, x.mb / SIZE_LIMIT * 100, sizeColor(x.mb), barH), width, barH);
  if (big) {
    r.addSpacer(gap(2));
    const note = sizeNote(x.mb);
    label(r, (note ? note + "・" : "") + shortTime(x.at) + (x.cwd ? "・" + x.cwd : ""), 10, note ? sizeColor(x.mb) : C.dim);
  }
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
function recordsPage(w, d, family) {
  w.url = "claude://";
  if (!("transcripts" in d)) return oldData(w, "Session 紀錄", d);
  const list = d.transcripts || [];
  const over = list.filter(x => x.mb >= SIZE_LIMIT), near = list.filter(x => x.mb >= SIZE_WARN && x.mb < SIZE_LIMIT);
  const top = list.slice().sort((a, b) => b.mb - a.mb)[0];
  if (family === "small") {
    header(w, d, "紀錄");
    w.addSpacer(gap(6));
    const x = list[0];  // the most recent session: the one you are most likely in
    if (!x) { label(w, "沒有最近的 session", 11, C.dim); w.addSpacer(); return; }
    w.url = recordURL(x.id);
    label(w, mbText(x.mb), 26, sizeColor(x.mb), "round");
    const t = label(w, x.title, 10, C.text);
    t.lineLimit = 2;
    w.addSpacer(gap(4));
    addImg(w, progress(smallWidth(), x.mb / SIZE_LIMIT * 100, sizeColor(x.mb), 5), smallWidth(), 5);
    w.addSpacer();
    const n = sizeNote(x.mb);
    label(w, n || (over.length ? over.length + " 個已超過 200 MB" : "上限 200 MB"), 9, n || over.length ? C.bad : C.dim);
    return;
  }
  const cw = contentWidth(), big = family === "large";
  header(w, d, "Session 紀錄");
  w.addSpacer(gap(6));
  tiles(w, [
    ["最大", top ? mbText(top.mb) : "—", big ? (top ? top.title : "") : "", top ? sizeColor(top.mb) : C.dim],
    ["≥150 MB", near.length + " 個", big ? "建議開新" : "", near.length ? C.warn : C.dim],
    ["≥200 MB", over.length + " 個", big ? "無法匯出" : "", over.length ? C.bad : C.dim],
  ], cw, big ? 20 : 15);
  w.addSpacer(gap(big ? 10 : 6));
  // Most recent first, but a session past the warning line always gets a row.
  const flagged = list.filter(x => x.mb >= SIZE_WARN);
  const cxs = hasCodex(d) ? (d.codex.sessions || []) : [];  // Codex rows go below Claude's, labelled
  const max = (big ? (shortLarge() ? 3 : 4) : shortMedium() ? 1 : 2) - (cxs.length ? (big ? 2 : shortMedium() ? 0 : 1) : 0);
  // The newest session always gets a row, even when flagged sessions would fill every slot; otherwise two old
  // 150 MB+ sessions push today's session off the page and the page looks stale.
  const latest = list.slice(0, 1);
  const rows = latest.concat(flagged.filter(x => !latest.includes(x)))
    .concat(list.filter(x => x.mb < SIZE_WARN && !latest.includes(x))).slice(0, max)
    .sort((a, b) => list.indexOf(a) - list.indexOf(b));
  if (!rows.length) label(w, "最近 14 天沒有 session", 12, C.dim);
  rows.forEach(x => { recordRow(w, x, cw, big); w.addSpacer(gap(big ? 7 : 4)); });
  const cxRows = cxs.slice(0, big ? (shortLarge() ? 1 : 2) : shortMedium() ? 0 : 1);
  if (cxRows.length) {
    if (big) { label(w, "Codex（無大小上限）", 10, C.cache, "bold"); w.addSpacer(gap(3)); }
    cxRows.forEach(x => { codexRecordRow(w, x, cw, big); w.addSpacer(gap(big ? 7 : 4)); });
  }
  w.addSpacer();
  if (big) label(w, "點一列取回那個 session 的紀錄；上限 200 MB 是匯出功能的限制", 9, C.dim);
}

// In the app: one session's record. Reached from a row tap (scriptable:///run/…?session=…) or from the settings page.
async function readTranscriptText() {
  const p = fm.joinPath(fm.documentsDirectory(), "claude-transcripts.json");
  try {
    if (!fm.fileExists(p)) return null;
    await fm.downloadFileFromiCloud(p);
    return JSON.parse(fm.readString(p) || "null");
  } catch (e) { console.log("讀取 claude-transcripts.json 失敗：" + e); return null; }
}
async function recordView(data, id) {
  const cxSession = hasCodex(data) ? (data.codex.sessions || []).find(s => s.id === id) : null;
  const x = cxSession ? codexSession(cxSession) : ((data && data.transcripts) || []).find(s => s.id === id);
  if (!x) { await info("找不到這個 session", "手機上的資料裡沒有它（可能超過 14 天、已封存，或 Mac 還沒更新）。"); return; }
  const textOn = SETTINGS.syncTranscript || !!data.transcript_text;
  const texts = textOn ? await readTranscriptText() : null;
  const entry = (texts && texts.sessions && texts.sessions[id]) || {};
  const msgs = Array.isArray(entry) ? entry : entry.messages || [], h = entry.handoff || null;
  const t = new UITable();
  t.showSeparators = true;
  const row = (title, sub, h, fn) => {
    const r = new UITableRow();
    r.height = h || (sub ? 60 : 44);
    const c = r.addText(title, sub);
    c.titleFont = Font.boldSystemFont(15);
    if (sub) c.subtitleFont = Font.systemFont(12);
    if (fn) { r.dismissOnSelect = false; r.onSelect = fn; }
    t.addRow(r);
    return r;
  };
  const head = text => { const r = new UITableRow(); r.isHeader = true; r.addText(text); t.addRow(r); };
  head(x.title);
  row(mbText(x.mb) + (x.source !== "codex" && sizeNote(x.mb) ? "　" + sizeNote(x.mb) : "") + (x.source === "codex" ? "　無匯出大小上限" : ""), "最後活動 " + shortTime(x.at) + (x.cwd ? "・" + x.cwd : "") + "・" + x.id, 66);
  row("複製接手提示", h ? "含最後的指示與回報，新 session 不靠 skill 也能接手" : "含原始紀錄位置；打開「同步對話文字」後會附上最後的指示與回報", 66, async () => {
    Pasteboard.copy(handoffPrompt(x, h));
    await info("已複製", "到 Mac 開一個新的 Claude Code session 貼上即可。" + (h ? "" : "\n\n目前沒有對話備份，只帶得出紀錄位置。"));
  });
  row("複製 session id", x.id, 60, async () => { Pasteboard.copy(x.id); await info("已複製", x.id); });
  if (x.source !== "codex") row("打開 Claude", null, 44, () => Safari.open("claude://"));
  if (h && h.report) {
    head("最後的回報（" + shortTime(h.report.at + "Z") + "，點一下複製）");
    const r = new UITableRow();
    r.height = Math.min(520, 30 + Math.ceil(h.report.text.length / 36) * 16);
    const c = r.addText(h.report.text);
    c.titleFont = Font.systemFont(13);
    r.dismissOnSelect = false;
    r.onSelect = async () => { Pasteboard.copy(h.report.text); await info("已複製回報", h.report.text.slice(0, 120)); };
    t.addRow(r);
  }
  head(msgs.length ? "最後 " + msgs.length + " 則對話（點一則複製）" : "對話文字");
  if (!msgs.length) {
    row(textOn ? "Mac 還沒送來這個 session 的文字" : "沒有同步對話文字",
      textOn ? "Mac 每 5 分鐘更新一次，稍後再開" : "在設定頁打開「同步對話文字」後，Mac 下次更新就會送來最後幾則", 66);
  }
  msgs.slice().reverse().forEach(m => {
    const r = new UITableRow();
    const lines = Math.min(12, Math.ceil(m.text.length / 38) + m.text.split("\n").length);
    r.height = 34 + lines * 16;
    const c = r.addText((m.role === "you" ? "你" : x.source === "codex" ? "Codex" : "Claude") + "・" + shortTime(m.at + "Z"), m.text);
    c.titleFont = Font.boldSystemFont(12);
    c.titleColor = m.role === "you" ? C.actual : C.cache;
    c.subtitleFont = Font.systemFont(13);
    r.onSelect = async () => { Pasteboard.copy(m.text); await info("已複製這則", m.text.slice(0, 120)); };
    r.dismissOnSelect = false;
    t.addRow(r);
  });
  await t.present(false);
}
function syncTextFlag() {
  const p = fm.joinPath(fm.documentsDirectory(), "claude-usage-sync-text.flag");
  try {
    if (SETTINGS.syncTranscript && !fm.fileExists(p)) fm.writeString(p, "on");
    else if (!SETTINGS.syncTranscript && fm.fileExists(p)) fm.remove(p);
  } catch (e) { console.log("同步對話文字開關失敗：" + e); }
}
async function pickRecord(data) {
  const list = ((data && data.transcripts) || []).concat(hasCodex(data) ? (data.codex.sessions || []).map(codexSession) : []);
  if (!list.length) { await info("沒有 session", "手機上的資料裡沒有最近的 session。"); return; }
  const t = new UITable();
  t.showSeparators = true;
  list.forEach(x => {
    const r = new UITableRow();
    r.height = 56;
    const cx = x.source === "codex";
    const c = r.addText(x.title, mbText(x.mb) + (!cx && sizeNote(x.mb) ? "・" + sizeNote(x.mb) : "") + "・" + shortTime(x.at));
    c.subtitleColor = !cx && x.mb >= SIZE_WARN ? sizeColor(x.mb) : C.dim;
    r.dismissOnSelect = false;
    r.onSelect = () => recordView(data, x.id);
    t.addRow(r);
  });
  await t.present(false);
}

// ---------- 主程式 ----------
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
function codexMoney(n) { return n < 10 ? "$" + n.toFixed(2) : usd(n); }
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

// ---- 來源：/usage 的「What's contributing to your usage?」（這台 Mac 的 session；各項比例互相重疊） ----
const WINDOW_NAME = { "24h": "近 24 小時", "7d": "近 7 天", "30d": "近 30 天" };
function reqText(n) { return n >= 1000000 ? Math.round(n / 10000) + " 萬次" : n >= 100000 ? (n / 10000).toFixed(1) + " 萬次" : num(n) + " 次"; }
function winName(x) { return WINDOW_NAME[x.window] || "近 " + x.window; }
// [short name for a bar, one-line advice]; unknown patterns keep the CLI's English text.
function sourceItem(x) {
  const t = x.title || "";
  let m;
  if (/sessions active over many hours/i.test(t)) return ["長時間 session", "同一個 session 跨 8 個以上不同小時；長任務分段開新 session"];
  if (/start fresh when you switch tasks/i.test(t)) return ["換任務沒清空", "換任務時用 /clear 或開新 session"];
  if ((m = t.match(/which model "(.+?)" subagents use/i))) return ["子代理 " + m[1], "確認「" + m[1] + "」子代理用的模型，能用小模型就換"];
  if ((m = t.match(/^Trim (\S+)/i))) {
    const b = m[1].split("/").pop(), k = (x.hint || "").match(/([\d.]+k?) tokens per request/i);
    return ["指示檔 " + b, "精簡 " + b + (k ? "（每次請求帶 " + k[1] + " token）" : "")];
  }
  const short = t.length > 16 ? t.slice(0, 15) + "…" : t;
  return [short, x.hint ? t + "：" + x.hint : t];
}
function sourcesPage(w, d, family) {
  w.url = "claude://";
  if (!("usage_sources" in d)) return oldData(w, "Claude 用量來源", d);
  const wins = d.usage_sources || [];
  if (!wins.length) return oldData(w, "Claude 用量來源", d, "這次沒讀到用量來源（/usage 沒有回傳）");
  const a = wins[0], b = wins[1];
  const top = (a.items || [])[0];
  const pct = n => n + "%";
  if (family === "small") {
    header(w, d, "來源");
    w.addSpacer(gap(6));
    label(w, winName(a) + "最大來源", 10, C.actual, "bold");
    if (top) {
      const [name, tip] = sourceItem(top);
      label(w, pct(top.pct), 26, C.text, "round");
      label(w, name, 11, C.text, "bold").lineLimit = 1;
      w.addSpacer();
      const t = label(w, tip, 9, C.dim);
      t.lineLimit = 2;
    } else { w.addSpacer(); label(w, "沒有明顯的來源", 11, C.dim); }
    return;
  }
  const cw = contentWidth();
  header(w, d, "Claude 用量來源");
  w.addSpacer(gap(family === "large" ? 10 : 6));
  if (family === "medium") {
    label(w, winName(a) + "・" + reqText(a.requests) + "請求・" + a.sessions + " 個 session", 10, C.dim, "bold");
    w.addSpacer(gap(5));
    const rows = (a.items || []).slice(0, shortMedium() ? 2 : 3).map(x => [sourceItem(x)[0], x.pct]);
    if (rows.length) addImg(w, rankBars(rows, cw, 17, 140, pct, 11, 100), cw, 17 * rows.length);
    w.addSpacer();
    if (top) { const t = label(w, "建議：" + sourceItem(top)[1], 9, C.dim); t.lineLimit = 1; }
    return;
  }
  tiles(w, wins.slice(0, 2).map((x, i) => [winName(x), reqText(x.requests), x.sessions + " 個 session", i ? C.cache : C.actual])
    .concat(top ? [["最大來源", pct(top.pct), sourceItem(top)[0], top.pct >= 80 ? C.warn : C.good]] : []), cw, 18);
  [a, b].filter(Boolean).forEach((x, i) => {
    w.addSpacer(gap(i ? 8 : 12));
    label(w, winName(x) + "的來源（比例互相重疊）", 12, C.dim, "bold");
    w.addSpacer(gap(5));
    const rows = (x.items || []).slice(0, i ? (shortLarge() ? 2 : 4) : 3).map(y => [sourceItem(y)[0], y.pct]);
    if (rows.length) addImg(w, rankBars(rows, cw, 17, 150, pct, 12, 100), cw, 17 * rows.length);
    else label(w, "沒有明顯的來源", 11, C.dim);
  });
  w.addSpacer(gap(8));
  label(w, "建議", 12, C.dim, "bold");
  w.addSpacer(gap(3));
  const seen = new Set();
  (a.items || []).concat(b ? b.items || [] : []).map(sourceItem).filter(([n]) => !seen.has(n) && seen.add(n))
    .slice(0, shortLarge() ? 1 : 2).forEach(([, tip]) => { const t = label(w, "・" + tip, 10, C.text); t.lineLimit = 1; });
  w.addSpacer();
  const sub = (b || a).subagents || [], mcp = (b || a).mcp || [];
  const foot = [sub.length ? "子代理 " + sub.slice(0, 2).map(([n, v]) => n + " " + v + "%").join("、") : "",
                mcp.length ? "MCP " + mcp.slice(0, 1).map(([n, v]) => n + " " + v + "%").join("") : ""].filter(Boolean).join("・");
  const f = label(w, (foot ? foot + "；" : "") + "只算這台 Mac", 9, C.dim);
  f.lineLimit = 1;
}

// ---- 總覽：額度、工作狀態、費用、最大用量來源放在同一頁 ----
function overviewPage(w, d, family) {
  w.url = "claude://";
  const main = mainLimits(d), c = counts(d), costs = d.costs;
  const today = costs && costs.daily ? costs.daily[costs.daily.length - 1][1] : null;
  const src = (d.usage_sources || [])[0], top = src && (src.items || [])[0];
  const ringCol = (parent, x, size, withReset) => {
    const s = parent.addStack();
    s.layoutVertically();
    s.centerAlignContent();
    const p = limitPct(x);
    addImg(s, ring(size, p, limitColor(p)), size, size);
    s.addSpacer(gap(3));
    label(s, x.label, S(10, 12), C.text, "bold");
    if (withReset) label(s, resetText(x, true), S(8, 10), C.dim).lineLimit = 1;
  };
  const statusLine = (size, width) => {
    const parts = [["等你", c.waiting, c.waiting ? C.warn : C.dim], ["新回覆", c.unread, c.unread ? C.cache : C.dim], ["執行中", c.running, c.running ? C.good : C.dim]];
    const r = w.addStack();
    r.size = new Size(width, 0);
    const cw3 = Math.floor(width / 3);
    parts.forEach(([t, n, col]) => {
      const cell = r.addStack();
      cell.size = new Size(cw3, 0);
      cell.centerAlignContent();
      label(cell, t + " ", size, C.dim).lineLimit = 1;
      label(cell, String(n), size, col, "bold").lineLimit = 1;
    });
    return r;
  };
  if (family === "small") {
    header(w, d, "總覽");
    w.addSpacer(gap(6));
    const r = w.addStack();
    const sz = Math.min(48, Math.floor((smallWidth() - 8) / 2));
    main.slice(0, 2).forEach((x, i) => { if (i) r.addSpacer(); ringCol(r, x, sz, false); });
    if (!main.length) label(w, "這次沒讀到額度", 10, C.dim);
    w.addSpacer();
    statusLine(9, smallWidth());
    if (today !== null) { const t = label(w, "今天 " + usd(today) + "・30 天 " + usd(d.cost_usd || 0), 9, C.dim); t.lineLimit = 1; t.minimumScaleFactor = 0.7; }
    return;
  }
  const cw = contentWidth();
  header(w, d, "Claude 總覽");
  w.addSpacer(gap(family === "large" ? 10 : 6));
  if (family === "medium") {
    const r = w.addStack();
    r.centerAlignContent();
    const sz = shortMedium() ? 44 : 54;
    main.slice(0, 2).forEach((x, i) => { if (i) r.addSpacer(gap(10)); ringCol(r, x, sz, false); });
    r.addSpacer(gap(14));
    const tw = Math.max(80, cw - (main.slice(0, 2).length * sz + gap(10) + gap(14)));
    const t = r.addStack();
    t.layoutVertically();
    t.size = new Size(tw, 0);
    const line = (k, v, col) => {
      const l = t.addStack();
      l.size = new Size(tw, 0);
      l.centerAlignContent();
      label(l, k + " ", 10, C.dim).lineLimit = 1;
      const x = label(l, v, 12, col, "bold");
      x.lineLimit = 1;
      x.minimumScaleFactor = 0.6;
    };
    line("等你回應", c.waiting + " 個", c.waiting ? C.warn : C.text);
    line("執行中", c.running + " 個", c.running ? C.good : C.text);
    if (today !== null) line("今天估價", usd(today), C.actual);
    if (top) line("最大來源", sourceItem(top)[0] + " " + top.pct + "%", top.pct >= 80 ? C.warn : C.text);
    w.addSpacer();
    return;
  }
  // Large: rings with reset times, the status counts with up to two sessions, cost tiles, the biggest usage source.
  const r = w.addStack();
  const big = shortLarge() ? 56 : 66;
  r.addSpacer();
  main.slice(0, 3).forEach(x => { ringCol(r, x, big, true); r.addSpacer(); });
  if (!main.length) label(w, "這次沒讀到額度", 11, C.dim);
  w.addSpacer(gap(10));
  statusLine(12, cw);
  const order = { question: 0, approval: 0, decide: 0, unread: 1, running: 2 };
  const rows = (d.live || []).slice().sort((x, y) => order[x.state] - order[y.state]).slice(0, shortLarge() ? 1 : 2);
  rows.forEach(x => { w.addSpacer(gap(5)); sessionCard(w, x, cw, false); });
  w.addSpacer(gap(10));
  if (costs && costs.daily) {
    const plan = SETTINGS.planUSD || 100, total = d.cost_usd || 0;
    tiles(w, [["今天", usd(today), "API 估價", C.actual], ["近 30 天", usd(total), "方案的 " + (Math.round(total / plan * 10) / 10) + " 倍", C.actual],
              top ? ["最大來源", top.pct + "%", sourceItem(top)[0], top.pct >= 80 ? C.warn : C.good] : ["快取省下", usd((d.cost_nocache_usd || 0) - total), "", C.cache]], cw, 17);
  }
  w.addSpacer();
}

// ---- 節省：Token 節省措施的參考數字（Mac 的 savings_snapshot.py；只有彙總，沒有專案名稱） ----
function savingsPage(w, d, family) {
  w.url = "claude://";
  const s = d.savings;
  if (!s) return oldData(w, "Token 節省", d, "這次沒有節省資料（Mac 需要較新的匯出程式）");
  const rec = s.recorded || {}, st = rec.start_tokens, c = s.context || {}, bk = c.buckets || [];
  const k = n => n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(n);
  const drop = st && st.before ? Math.round((1 - st.after / st.before) * 100) : null;
  const long = bk.slice(2).reduce((a, x) => a + x[1], 0);
  if (family === "small") {
    header(w, d, "節省");
    w.addSpacer(gap(6));
    label(w, st ? "每次讀專案指示" : "200k 以上的請求", 10, C.actual, "bold");
    label(w, drop !== null ? "-" + drop + "%" : long + "%", 26, C.text, "round");
    if (st) label(w, k(st.before) + " → " + k(st.after) + " tokens", 11, C.text, "bold").lineLimit = 1;
    w.addSpacer();
    label(w, "近 " + s.days + " 天 " + c.requests + " 次請求", 9, C.dim).lineLimit = 1;
    return;
  }
  const cw = contentWidth();
  header(w, d, "Token 節省");
  w.addSpacer(gap(family === "large" ? 10 : 6));
  const items = [];
  if (st) items.push(["起始 context", "-" + drop + "%", k(st.before) + " → " + k(st.after), C.good]);
  items.push(["200k 以上請求", long + "%", "近 " + s.days + " 天", long >= 70 ? C.warn : C.cache]);
  if (rec.nags) items.push(["清除提醒", rec.nags.before + " → " + rec.nags.after, "次／7 天", C.actual]);
  tiles(w, family === "medium" ? items.slice(0, 3) : items, cw, family === "medium" ? 16 : 18);
  w.addSpacer(gap(family === "large" ? 12 : 6));
  const rows = bk.map(x => [x[0], x[1]]);
  if (rows.length) {
    if (family === "large") { label(w, "請求依 context 大小分布（%）", 12, C.dim, "bold"); w.addSpacer(gap(5)); }
    const r = family === "medium" ? rows.slice(1, 4) : rows;
    addImg(w, rankBars(r, cw, 17, 80, v => v + "%", 11, 100), cw, 17 * r.length);
  }
  if (family === "medium") return;
  w.addSpacer(gap(8));
  const lines = [];
  if (s.images && s.images.count) lines.push("截圖 " + s.images.count + " 張；最大的 3 個對話有 " + (s.images.big3_share || []).join("／") + "% 是圖片");
  if (s.hygiene) lines.push("提醒門檻：" + s.hygiene.warn_pct + "%／" + s.hygiene.hard_pct + "% context，" + s.hygiene.warn_hours + "／" + s.hygiene.hard_hours + " 小時");
  if (s.subagent) lines.push("子代理預設：" + (s.subagent.model || "-") + "・" + (s.subagent.effort || "-"));
  if (rec.instruction_kb) lines.push("指示檔 " + rec.instruction_kb.before + " → " + rec.instruction_kb.after + " KB");
  if (s.disk) lines.push("可用空間 " + s.disk.free_gb + " GB" + (rec.free_gb ? "（原 " + rec.free_gb.before + "）" : "") + "・.claude " + s.disk.claude_gb + " GB");
  lines.slice(0, shortLarge() ? 3 : 5).forEach(t => { label(w, "・" + t, 10, C.text).lineLimit = 1; });
  w.addSpacer();
  label(w, "實測於 " + (rec.measured || "—") + "；其餘為近 " + s.days + " 天只算這台 Mac", 9, C.dim).lineLimit = 1;
}

const PAGES = [["用量", usagePage], ["趣味", funPage], ["更多", morePage], ["狀態", statusPage], ["寵物", petPage], ["額度", limitsPage], ["日曆", calendarPage], ["洞察", insightPage], ["速度", speedPage], ["費用", costPage], ["背景", backgroundPage], ["時間", sessionTimePage], ["流程", workflowPage], ["紀錄", recordsPage], ["Codex", codexPage], ["來源", sourcesPage], ["節省", savingsPage], ["總覽", overviewPage]];
// Page copies made by the Mac are named "Claude Token 用量・<頁名>", so they pick their page from their own name
// and the Parameter field can stay empty. A typed Parameter still wins.
const MAIN_SCRIPT = "Claude Token 用量";
function pageFromName() {
  const n = String(Script.name() || "");
  const i = n.lastIndexOf("・");
  return i >= 0 ? n.slice(i + 1) : "";
}
function pickPage(param) {
  const p = String(param || "").replace(/\s+/g, "").toLowerCase();
  if (p.includes("總覽") || p.includes("overview")) return overviewPage;
  if (p.includes("來源") || p.includes("source")) return sourcesPage;
  if (p.includes("節省") || p.includes("saving")) return savingsPage;
  if (p.includes("codex")) return codexPage;
  if (p.includes("流程") || p.includes("workflow")) return workflowPage;
  if (p.includes("背景") || p.includes("background")) return backgroundPage;
  if (p.includes("紀錄") || p.includes("record") || p.includes("transcript")) return recordsPage;
  if (p.includes("時間") || p.includes("session")) return sessionTimePage;
  if (p.includes("費用") || p.includes("cost")) return costPage;
  if (p.includes("速度") || p.includes("speed")) return speedPage;
  if (p.includes("洞察") || p.includes("insight")) return insightPage;
  if (p.includes("日曆") || p.includes("calendar")) return calendarPage;
  if (p.includes("額度") || p.includes("limit")) return limitsPage;
  if (p.includes("寵物") || p.includes("小克") || p.includes("pet")) return petPage;
  if (p.includes("狀態") || p.includes("status")) return statusPage;
  if (p.includes("更多") || p.includes("more")) return morePage;
  if (p.includes("趣") || p.includes("fun")) return funPage;
  return usagePage;
}
function newWidget() {
  const w = new ListWidget();
  w.setPadding(12, 14, 12, 14);
  w.refreshAfterDate = nextRefresh(null);
  return w;
}

// iCloud may hand back nothing while the Mac is rewriting the file or the copy is not downloaded yet,
// so fall back to the last good copy kept on the phone.
async function loadData() {
  const local = FileManager.local();
  const cache = local.joinPath(local.cacheDirectory(), "claude-usage-last-good.json");
  try {
    if (fm.fileExists(path)) {
      await fm.downloadFileFromiCloud(path);
      const d = JSON.parse(fm.readString(path) || "null");
      if (d && d.last30 && d.daily) {
        local.writeString(cache, JSON.stringify(d));
        return d;
      }
    }
  } catch (e) {
    console.log("讀取 claude-usage.json 失敗：" + e);
  }
  if (local.fileExists(cache)) {
    try { return JSON.parse(local.readString(cache)); } catch (e) {}
  }
  return null;
}

// Ask iOS to refresh in 5 minutes, or 30 s after the next limit resets if that comes sooner,
// so a reset shows up as 0% without waiting. iOS treats this as a hint and may come later.
// If the copy iCloud handed us is already old (the phone had not downloaded the Mac's newer file yet),
// the download has just been requested, so ask iOS to come back in 2 minutes instead of 5.
function nextRefresh(data) {
  const stale = data && data.generated && Date.now() - new Date(data.generated).getTime() > 10 * 60 * 1000;
  let t = Date.now() + (stale ? 2 : 5) * 60 * 1000;
  ((data && data.limits) || []).forEach(x => {
    const r = x.resets ? new Date(x.resets).getTime() + 30000 : 0;
    if (r > Date.now() && r < t) t = r;
  });
  return new Date(t);
}

function build(page, data, family) {
  // iPad extra large sizes (9): use the roomy large layout; it sits centred in the wider widget.
  XL = family === "extraLarge";
  if (family === "extraLarge" || family === "extraLargePortrait") family = "large";
  BIG = family === "large";
  // Layouts were drawn for an iPhone 15 (small 158, medium 338×158, large 338×354 pt). A smaller widget (iPad,
  // iPad mini; on iPad large is square, so also shorter) gets text and spacing scaled by the tighter of width and
  // height: text down to 72%, fixed gaps by the square of that.
  const ww = widgetWidths(), padLarge = family === "large" && Device.isPad && Device.isPad();
  const fit = family === "small" ? ww[0] / 158
    : Math.min(ww[1] / 338, family === "large" ? (padLarge ? ww[1] : ww[1] * 1.047) / 354 : ww[0] / 158);
  FONT_K = String(family).startsWith("accessory") ? 1 : Math.max(0.72, Math.min(1, fit));
  SPACE_K = String(family).startsWith("accessory") ? 1 : Math.max(0.5, Math.min(1, fit) ** 2);
  const w = newWidget();
  if (!String(family).startsWith("accessory")) {  // the lock screen keeps the system's own background
    if (!applyTheme(w)) w.backgroundColor = C.bg;  // a gradient theme sets its own background
  }
  w.refreshAfterDate = nextRefresh(data);
  if (!data) {
    header(w, null, "Claude");
    w.addSpacer(gap(8));
    label(w, "暫時讀不到用量資料", 13, C.text, "bold");
    const t = label(w, "iCloud 可能還在同步，稍後會自動重試；也可以點一下小工具重新執行。", 10, C.dim);
    t.lineLimit = 3;
    w.addSpacer();
  } else if (String(family).startsWith("accessory")) {
    lockPage(w, data, family);  // lock screen: one design for every parameter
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
  // Run from Shortcuts or Siri: no menu; loading the data above already refreshed the phone's cached copy.
  // Hand back a sentence Siri can read out.
  Script.setShortcutOutput(spokenSummary(data));
  if (config.runsWithSiri) Speech.speak(spokenSummary(data));  // (4) Siri reads it out, no extra Shortcuts action needed
  try { await sideEffects(data); } catch (e) { console.log(e); }
} else {
  // Run inside the app: a session's record when a 紀錄 row was tapped, otherwise the settings page.
  try { await sideEffects(data); } catch (e) { console.log(e); }
  const q = (args.queryParameters || {}).session;
  if (q) await recordView(data, q);
  else await settingsPage(data);
}
Script.complete();
