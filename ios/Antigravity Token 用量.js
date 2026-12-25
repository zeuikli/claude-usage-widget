// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: purple; icon-glyph: bolt;
// Antigravity（桌面版）token 用量與 tok/s 小工具（獨立腳本）。
// 資料來自 Mac 上 ~/.claude/token-usage/export_usage.py（mac/antigravity_usage.py）
// 寫到 iCloud Drive 的 antigravity-usage.json（每 5 分鐘更新一次）。
// 頁面：預設顯示「Antigravity 總覽」（KPI + tok/s 排行 + 7 天輸出）；
// 其他頁：Script 選「Antigravity Token 用量・01 分析」。

const fm = FileManager.iCloud();
const path = fm.joinPath(fm.documentsDirectory(), "antigravity-usage.json");
const SETTINGS_PATH = fm.joinPath(fm.documentsDirectory(), "antigravity-usage-settings.json");
const VERSION = "2026.12.25.3";

// ---------- 色彩與主題 ----------
const C = {
  bg: Color.dynamic(new Color("#faf9f5"), new Color("#1c1b22")),
  card: Color.dynamic(new Color("#f0edf7"), new Color("#282633")),
  text: Color.dynamic(new Color("#1c1b22"), new Color("#f5f4f8")),
  dim: Color.dynamic(new Color("#706c7a"), new Color("#a39fb0")),
  track: new Color("#9a94a8", 0.24),
  accent: new Color("#7c5cff"),
  accent2: new Color("#4da3ff"),
  good: new Color("#49a86b"),
  warn: new Color("#e0a050"),
};

const DEFAULTS = {
  theme: "default",        // default | night | warm
  transparent: false,      // 透明背景（iOS 27.2 以上）
  metric: "weighted",      // weighted | long_weighted
  refreshButton: true,     // 點標題列就地重畫（iOS 17 以上）
};

// ---------- 更新 ----------
const REPO = "zeuikli/claude-usage-widget";
const MAIN_SCRIPT = "Antigravity Token 用量";
async function info(title, message) {
  const a = new Alert();
  a.title = title;
  a.message = message;
  a.addAction("好");
  await a.present();
}
// Force-download the newest script from GitHub, ignoring the version number. The cache-busting query and no-cache
// header avoid a stale CDN copy. Writes the main script and every page copy ("<name>・<頁名>").
async function forceUpdate() {
  try {
    const r = new Request("https://raw.githubusercontent.com/" + REPO + "/main/ios/" + encodeURIComponent(MAIN_SCRIPT + ".js") + "?t=" + Date.now());
    r.timeoutInterval = 20;
    r.headers = { "Cache-Control": "no-cache" };
    const code = await r.loadString();
    const m = code.match(/const VERSION = "([^"]+)"/);
    if (!code.includes("Script.setWidget") || !m) throw new Error("下載的內容不像這個小工具");
    const dir = fm.documentsDirectory();
    fm.writeString(fm.joinPath(dir, MAIN_SCRIPT + ".js"), code);
    let copies = 0;
    for (const f of fm.listContents(dir)) {
      if (f.startsWith(MAIN_SCRIPT + "・") && f.endsWith(".js")) { fm.writeString(fm.joinPath(dir, f), code); copies++; }
    }
    await info("已寫入 " + m[1], "含 " + copies + " 個頁面副本。請關掉 Scriptable 後重新執行，小工具要重新選一次腳本才會換新。");
  } catch (e) { await info("更新失敗", String(e)); }
}

function readJSON(p) {
  try { return fm.fileExists(p) ? JSON.parse(fm.readString(p)) || {} : {}; } catch (e) { return {}; }
}
function writeJSON(p, v) {
  try { fm.writeString(p, JSON.stringify(v)); } catch (e) { console.log("寫入失敗：" + e); }
}
const SETTINGS = Object.assign({}, DEFAULTS, readJSON(SETTINGS_PATH));

