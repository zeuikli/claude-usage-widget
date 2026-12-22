# Codex 小工具（獨立腳本，2026.12.19.1 起）

Mac 端 `mac/codex_usage.py` 讀 `~/.codex/sessions` 與 `~/.codex/archived_sessions` 的 `rollout-*.jsonl(.zst)`，只輸出計數（tokens、速度、估價、額度百分比、session id／大小／時間）。
不輸出 cwd、專案名稱、session 標題、prompt。Codex 與 Claude 是兩個獨立的 Scriptable 腳本、兩份資料：「Claude Token 用量」讀 `claude-usage.json`（沒有任何 Codex 內容、程式碼也沒有），「Codex Token 用量」讀 `codex-usage.json`（只有 Codex）。沒有 Codex 資料時 `codex-usage.json` 不存在（舊檔會被刪），Claude 不受影響。
測試：`/opt/homebrew/bin/python3 tools/test_codex_usage.py`（合成 .jsonl.zst、壞行、已知數字）。
版面稽核：`cd tools/preview && python3 make_stress.py && python3 -m http.server 8765`，開 `http://127.0.0.1:8765/audit.html`，結束時分頁標題是 `audit-done FAIL=N`（N 必須是 0）。

資料來源與算法
- 額度：最新一筆 `token_count.rate_limits`；用 `window_minutes` 判斷 5 小時（≤1440 分）與每週，不靠 primary／secondary 名稱。`resets_at` 已過就標 `expired`，小工具顯示「已重置」，不顯示舊百分比。
- tokens：`token_usage_record.usage`；「實際」＝輸入扣掉快取＋輸出，「含快取」＝ total_tokens。
- 速度（`speed_method`）：輸出 tokens ÷（該回應的 token_usage_record 時間 − 它之前最近的觸發行：使用者訊息、工具結果或 task_started）；少於 100 輸出 tokens 或不在 1–600 秒的不算；報 p50 與樣本數。含等第一個字與思考，等同 Claude「速度」頁的「含等待」。
- 估價：`https://developers.openai.com/api/docs/pricing.md` 的 Standard 表（每天讀一次，失敗沿用 `openai-prices.json`，來源標 official／cache／none）；快取輸入照快取價，輸入超過長上下文門檻（頁面寫 272K）用長上下文價。表上沒有的模型標「未定價」，不編數字。用 ChatGPT 方案時 Codex 不按 token 計費，這是「若以 API 計價」的估算。

獨立腳本的結構
- 檔案：`ios/Codex Token 用量.js`，由 `python3 tools/build_codex_script.py` 產生：繪圖共用部分（配色、主題、卡片、圖表、額度小工具）從 Claude 腳本切出，Codex 專屬部分在 `tools/codex_parts.js` 與該工具裡。改了 Claude 腳本的共用繪圖後要重跑一次。
- 資料檔：`codex-usage.json`（`generated`、`heartbeat`、`codex`）、`codex-transcripts.json`（同步對話文字開啟時）。設定與狀態：`codex-usage-settings.json`、`codex-usage-state.json`；對話文字開關是 `codex-usage-sync-text.flag`（與 Claude 的開關互不影響）。
- 頁面：「Codex Token 用量」（預設：額度、今日 tokens、各模型速度與估價）、「Codex Token 用量・額度」、「Codex Token 用量・紀錄」；鎖定畫面三種版型、Siri 摘要、額度重置與高用量通知、各模型明細與取回 session 接手提示（App 內）。
- 刻意不做：Claude 頁面不再顯示 Codex（額度、用量、費用、速度、紀錄、鎖定畫面都只有 Claude）；Codex 沒有 session 等你回應、200 MB 匯出上限、提醒事項／行事曆。
