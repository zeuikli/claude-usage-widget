#!/usr/bin/env python3
"""Builds ios/Codex Token 用量.js, the Codex-only Scriptable script, from the shared drawing code in
ios/Claude Token 用量.js plus the Codex pieces below.

The two scripts are independent at run time: the Codex script reads codex-usage.json and has its own settings,
state and text-flag files; the Claude script has no Codex code and never reads codex-usage.json.
The drawing framework (colours, themes, tiles, charts, limit helpers) exists in both files, so after changing it in the
Claude script run this again:  python3 tools/build_codex_script.py
Pieces are cut out of the Claude script by anchor text; a missing anchor stops the build instead of producing a broken file.
"""
import os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(ROOT, "ios", "Claude Token 用量.js")
OUT = os.path.join(ROOT, "ios", "Codex Token 用量.js")
s = open(SRC, encoding="utf-8").read()


def between(start, end, include_end=False):
    i = s.index(start)
    j = s.index(end, i + len(start))
    return s[i:j + (len(end) if include_end else 0)]


def func(name):
    """A top-level function (or async function) up to its closing brace at column 0."""
    m = re.search(r"^(?:async )?function %s\(.*?\n\}\n" % re.escape(name), s, re.M | re.S)
    if not m:
        sys.exit("missing function " + name)
    return m.group(0)


version = re.search(r'const VERSION = "([^"]+)"', s).group(1)

shared_top = between("// ---------- 共用 ----------", "// ---------- 設定")
io_helpers = between("function readJSON(p)", "const SETTINGS = ")
framework = between("// Themes change the palette", "// ---------- 狀態 ----------")
mono_ring = func("monoRing")
codex_parts = open(os.path.join(HERE, "codex_parts.js"), encoding="utf-8").read()
handoff_tail = func("handoffTail")
mb_text = "function mbText(mb) { return (mb >= 100 ? Math.round(mb) : mb.toFixed(1)) + \" MB\"; }\n"
new_fn = func("newer")
check_update = func("checkUpdate")
info_fn = func("info")

head = '''// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: light-blue; icon-glyph: chart-line;
// Codex token 用量小工具（獨立腳本）。資料來自 Mac 上 ~/.claude/token-usage/export_usage.py
// 寫到 iCloud Drive 的 codex-usage.json（Mac 每 5 分鐘更新一次）；與 Claude Token 用量互不相干。
// 頁面：在「編輯小工具」的 Script 選「Codex Token 用量」（預設頁）或「Codex Token 用量・<頁名>」（額度、紀錄）。
// 本檔的繪圖共用部分由 tools/build_codex_script.py 從 Claude 腳本切出；Codex 專屬部分在該工具裡。

const fm = FileManager.iCloud();
const path = fm.joinPath(fm.documentsDirectory(), "codex-usage.json");

'''

settings = '''// ---------- 設定（存在 iCloud 的 Scriptable 資料夾；在 App 裡執行腳本即可修改） ----------
const VERSION = "%s";
const REPO = "zeuikli/claude-usage-widget";
const SETTINGS_PATH = fm.joinPath(fm.documentsDirectory(), "codex-usage-settings.json");
const STATE_PATH = fm.joinPath(fm.documentsDirectory(), "codex-usage-state.json");
const TEXT_FLAG_PATH = fm.joinPath(fm.documentsDirectory(), "codex-usage-sync-text.flag");
const MAIN_SCRIPT = "Codex Token 用量";
const DEFAULTS = {
  notifyReset: true,       // 5 小時／每週額度重置時推播
  notifyHigh: true,        // 5 小時額度超過門檻時推播
  highAt: 80,              // 門檻（%%）
  transparent: false,      // 透明背景（iOS 27.2 以上）
  theme: "default",        // default | warm | night
  checkUpdates: true,      // 每 12 小時查一次 GitHub 有沒有新版
  refreshButton: true,     // 點標題列就地重畫（iOS 17 以上）
  syncTranscript: false,   // 讓 Mac 把各 Codex session 最後幾則對話文字放進 iCloud（「紀錄」頁點進去可讀）
};
''' % version

pages = '''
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
'''

records = '''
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
    await info("已複製", "到 Mac 開一個新的 Codex session 貼上即可。" + (h ? "" : "\\n\\n目前沒有對話備份，只帶得出紀錄位置。"));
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
    r.height = 34 + Math.min(12, Math.ceil(m.text.length / 38) + m.text.split("\\n").length) * 16;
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
'''

side = '''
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
    const stale = newer(VERSION, res.version) ? "\\n注意：GitHub 上的腳本（" + res.version + "）比目前的（" + VERSION + "）舊。" : "";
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
'''

main = '''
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
  const p = String(param || "").replace(/\\s+/g, "").toLowerCase();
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
'''

build_and_run = '''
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
'''

# The Codex block expects Claude's file-size helpers only through mbText; limitColor/resetText come with the framework.
out = (head + shared_top + settings + io_helpers + "const SETTINGS = Object.assign({}, DEFAULTS, readJSON(SETTINGS_PATH));\n"
       "const MEMO = readJSON(STATE_PATH);\n\n" + framework + mono_ring + "\n" + mb_text + "\n" + codex_parts + "\n"
       + handoff_tail + "\n" + info_fn + "\n" + new_fn + "\n" + check_update
       + pages + records + side + main + build_and_run)
open(OUT, "w", encoding="utf-8").write(out)
print(OUT, len(out.split("\n")), "lines, version", version)