function applyTheme(w) {
  if (SETTINGS.theme === "night") {
    Object.assign(C, {
      bg: new Color("#111329"),
      card: new Color("#ffffff", 0.08),
      text: new Color("#f3f1fa"),
      dim: new Color("#a9adc4"),
      track: new Color("#ffffff", 0.18),
    });
    const g = new LinearGradient();
    g.colors = [new Color("#1e2148"), new Color("#0c0d1f")];
    g.locations = [0, 1];
    w.backgroundGradient = g;
    return true;
  } else if (SETTINGS.theme === "warm") {
    const g = new LinearGradient();
    g.colors = [Color.dynamic(new Color("#ede3ff"), new Color("#36264d")), Color.dynamic(new Color("#faf9f5"), new Color("#1c1b22"))];
    g.locations = [0, 0.78];
    w.backgroundGradient = g;
    C.card = Color.dynamic(new Color("#ffffff", 0.58), new Color("#ffffff", 0.07));
    return true;
  }
  if (SETTINGS.transparent) {
    w.backgroundStyle = "transparent";
    C.card = Color.dynamic(new Color("#ffffff", 0.45), new Color("#000000", 0.3));
  }
  return false;
}

// ---------- 工具函式 ----------
function fmt(n) {
  n = Number(n || 0);
  if (n >= 1e8) return (n / 1e8).toFixed(n >= 1e10 ? 0 : 1) + "億";
  if (n >= 1e4) return (n / 1e4).toFixed(n >= 1e6 ? 0 : 1) + "萬";
  return Math.round(n).toLocaleString("en-US");
}
function tps(n) {
  return n === null || n === undefined ? "—" : (n >= 100 ? Math.round(n) : Number(n).toFixed(1));
}
function shortModel(m) {
  return String(m || "unknown")
    .replace(/^gemini-4-/, "G4 ")
    .replace(/^gemini-/, "G ")
    .replace(/-tiered-/, " T-")
    .replace(/-medium$/, " M")
    .replace(/-high$/, " H")
    .replace(/-low$/, " L")
    .replace(/-/g, " ")
    .trim();
}
function shortTime(iso) {
  if (!iso) return "";
  const df = new DateFormatter();
  df.dateFormat = "HH:mm";
  return df.string(new Date(iso));
}
function md(day) {
  return String(day || "").slice(5).replace("-", "/").replace(/^0/, "").replace("/0", "/");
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
// Text follows the widget's real size (the layouts were drawn for 338×354); PLAN_ZOOM fills the sparse plan page.
let FONT_K = 1;
const GROW_MAX = 1.15, PLAN_ZOOM = 1.3;

function label(stack, text, size, color, weight) {
  const t = stack.addText(String(text));
  size = Math.round(size * FONT_K * 2) / 2;
  t.font = weight === "round" ? Font.boldRoundedSystemFont(size)
    : weight === "bold" ? Font.boldSystemFont(size)
    : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.8;
  return t;
}
// WidgetText has no `size`; a fixed-width column is a stack of that width with the text in it.
// `align` "r" pushes the text to the right edge of its cell (numbers).
function cellLabel(width, stack, text, size, color, weight, align) {
  const cell = stack.addStack();
  cell.size = new Size(width, 0);
  cell.centerAlignContent();
  if (align === "r") cell.addSpacer();
  const t = label(cell, text, size, color, weight);
  if (align !== "r") cell.addSpacer();
  return t;
}
function sym(stack, name, size, color, fallback) {
  try {
    const s = SFSymbol.named(name);
    if (s) {
      s.applyFont(Font.boldSystemFont(size));
      const img = stack.addImage(s.image);
      img.imageSize = new Size(size * 1.1, size * 1.1);
      img.tintColor = color;
      return img;
    }
  } catch (e) {}
  return label(stack, fallback || "•", size, color, "bold");
}
function bar(stack, ratio, width, height, color) {
  const r = Math.max(0.03, Math.min(1, ratio || 0));
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  ctx.setFillColor(C.track);
  const bg = new Path();
  bg.addRoundedRect(new Rect(0, 0, width, height), height / 2, height / 2);
  ctx.addPath(bg);
  ctx.fillPath();
  ctx.setFillColor(color || C.accent);
  const fw = Math.max(height, Math.round(width * r));
  const fg = new Path();
  fg.addRoundedRect(new Rect(0, 0, fw, height), height / 2, height / 2);
  ctx.addPath(fg);
  ctx.fillPath();
  const img = stack.addImage(ctx.getImage());
  img.imageSize = new Size(width, height);
  return img;
}
// Same wording as the Claude and Codex scripts.
function ageLabel(stack, d, size) {
  const gen = new Date(d.generated);
  const mins = Math.max(0, Math.round((Date.now() - gen.getTime()) / 60000));
  const color = mins > 90 ? C.warn : C.dim;
  const text = mins < 1 ? "剛剛" : mins < 60 ? mins + " 分鐘前" : mins < 1440 ? Math.floor(mins / 60) + " 小時前" : shortTime(d.generated);
  label(stack, text, size, color);
}
function header(w, data, title) {
  const h = w.addStack();
  h.centerAlignContent();
  sym(h, "bolt.fill", 12, C.accent, "⚡");
  h.addSpacer(4);
  label(h, title || "Antigravity", 12, C.text, "bold");
  h.addSpacer();
  if (data && data.generated) {
    ageLabel(h, data, 10);
  }
  // Tap the title bar to reload the widget in place (stack action, iOS 17+); same as the Claude and Codex scripts.
  if (SETTINGS.refreshButton && typeof h.setAction === "function") {
    h.addSpacer(3);
    sym(h, "arrow.clockwise", 9, C.dim, "↻");
    h.setAction("重新整理", { id: "refresh" });
  }
  return h;
}
function pickMetric(m) {
  const sp = m.speed || {};
  if (SETTINGS.metric === "long_weighted" && sp.long_weighted !== null && sp.long_weighted !== undefined) {
    return sp.long_weighted;
  }
  return sp.weighted;
}
function sortedModels(ag) {
  return ((ag && ag.models) || []).filter(m => m.speed && m.speed.n > 0);
}
function bestModel(models) {
  return models.slice().sort((a, b) => (b.speed.n >= 20 ? 1 : 0) - (a.speed.n >= 20 ? 1 : 0) || (pickMetric(b) || 0) - (pickMetric(a) || 0))[0] || null;
}

// ---------- 頁面：總覽 ----------
function overviewPage(w, data, family) {
  const ag = data.antigravity;
  const models = sortedModels(ag);
  const topByUse = models[0] || null;
  const fast = bestModel(models);
  const todayOut = (ag.today && ag.today.output) || 0;
  const useLong = SETTINGS.metric === "long_weighted";

  header(w, data, family === "small" ? "Antigravity" : "Antigravity・tok/s");

  if (family === "small") {
    w.addSpacer(6);
    if (topByUse) {
      label(w, shortModel(topByUse.model), 10, C.dim, "bold");
      const r = w.addStack();
      r.bottomAlignContent();
      label(r, tps(pickMetric(topByUse)), 30, C.text, "round");
      r.addSpacer(3);
      label(r, "tok/s", 10, C.accent, "bold");
    } else {
      label(w, "—", 28, C.dim, "round");
    }
    w.addSpacer();
    label(w, "今日 " + fmt(todayOut) + " tok", 10, C.text);
    if (fast) {
      label(w, "最快 " + shortModel(fast.model) + " " + tps(pickMetric(fast)), 9, C.good);
    }
    return;
  }

  w.addSpacer(8);
  const barW = 120;
  const kpi = w.addStack();
  kpi.spacing = 8;
  const cards = [
    ["今日輸出", fmt(todayOut), (ag.today && ag.today.turns ? ag.today.turns + " 回合" : "—"), C.accent],
    ["主力 tok/s", topByUse ? tps(pickMetric(topByUse)) : "—", topByUse ? shortModel(topByUse.model) : "—", C.accent2],
  ];
  if (family === "large") {
    cards.push(["總輸出", fmt(ag.output || 0), (ag.conversations || 0) + " 對話", C.good]);
  }
  cards.forEach(([k, v, sub, col]) => {
    const c = kpi.addStack();
    c.layoutVertically();
    c.backgroundColor = C.card;
    c.cornerRadius = 10;
    c.setPadding(7, 9, 7, 9);
    c.size = new Size(0, 0);
    label(c, k, 9, C.dim, "bold");
    label(c, v, family === "large" ? 20 : 18, col, "round");
    label(c, sub, 8, C.dim);
  });

  w.addSpacer(8);
  label(w, useLong ? "各模型長輸出速度（≥1k tok，tok/s）" : "各模型整體速度（含 TTFT，tok/s）", 9, C.dim, "bold");
  w.addSpacer(4);
  if (family === "large") {
    const h = w.addStack();
    cellLabel(88, h, "模型", 8, C.dim);
    h.addSpacer();
    ["整體", "p50", "≥1k", "樣本"].forEach(t => cellLabel(38, h, t, 8, C.dim, undefined, "r"));
    w.addSpacer(3);
  }

  const list = models.slice(0, family === "large" ? 6 : 3);
  const maxTps = Math.max(1, ...list.map(m => pickMetric(m) || 0));
  list.forEach((m, idx) => {
    const sp = m.speed;
    const val = pickMetric(m);
    const row = w.addStack();
    row.centerAlignContent();
    cellLabel(88, row, shortModel(m.model), 10, idx === 0 ? C.text : C.dim, idx === 0 ? "bold" : undefined);
    row.addSpacer();
    if (family === "large") {
      cellLabel(38, row, tps(sp.weighted), 10, C.accent, "bold", "r");
      cellLabel(38, row, tps(sp.p50), 10, C.text, undefined, "r");
      cellLabel(38, row, tps(sp.long_weighted), 10, C.good, "bold", "r");
      cellLabel(38, row, String(sp.n), 9, C.dim, undefined, "r");
    } else {
      bar(row, (val || 0) / maxTps, barW, 6, idx === 0 ? C.accent : idx === 1 ? C.accent2 : C.good);
      row.addSpacer(6);
      cellLabel(34, row, tps(val), 10, C.text, "bold", "r");
    }
    w.addSpacer(family === "large" ? 5 : 3);
  });

  if (family === "large") {
    const days = ag.days || {};
    const keys = Object.keys(days).sort().slice(-7);
    if (keys.length >= 2) {
      w.addSpacer(8);
      label(w, "近 7 天輸出 Tokens", 9, C.dim, "bold");
      w.addSpacer(5);
      const maxD = Math.max(1, ...keys.map(k => (days[k] && days[k].output) || 0));
      const chart = w.addStack();
      chart.bottomAlignContent();
      chart.spacing = 6;
      keys.forEach(k => {
        const out = (days[k] && days[k].output) || 0;
        const col = chart.addStack();
        col.layoutVertically();
        col.centerAlignContent();
        const h = Math.max(4, Math.round((out / maxD) * 44));
        const pill = col.addStack();
        pill.size = new Size(32, h);
        pill.cornerRadius = 4;
        pill.backgroundColor = k === keys[keys.length - 1] ? C.accent : C.accent2;
        col.addSpacer(3);
        label(col, md(k), 8, C.dim);
      });
    }
    w.addSpacer();
    label(w, "PLANNER_RESPONSE → 首個工具呼叫（1–300 s）", 8, C.dim);
  }
}

// 分析：API 牌價估算、各模型占比、快取讀取占比、每日輸出與估價。
function dayBars(w, values, color, width, height) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const max = Math.max(1e-9, ...values), step = width / values.length;
  values.forEach((v, i) => {
    const h = v > 0 ? Math.max(2, v / max * height) : 1;
    ctx.setFillColor(v > 0 ? color : C.track);
    const p = new Path();
    p.addRoundedRect(new Rect(i * step, height - h, Math.max(1, step - 2), h), 1, 1);
    ctx.addPath(p);
    ctx.fillPath();
  });
  const img = w.addImage(ctx.getImage());
  img.imageSize = new Size(width, height);
}
function analysisPage(w, data, family) {
  const ag = data.antigravity;
  const models = (ag.models || []).slice().sort((a, b) => (b.output || 0) - (a.output || 0));
  const pct = (x, t) => t ? Math.round(x / t * 100) : 0;
  const cached = pct(ag.cache_read || 0, (ag.cache_read || 0) + (ag.input || 0));
  const usd = n => "$" + Math.round(n).toLocaleString("en-US");
  const cost = ag.cost_usd;
  const partial = (ag.unpriced_models || []).length ? "＊" : "";
  const byDay = ag.days || {};
  const days = Object.keys(byDay).filter(k => byDay[k].output > 0).sort();
  const peak = days.reduce((a, k) => (!a || byDay[k].output > byDay[a].output ? k : a), "");
  header(w, data, family === "small" ? "分析" : "Antigravity 分析");
  w.addSpacer(6);
  if (family === "small") {
    label(w, cost ? "30 天 API 估價" : "快取讀取占比", 10, C.dim, "bold");
    label(w, cost ? usd(cost.last30) + partial : cached + "%", 26, C.text, "round");
    label(w, "輸出 " + fmt(ag.output || 0) + "・快取 " + cached + "%", 9, C.dim);
    w.addSpacer();
    if (models.length) {
      label(w, shortModel(models[0].model), 10, C.text, "bold");
      label(w, "輸出 " + pct(models[0].output, ag.output) + "%・回合 " + pct(models[0].turns, ag.turns) + "%", 9, C.dim);
    }
    return;
  }
  label(w, (cost ? "30 天 " + usd(cost.last30) + partial + "・今天 " + usd(cost.today) + "・" : "") + "輸出 " + fmt(ag.output || 0) + "・快取 " + cached + "%", 11, C.text, "bold");
  w.addSpacer(6);
  if (ag.turns && family === "large") label(w, "回合 " + fmt(ag.turns) + "・平均輸出 " + fmt(Math.round((ag.output || 0) / ag.turns)) + "／回合", 10, C.dim);
  models.slice(0, family === "large" ? 4 : 3).forEach(m => {
    label(w, shortModel(m.model) + "　輸出 " + pct(m.output, ag.output) + "%" + (m.cost === null || m.cost === undefined ? "" : "・" + usd(m.cost)), 11, C.text);
    w.addSpacer(2);
  });
  if (family === "large") {
    const end = new Date(data.generated);
    const last = [...Array(30)].map((_, i) => {
      const t = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 29 + i);
      return t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
    });
    // iPad and Mac large widgets are narrower and shorter than an iPhone's.
    const small = Device.isPad() || Device.screenSize().height < 700, chartW = small ? 240 : 270, chartH = small ? 24 : 34;
    const chart = (title, key, color) => {
      w.addSpacer(8);
      label(w, title, 10, C.dim, "bold");
      w.addSpacer(3);
      dayBars(w, last.map(k => (byDay[k] && byDay[k][key]) || 0), color, chartW, chartH);
    };
    chart("每日輸出（近 30 天）" + (peak ? "・最高 " + md(peak) + " " + fmt(byDay[peak].output) : ""), "output", C.accent);
    if (cost) chart("每日估價（API 牌價 " + md(ag.prices_as_of) + "）", "cost", C.accent2);
    w.addSpacer(3);
    label(w, md(last[0]) + " – " + md(last[29]) + "・最後用量 " + (days.length ? md(days[days.length - 1]) : "無"), 9, C.dim);
  }
  w.addSpacer();
}

