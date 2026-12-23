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
    label(w, "每日 tokens（近 30 天・有用量 " + c.daily_actual.filter(x => x[1] > 0).length + " 天）", 11, C.dim, "bold");
    w.addSpacer(gap(4));
    const da = c.daily_actual, vals = da.map(x => x[1]), n = da.length;
    addImg(w, labeledBars(vals, C.cache, cw, 26, [[0, md(da[0][0])], [Math.floor(n / 2), md(da[Math.floor(n / 2)][0])], [n - 1, md(da[n - 1][0])]], n - 1), cw, 38);
  }
  w.addSpacer();
  label(w, "7 天 " + fmt((t.last7 && t.last7.actual) || 0) + (cost ? "・估價 今日 " + cost + "・30 天 " + (cost30 || "—") : "・沒有牌價可估費用"), 9, C.dim);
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

// ---- 方案建議（Codex）：OpenAI 沒公布各方案的倍率，只看有沒有撞到上限 ----
// 價格與限制取自 learn.chatgpt.com/docs/pricing、help.openai.com（2026-12-23）：Plus $20 有 5 小時與每週上限，Pro $100 起只有每週上限。
function codexPlanAdvice(d) {
  const week = codexLimit(d, "weekly"), five = codexLimit(d, "five_hour");
  if (!week) return null;
  const log = MEMO.codexPlan || (MEMO.codexPlan = { weeks: {}, hits: [] });
  const weekPct = limitPct(week), key = String(week.resets).slice(0, 13);
  log.weeks[key] = Math.max(log.weeks[key] || 0, weekPct);
  Object.keys(log.weeks).sort().slice(0, -4).forEach(k => delete log.weeks[k]);
  if (five && limitPct(five) >= 100 && !log.hits.includes(String(five.resets).slice(0, 13))) log.hits.push(String(five.resets).slice(0, 13));
  log.hits = log.hits.filter(h => new Date(h + ":00:00Z").getTime() > Date.now() - 7 * 86400000);
  writeJSON(STATE_PATH, MEMO);
  const peak = Math.max(...Object.values(log.weeks)), hits = log.hits.length, plus = !!five;
  const up = plus && (peak >= 80 || hits >= 3);
  return { plus, peak, hits, up, name: up || !plus ? "Pro" : "Plus", price: up ? "$100 起／月" : plus ? "$20／月" : "$100 起／月",
    verdict: up ? "建議升級" : "維持目前方案" };
}
function codexPlanPage(w, d, family) {
  const a = hasCodex(d) && codexPlanAdvice(d);
  if (!a) return oldData(w, "Codex", d, "還沒有 Codex 額度資料");
  header(w, d, family === "small" ? "方案" : "Codex 方案建議");
  w.addSpacer(gap(6));
  const why = "每週高峰 " + Math.round(a.peak) + "%" + (a.plus ? "・近 7 天撞 5 小時上限 " + a.hits + " 次" : "");
  label(w, a.verdict, 11, a.up ? C.warn : C.good, "bold");
  label(w, a.name, 28, C.text, "round");
  label(w, a.price, 11, C.dim);
  if (family !== "small") {
    w.addSpacer(gap(6));
    label(w, why, 11, C.text);
    label(w, "官方未公布各方案倍率，只依撞上限判斷：週高峰達 80% 或一週撞 3 次 5 小時上限才建議升級。", 9, C.dim);
  }
  if (family === "large") {
    w.addSpacer(gap(8));
    ["Plus $20：5 小時＋每週上限", "Pro $100／$200／$500：只有每週上限"].forEach(t => label(w, t, 11, C.text));
  }
  w.addSpacer();
  if (family === "small") label(w, why, 9, C.dim);
}
