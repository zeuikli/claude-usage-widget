# Codex 支援盤點（2026.12.07.1）

Mac 端 `mac/codex_usage.py` 讀 `~/.codex/sessions/**/rollout-*.jsonl(.zst)`，只輸出計數（tokens、速度、估價、額度百分比、session id／大小／時間）。
不輸出 cwd、專案名稱、session 標題、prompt。沒有 Codex 資料時 `claude-usage.json` 沒有 `codex` 欄位，所有 Codex 區塊不畫，Claude 顯示不變。
測試：`/opt/homebrew/bin/python3 tools/test_codex_usage.py`（合成 .jsonl.zst、壞行、已知數字）。
版面稽核：`cd tools/preview && python3 make_stress.py && python3 -m http.server 8765`，開 `http://127.0.0.1:8765/audit.html`，結束時分頁標題是 `audit-done FAIL=N`（N 必須是 0）。

資料來源與算法
- 額度：最新一筆 `token_count.rate_limits`；用 `window_minutes` 判斷 5 小時（≤1440 分）與每週，不靠 primary／secondary 名稱。`resets_at` 已過就標 `expired`，小工具顯示「已重置」，不顯示舊百分比。
- tokens：`token_usage_record.usage`；「實際」＝輸入扣掉快取＋輸出，「含快取」＝ total_tokens。
- 速度（`speed_method`）：輸出 tokens ÷（該回應的 token_usage_record 時間 − 它之前最近的觸發行：使用者訊息、工具結果或 task_started）；少於 100 輸出 tokens 或不在 1–600 秒的不算；報 p50 與樣本數。含等第一個字與思考，等同 Claude「速度」頁的「含等待」。
- 估價：`https://developers.openai.com/api/docs/pricing.md` 的 Standard 表（每天讀一次，失敗沿用 `openai-prices.json`，來源標 official／cache／none）；快取輸入照快取價，輸入超過長上下文門檻（頁面寫 272K）用長上下文價。表上沒有的模型標「未定價」，不編數字。用 ChatGPT 方案時 Codex 不按 token 計費，這是「若以 API 計價」的估算。

| 功能 | Claude | Codex | 說明 |
| --- | --- | --- | --- |
| 5 小時與每週額度（百分比＋相對重置時間） | 有 | 有 | 額度頁（小／中／大，嵌在圓環旁）、Codex 頁與鎖定畫面（單行、長方形有重置時間；圓形有 5 小時 %，有 session 等你時讓位給「等你 N」）；已重置顯示「已重置」。其他頁面不放額度，避免擠掉原有內容 |
| 額度頁圓環、即時倒數、「照目前速度」預估 | 有 | 部分 | Codex 在「Codex」頁用數字＋重置時間；預估用完時間未做 |
| 今日／近 7 日／近 30 日 tokens | 有 | 有 | 「Codex」頁；用量頁中尺寸一行、大尺寸第二條每日 tokens 長條 |
| 每日圖表（30 日） | 有 | 有 | Codex 頁大尺寸每日 tokens；每日費用已匯出 `daily_cost`，頁面未畫 |
| 日曆熱度圖（180 日）、最長連續天數 | 有 | 未做 | Codex 只快取 30 日 |
| 趣味／更多（時段、星期、連續天數、工具次數） | 有 | 未做 | 資料可由時間戳算，留下一版 |
| 洞察（停止原因、工具錯誤、思考） | 有 | 不適用 | Codex 紀錄沒有對應欄位 |
| 速度（p50、樣本數） | 有 | 有 | 速度頁把 Codex 模型併入長條並註明含等待；只有「含等待」一種；Codex 紀錄沒有思考時間欄位，不拆生成／等第一個字 |
| 費用（今日、30 日、各模型） | 有 | 有 | 官方牌價頁；費用頁大尺寸把 Codex 模型併入各模型清單（此時不列各月份）、中尺寸一行 Codex 估價；沒有各月份帳本與「方案的幾倍」（訂閱不同） |
| 各模型表 | 有 | 有 | Codex 頁（中／大）與 App 內「Codex 各模型明細」 |
| 狀態、寵物、背景工作、Workflow、Session 時間與代理數 | 有 | 不適用 | 依賴 Claude Desktop 的 session 中繼資料、Remote Control、子代理與 Workflow；Codex 紀錄沒有「等你回應」「背景工作」這類狀態 |
| 紀錄頁：session 列表、大小、最後活動 | 有 | 有 | 每個 rollout 檔一列，以模型命名（不輸出標題與資料夾）；大小為磁碟上大小（.zst 為壓縮後） |
| 200 MB 警告與通知 | 有 | 不適用 | 是 Claude Desktop 匯出的上限，Codex 沒有 |
| 取回紀錄與接手提示 | 有 | 有 | Codex 的提示含 rollout 路徑、讀法與（備份開啟時）最後的指示與回報 |
| 對話備份（`同步對話文字`／`sync-text.on`，預設關） | 有 | 有 | 同一個開關；Codex 只備份最新 8 個 session 的最後 12 則文字，不含工具輸出與系統／developer 文字 |
| 通知：額度重置、5 小時用量過門檻 | 有 | 有 | 沿用同一組設定，各自的通知 id 與記憶欄位 |
| 通知：session 等你回應 | 有 | 不適用 | 同上，沒有對應狀態 |
| 提醒事項／行事曆（每週額度） | 有 | 未做 | 目前只對 Claude 建立 |
| 鎖定畫面三種版型 | 有 | 有 | 見第一列 |
| 趣味、洞察、更多、日曆、狀態、寵物、背景、時間、流程頁的 Codex 內容 | 有 | 不適用／未做 | 沒有資料對應的頁面不加 Codex（也不放額度），見上方各列 |
| Siri 語音摘要 | 有 | 有 | 多一句 Codex 額度與今日 tokens |
| 各頁面 Script 副本 | 有 | 有 | 多一份「Claude Token 用量・Codex」 |
| `doctor.sh` | 有 | 有 | 檢查 `~/.codex/sessions` 與 python 的 `compression.zstd`（`[--]` 級，不擋安裝） |
| `heartbeat.py`（Claude Desktop 與 Remote Control） | 有 | 不適用 | Codex 沒有對應的常駐程式 |
| session-transcript skill | 有 | 有 | 新增 `codex-list`、`codex-read`；`handoff` 只支援 Claude |
| 更新檢查 | 共用 | 共用 | 版本號同一個 |