// ---------- 鎖定畫面 ----------
function lockPage(w, data, family) {
  const ag = data.antigravity;
  const top = sortedModels(ag)[0];
  if (family === "accessoryCircular") {
    w.addSpacer();
    const r = w.addStack();
    r.centerAlignContent();
    label(r, top ? tps(pickMetric(top)) : "—", 16, C.text, "round");
    const sub = w.addStack();
    label(sub, "tok/s", 7, C.dim, "bold");
    w.addSpacer();
    return;
  }
  const h = w.addStack();
  h.centerAlignContent();
  sym(h, "bolt.fill", 10, C.text, "⚡");
  h.addSpacer(3);
  label(h, "Antigravity", 10, C.text, "bold");
  if (top) {
    label(w, shortModel(top.model) + "・" + tps(pickMetric(top)) + " tok/s", 11, C.text, "bold");
    label(w, "今日 " + fmt((ag.today && ag.today.output) || 0) + " tok", 9, C.dim);
  } else {
    label(w, "尚無資料", 10, C.dim);
  }
}

// ---------- 資料載入 ----------
async function loadData() {
  const local = FileManager.local();
  const cache = local.joinPath(local.cacheDirectory(), "antigravity-usage-last-good.json");
  try {
    if (fm.fileExists(path)) {
      await fm.downloadFileFromiCloud(path);
      const d = JSON.parse(fm.readString(path) || "null");
      if (d && d.antigravity) {
        local.writeString(cache, JSON.stringify(d));
        return d;
      }
    }
  } catch (e) {
    console.log("讀取 antigravity-usage.json 失敗：" + e);
  }
  if (local.fileExists(cache)) {
    try { return JSON.parse(local.readString(cache)); } catch (e) {}
  }
  return null;
}

function pageFromName() {
  const n = String(Script.name() || "");
  const i = n.lastIndexOf("・");
  return i >= 0 ? n.slice(i + 1) : "";
}
// ---- 方案建議（Antigravity）：本機紀錄沒有額度百分比，只能列出方案與用量價值 ----
// 價格取自 antigravity.google/pricing（2026-12-23）：Free $0、Google AI Pro $19.99、Ultra $99.99 起。
function planPage(w, data, family) {
  if (family === "large") FONT_K *= PLAN_ZOOM;
  const cost = data.antigravity.cost_usd || {}, v = "$" + Math.round(cost.last30 || 0).toLocaleString("en-US");
  header(w, data, family === "small" ? "方案" : "Antigravity 方案");
  w.addSpacer(6);
  label(w, "沒有額度資料，無法判斷", 11, C.dim, "bold").lineLimit = 3;
  label(w, "撞上限再升級", family === "small" ? 18 : 24, C.text, "round");
  label(w, "近 30 天 API 估價 " + v, 11, C.dim);
  if (family !== "small") {
    w.addSpacer(8);
    const c = data.plan_catalog && data.plan_catalog.ultra ? data.plan_catalog : { free: 0, pro: 19.99, ultra: 99.99 };
    ["Free $" + c.free + "：基本額度，每週重置", "AI Pro $" + c.pro + "：每 5 小時重置，每週上限較高", "AI Ultra $" + c.ultra + " 起：最高額度"].forEach(t => label(w, t, 11, C.text));
  }
  if (family === "large") { w.addSpacer(8); label(w, "官方未公布各方案的數字倍率；估價是用量換算 API 牌價，不是帳單。", 9, C.dim).lineLimit = 3; }
  w.addSpacer();
}

function pickPage(param) {
  const p = String(param || "").replace(/\s+/g, "").toLowerCase();
  if (p.includes("方案") || p.includes("plan")) return planPage;
  if (p.includes("分析") || p.includes("analy") || p.includes("日曆") || p.includes("cal") || p.includes("洞察") || p.includes("insight")) return analysisPage;
  return overviewPage;
}

function build(page, data, family) {
  const ww = widgetWidths(), big = family === "large" || family === "extraLarge";
  const padLarge = big && Device.isPad && Device.isPad();
  const fit = family === "small" ? ww[0] / 158 : Math.min(ww[1] / 338, big ? (padLarge ? ww[1] : ww[1] * 1.047) / 354 : ww[0] / 158);
  FONT_K = String(family).startsWith("accessory") ? 1 : Math.max(0.72, Math.min(family === "small" ? 1 : GROW_MAX, fit));
  const w = new ListWidget();
  w.setPadding(12, 14, 12, 14);
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
  if (!String(family).startsWith("accessory")) {
    if (!applyTheme(w)) w.backgroundColor = C.bg;
  }
  if (!data) {
    header(w, null, "Antigravity");
    w.addSpacer(8);
    label(w, "暫時讀不到 Antigravity 資料", 13, C.text, "bold");
    label(w, "請確認 Mac 上已更新 export_usage.py，且 iCloud 正在同步 antigravity-usage.json。", 10, C.dim).lineLimit = 3;
    w.addSpacer();
  } else if (String(family).startsWith("accessory")) {
    lockPage(w, data, family);
  } else {
    page(w, data, family);
  }
  return w;
}

async function preview(page, data, family) {
  const w = build(page, data, family);
  if (family === "small") await w.presentSmall();
  else if (family === "medium") await w.presentMedium();
  else await w.presentLarge();
}

async function modelDetail(data) {
  const ag = data && data.antigravity;
  if (!ag) return;
  const t = new UITable();
  t.showSeparators = true;
  const h = new UITableRow();
  h.isHeader = true;
  h.addText("Antigravity 各模型 tok/s 明細");
  t.addRow(h);
  (ag.models || []).forEach(m => {
    const sp = m.speed || {};
    const r = new UITableRow();
    r.height = 56;
    const cell = r.addText(
      m.model,
      "加權 " + tps(sp.weighted) + "・p50 " + tps(sp.p50) + "・≥1k " + tps(sp.long_weighted) +
      " tok/s（n=" + (sp.n || 0) + " / 輸出 " + fmt(m.output || 0) + "）"
    );
    cell.titleFont = Font.boldSystemFont(14);
    cell.subtitleFont = Font.systemFont(11);
    t.addRow(r);
  });
  await t.present(true);
}

async function settingsPage(data) {
  const t = new UITable();
  t.showSeparators = true;
  const save = () => { writeJSON(SETTINGS_PATH, SETTINGS); render(); };
  const addHeader = txt => {
    const r = new UITableRow();
    r.isHeader = true;
    r.height = 36;
    r.addText(txt);
    t.addRow(r);
  };
  const addAction = (title, sub, fn) => {
    const r = new UITableRow();
    r.height = sub ? 52 : 44;
    r.dismissOnSelect = false;
    r.addText(title, sub || undefined);
    r.onSelect = fn;
    t.addRow(r);
  };
  const sizeRow = (name, page) => {
    const r = new UITableRow();
    r.height = 44;
    r.addText(name).widthWeight = 40;
    [["小", "small"], ["中", "medium"], ["大", "large"]].forEach(([lab, fam]) => {
      const b = r.addButton(lab);
      b.widthWeight = 20;
      b.centerAligned();
      b.onTap = async () => { await preview(page, data, fam); };
    });
    t.addRow(r);
  };
  function render() {
    t.removeAllRows();
    addHeader("預覽");
    sizeRow("總覽", overviewPage);
    sizeRow("分析", analysisPage);
    sizeRow("方案", planPage);
    addAction("鎖定畫面・長方形", null, () => preview(overviewPage, data, "accessoryRectangular"));
    addAction("鎖定畫面・圓形", null, () => preview(overviewPage, data, "accessoryCircular"));
    addHeader("數據");
    addAction("各模型明細", "加權、p50、長輸出（≥1k tok）與總輸出", () => modelDetail(data));
    addHeader("顯示");
    addAction(
      "主指標：" + (SETTINGS.metric === "long_weighted" ? "長輸出 ≥1k tok/s" : "整體加權 tok/s") + "（點一下切換）",
      null,
      () => { SETTINGS.metric = SETTINGS.metric === "long_weighted" ? "weighted" : "long_weighted"; save(); }
    );
    addAction(
      "主題：" + ({ default: "預設", warm: "暖色", night: "夜間" }[SETTINGS.theme] || SETTINGS.theme) + "（點一下切換）",
      null,
      () => { SETTINGS.theme = SETTINGS.theme === "default" ? "warm" : SETTINGS.theme === "warm" ? "night" : "default"; save(); }
    );
    addAction(
      "點標題列重新整理 ↻：" + (SETTINGS.refreshButton ? "開" : "關") + "（iOS 17 以上）",
      null,
      () => { SETTINGS.refreshButton = !SETTINGS.refreshButton; save(); }
    );
    addAction(
      "透明背景：" + (SETTINGS.transparent ? "開" : "關") + "（iOS 27.2 以上）",
      null,
      () => { SETTINGS.transparent = !SETTINGS.transparent; save(); }
    );
    addHeader("版本");
    addAction("Antigravity Token 用量 " + VERSION, "資料來源：antigravity-usage.json", () => {});
    addAction("強制更新（重新下載最新腳本）", "不看版本號，直接從 GitHub 覆蓋這個腳本與所有頁面副本", forceUpdate);
  }
  render();
  await t.present(true);
}

// ---------- 主程式 ----------
const data = await loadData();
if (config.runsInWidget) {
  const family = config.widgetFamily || "large";
  const page = pickPage(args.widgetParameter || pageFromName());
  Script.setWidget(build(page, data, family));
} else if (config.runsInApp) {
  await settingsPage(data);
} else {
  const ag = data && data.antigravity;
  const top = ag && sortedModels(ag)[0];
  const msg = top
    ? "Antigravity 今日輸出 " + fmt((ag.today && ag.today.output) || 0) + " tokens，" +
      shortModel(top.model) + " 平均 " + tps(pickMetric(top)) + " tok/s。"
    : "暫時讀不到 Antigravity 資料。";
  Script.setShortcutOutput(msg);
  if (config.runsWithSiri) Speech.speak(msg);
}
Script.complete();
