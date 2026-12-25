# Claude／Codex／Antigravity 用量小工具（iPhone 主畫面 × Mac）

把 Mac 上 Claude Code（Claude Desktop 的 Code 分頁與終端機 CLI）的使用量、方案額度和 session 狀態，
顯示在 iPhone 主畫面的小工具上；也支援 OpenAI Codex 與 Google Antigravity，各是一個獨立的 Scriptable 腳本、各讀自己的資料檔（見「Codex」「Antigravity」兩節）。資料由 Mac 產生，經 iCloud 雲碟送到手機，不經過任何第三方伺服器。

<img src="docs/images/widgets/5-pet-large.png" width="360" alt="小克">

```
Mac（每 5 分鐘）                       iCloud 雲碟                    iPhone
~/.claude/projects 的使用紀錄  ─┐
Claude Desktop 的 session 狀態 ─┼─▶ claude-usage.json ─▶ Scriptable 小工具
claude /usage 的方案額度       ─┤
心跳（每分鐘）                  ─┘
```

## 交給 Claude 自動設定（推薦）

在 Mac 打開 **Claude Code**（Claude Desktop 的 Code 分頁或終端機 `claude`），貼上這一句：

> 請幫我安裝 https://github.com/zeuikli/claude-usage-widget 這個 iPhone 小工具：照 repo 裡 CLAUDE.md 的步驟在這台 Mac 設定好、跑 doctor.sh 驗證，再帶我完成 iPhone 上的步驟。

Claude 會：檢查環境 → 問你兩個選項（插電時是否保持清醒、是否要心跳）→ 安裝 → 用 `doctor.sh` 驗證 →
告訴你 iPhone 上剩下的 3 步（安裝 Scriptable、加小工具、從 Script 清單選頁面）。iPhone 的部分 Apple 不允許程式代勞，需要你自己點。

之後想改版面，也可以直接跟 Claude 說，例如「把小克改成藍色」「大尺寸用量頁加一張快取圖」——它會先用預覽器給你看，確認後再更新到手機。

## 手動安裝（不用 Claude 也可以）

1. 下載：`git clone https://github.com/zeuikli/claude-usage-widget`，或按 Code → Download ZIP 解壓縮。
2. Mac：在資料夾裡依序執行 `bash doctor.sh --pre`、`bash install.sh`、`bash doctor.sh --wait`（全部 `[OK]` 就完成）。
3. iPhone：安裝 Scriptable，加一個 Scriptable 小工具，Script 直接選想看的頁面（例如「Claude Token 用量・12 速度」）。

## 會看到什麼

Claude 小工具有十四頁（Codex 與 Antigravity 另外是各自獨立的腳本，見下表與後面兩節），在「編輯小工具」的 **Script** 清單直接選：「Claude Token 用量」是用量頁，其他頁是「Claude Token 用量・<編號> <頁名>」（編號讓清單照常用順序排）（Mac 會自動放好這些頁面腳本，內容與主腳本相同，只是依名稱決定頁面），不需要填 Parameter。每頁都有小、中、大三種尺寸。以前在 Parameter 填過頁名的小工具照樣有效，不必改。不想要頁面腳本可在 LaunchAgent 加環境變數 `USAGE_WIDGET_PAGE_SCRIPTS=0`。

| Script 名稱 | 頁面 | 內容 |
| --- | --- | --- |
| Claude Token 用量 | 用量 | 近 30 天實際使用、快取、今天、每日長條圖、5 小時與每週額度 |
| Claude Token 用量・01 總覽 | 一頁總覽 | 額度圓環、等你／新回覆／執行中的數量、費用估價與最大用量來源放在同一頁（小：圓環與數量；中：圓環加四行重點；大：再加 session 列與費用卡） |
| Claude Token 用量・02 額度 | 方案額度 | 圓環儀表、即時倒數到重置；大尺寸另有「照目前速度」：重置時大約用到多少、夠不夠用，不夠時估計幾點用完 |
| Claude Token 用量・03 小克 | 小克 | 一隻跟著 session 狀態換表情的小寵物；體力＝5 小時額度、飽足＝今天用量、天線＝Remote Control；大尺寸另列 session 在問什麼、新回覆數與 5 小時／每週額度 |
| Claude Token 用量・04 背景 | 背景工作 | 還在跑的背景指令、子代理、多代理流程：各跑了多久、流程完成幾個代理、屬於哪個 session；最近一小時完成的（成功或沒成功）；大尺寸列出第一個流程的各階段進度 |
| Claude Token 用量・05 時間 | Session 時間 | 現在跑最久的 session 這一回合跑了多久、30 天最長的一回合、今天工作多久與幾回合；一回合的中位數與最慢的 10%、最長連續工作、一般 session；跑最久的 session（工作時間、從開始到最後、最長連續、回覆數），還在跑的標 ⚡ |
| Claude Token 用量・06 紀錄 | Session 紀錄 | 各 session 的紀錄大小與 200 MB 匯出上限：150 MB 變橘、200 MB 變紅並提醒開新 session；點一列取回那個 session 的紀錄（複製接手提示，可選讀最後幾則對話） |
| Claude Token 用量・07 費用 | API 估價 | 照 API 牌價換算近 30 天值多少錢、是訂閱月費的幾倍、今天與本月、快取省下多少、各模型與各月份 |
| Claude Token 用量・08 分析 | Claude 分析 | 今天估價、子代理占比、快取過期重寫次數與金額、今天各模型、成本組成；大型版加近 7 天快取健康與最近兩個每週額度週期。 |
| Claude Token 用量・09 來源 | 用量來源 | Mac 的 `claude /usage` 附的「What's contributing to your usage?」：近 24 小時與近 7 天各項來源佔用量的比例（長時間 session、換任務沒清空、子代理、過大的指示檔⋯，比例互相重疊）和對應的建議，另列子代理與 MCP 排行；只算這台 Mac；大尺寸附節省數字（起始 context、200k 以上請求、清除提醒） |
| Claude Token 用量・10 方案 | 方案建議 | 依每週額度用量建議訂閱 Pro／Max／Ultra，列出各方案會用到幾成 |
| Claude Token 用量・11 日曆 | 使用日曆 | 半年熱力圖（像 GitHub 的貢獻圖）、目前與最長連續天數、最忙的一週 |
| Claude Token 用量・12 速度 | 各模型 tok/s | 生成速度、等第一個字的時間、思考與工具輸入速度（近 30 天中位數） |
| Claude Token 用量・13 洞察 | 背後的數據 | 你說一句 Claude 回幾次、思考占輸出多少、工具成功率、子代理用的模型、自動核准與壓縮次數、Claude Code 版本 |
| Claude Token 用量・14 趣味 | 趣味統計 | 連續使用天數、最常用的時段、快取省下多少（依 API 定價估算）、最忙的一天；夜貓指數、工具排行、最長的對話、寫出幾本書 |
| Codex Token 用量 | 總覽 | 今日與 7 天實際 tokens、30 天估價、各模型近 30 天 tokens 排行；中、大尺寸含 7 天實際 tokens |
| Codex Token 用量・01 額度 | 額度 | 5 小時與每週額度（含重置時間） |
| Codex Token 用量・02 紀錄 | Session 紀錄 | 各 Codex session 的大小與最後活動；點一列取回紀錄、複製接手提示 |
| Codex Token 用量・03 費用 | API 估價 | 今日、近 7 天、近 30 天與各模型照 OpenAI API 牌價的估算（訂閱制不按 token 計費）；各模型回覆占比，大尺寸有每日估價與每日 token 圖、快取輸入與推論占比 |
| Antigravity Token 用量 | 總覽 | 主力模型 tok/s、今日輸出、最快的模型；大尺寸列各模型整體、p50、≥1k 速度與樣本數 |
| Antigravity Token 用量・01 分析 | Antigravity 分析 | 各模型的輸出占比對回合占比、快取讀取占比、API 牌價估算、大型版的每日輸出與每日估價圖；快取命中率、回合數與平均輸出 |

Codex 與 Antigravity 的頁面各是獨立腳本（資料檔分別是 `codex-usage.json`、`antigravity-usage.json`），沒有該工具的使用紀錄時不會產生資料檔，也不影響 Claude 各頁。

另外還有**鎖定畫面小工具**（圓形、長方形、單行）與 **Siri 語音摘要**，見下方。

以下是 各頁 × 3 種尺寸的模擬圖（示範資料，非真實帳號）。實機字型寬度會略有不同。

### 用量

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/1-usage-small.png" width="170" alt="用量・小"> | <img src="docs/images/widgets/1-usage-medium.png" width="340" alt="用量・中"> | <img src="docs/images/widgets/1-usage-large.png" width="340" alt="用量・大"> |

iPhone 實機（中尺寸）：標題列右邊的 ↻ 表示整條標題列可以點，點了就在主畫面重新整理，不必打開 Scriptable（iOS 17 以上）。

<img src="docs/images/app/home-medium-refresh.png" width="435" alt="iPhone 實機的用量頁中尺寸小工具，標題列右邊有重新整理圖示">

### 總覽

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/19-overview-small.png" width="170" alt="總覽・小"> | <img src="docs/images/widgets/19-overview-medium.png" width="340" alt="總覽・中"> | <img src="docs/images/widgets/19-overview-large.png" width="340" alt="總覽・大"> |

### 額度

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/6-limits-small.png" width="170" alt="額度・小"> | <img src="docs/images/widgets/6-limits-medium.png" width="340" alt="額度・中"> | <img src="docs/images/widgets/6-limits-large.png" width="340" alt="額度・大"> |

### 小克

小克的心情跟著 session 狀態換——有人等你回應時舉手、有 session 在跑時冒汗、有新回覆時開心、深夜沒事時睡覺；頭上的天線亮綠燈代表 Remote Control 連著。

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/5-pet-small.png" width="170" alt="小克・小"> | <img src="docs/images/widgets/5-pet-medium.png" width="340" alt="小克・中"> | <img src="docs/images/widgets/5-pet-large.png" width="340" alt="小克・大"> |

大尺寸另列 session 在問什麼、新回覆數和 5 小時／每週額度（原本的「狀態」頁併到這裡）。

### 背景

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/14-background-small.png" width="170" alt="背景工作・小"> | <img src="docs/images/widgets/14-background-medium.png" width="340" alt="背景工作・中"> | <img src="docs/images/widgets/14-background-large.png" width="340" alt="背景工作・大"> |

Mac 匯出會逐段讀完整個對話紀錄（記住讀到哪裡，下次接著讀），所以幾小時前啟動、還在跑的背景工作也算得到：

- **指令**：`run_in_background` 的終端機指令；**子代理**：背景執行的子代理；**流程**：Workflow（多代理工作流程），會讀它的進度紀錄算出「完成幾個代理」。
- 收到完成通知就移到「最近一小時完成」，失敗或被停止的標成沒成功。
- 沒有完成通知、而且輸出超過 3 小時沒有更新的（例如被直接停掉），不再算在跑。
- 小尺寸：在跑的數量與分類、流程進度；中尺寸：兩格統計加前兩個工作；大尺寸：最多五個工作（含所屬 session 與已跑多久）和最近完成的三個。

**Workflow 進度**（原本的獨立頁併到這裡；大尺寸列出第一個執行中流程的各階段）：Mac 匯出讀每個背景 Workflow 的進度紀錄（`journal.jsonl`）與腳本開頭宣告的階段：哪些代理開始了、完成了、沒有結果，各在哪個階段；
還沒開始的階段也會列出來。「背景」頁的 Workflow 列也會顯示目前階段。

### 時間

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/15-time-small.png" width="170" alt="Session 時間・小"> | <img src="docs/images/widgets/15-time-medium.png" width="340" alt="Session 時間・中"> | <img src="docs/images/widgets/15-time-large.png" width="340" alt="Session 時間・大"> |

- **工作時間**：同一個 session 相鄰兩次回覆間隔不超過 15 分鐘，就把這段算進工作時間；超過就當作中間休息。「最長連續」是中間沒有休息的最長一段。
- **一回合**：從你送出一句話，到下一句話之前 Claude 的最後一則回覆。「現在這回合」是還在跑的 session 從你最後一句話到現在。
- **一般 session**：近 30 天有 3 次以上回覆的 session，工作時間的中位數。
- **代理數**：每個子代理（Agent 工具或 Workflow 派出的）都有一個自己的紀錄檔，數紀錄檔的數量算今天與近 30 天；「在跑」是背景子代理加上還在跑的 Workflow 尚未完成的代理。狀態頁（大）、背景工作頁與洞察頁都會顯示。

### 紀錄

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/22-records-small.png" width="170" alt="Session 紀錄・小"> | <img src="docs/images/widgets/22-records-medium.png" width="340" alt="Session 紀錄・中"> | <img src="docs/images/widgets/22-records-large.png" width="340" alt="Session 紀錄・大"> |

每個最近 14 天、沒封存的 session 一列：紀錄（`.jsonl`）有多大、離 200 MB 還多遠。Claude Desktop 的匯出功能不接受超過 200 MB 的紀錄，
而且紀錄這麼大時通常也該換新 session 了，所以 150 MB 變橘、200 MB 變紅，並各推播一次（設定頁可關）。

點一列會打開 Scriptable 顯示那個 session：
- **複製接手提示**：貼到 Mac 上新的 Claude Code session 就能接手，不必匯出。提示本身帶工作目錄、原始紀錄路徑，
  開了「同步對話文字」時再帶上你最後的指示與 Claude 最後的回報，所以**沒裝 skill、session 斷線接不回去時也能用**。
- **最後的回報與最後幾則對話**：「同步對話文字」打開後才有（預設關）。手機設定頁可開；也可以在 Mac 執行
  `touch ~/.claude/token-usage/sync-text.on`，不靠手機也開著。

**和 `session-transcript` skill 互為備援**：skill（repo 的 `skills/session-transcript/`，`install.sh` 會裝到 `~/.claude/skills/`）
直接讀 Mac 上的原始紀錄，最完整；小工具的 iCloud 備份在原始紀錄讀不到時頂上，skill 的 `backup` 指令也能讀這份備份。

設定頁「取回 session 紀錄」可以隨時切換到任何一個 session。

### 費用

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/13-cost-small.png" width="170" alt="費用・小"> | <img src="docs/images/widgets/13-cost-medium.png" width="340" alt="費用・中"> | <img src="docs/images/widgets/13-cost-large.png" width="340" alt="費用・大"> |

把每則回覆的 token 照 API 牌價換算：輸入、輸出、快取讀取，以及快取寫入（5 分鐘 1.25 倍、1 小時 2 倍輸入價）。
近 30 天、每日與各模型從逐字稿逐筆算；各月份用 `usage-daily.csv` 帳本（逐字稿刪掉後仍保留），帳本不分快取寫入的時效，
所以用近 30 天的 1 小時寫入比例估。比較的訂閱月費取 Mac 讀到的實際訂閱方案；抓不到時才用設定頁的值（$20／$100／$200，預設 $100）。

這是「如果改用 API 付費要付多少」的估算，不是實際帳單：訂閱只收月費，用量看 5 小時與每週額度。只算這台 Mac 上 Claude Code 的紀錄，
claude.ai 網頁、手機 App 與其他電腦的用量不在內。

**牌價自動更新**：Mac 匯出時每天最多讀一次 Anthropic 官方定價頁（[pricing.md](https://platform.claude.com/docs/en/about-claude/pricing.md)），
解析模型價格表（輸入、5 分鐘與 1 小時快取寫入、快取讀取、輸出），存在 `~/.claude/token-usage/api-prices.json`；小工具會寫「API 牌價 11/28 更新」。
Haiku 5.5 提示超過 10 萬 token 的請求依官方規則用較高的價格。讀不到（離線、頁面改版）時沿用上次成功的價格，失敗後一小時才再試；
從沒成功過就用 `mac/export_usage.py` 內建的 `PRICES`，小工具寫「內建 API 牌價」。不想連網可設環境變數 `USAGE_WIDGET_PRICE_FETCH=0`。
未計入：Fast mode、Batch、US-only 推論的加價或折扣；各月份（帳本）不分 Haiku 長提示。

### 分析

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/20-analysis-small.png" width="170" alt="分析・小"> | <img src="docs/images/widgets/20-analysis-medium.png" width="340" alt="分析・中"> | <img src="docs/images/widgets/20-analysis-large.png" width="340" alt="分析・大"> |

今天估價、子代理占比、快取過期重寫次數與金額、今天各模型、成本組成；大型版加近 7 天快取健康（命中率、每 $100 花費中的過期重寫費、代理類型比較、每日趨勢）與最近兩個每週額度週期（窄螢幕的大型版不顯示週期與寫讀輸出那行）。進行中 session 情境超過 20 萬時，「小克」「總覽」大型版會標出。

### 方案

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/23-plan-small.png" width="170" alt="方案・小"> | <img src="docs/images/widgets/23-plan-medium.png" width="340" alt="方案・中"> | <img src="docs/images/widgets/23-plan-large.png" width="340" alt="方案・大"> |

把每週額度的百分比換算成各方案會用到幾成，建議留有兩成餘裕的最便宜方案。目前方案取 Mac 從 Claude Code 帳號資料讀到的訂閱（抓不到時取設定頁的月費）；換方案後要滿一個完整週期才不再標「暫估」。倍率依 2026-12-23 的官方定價頁，模型別週上限未計。帳號仍有 5 小時上限時，大尺寸會列出；節慶加倍用量期間不建議降級。

### 來源

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/21-sources-small.png" width="170" alt="用量來源・小"> | <img src="docs/images/widgets/21-sources-medium.png" width="340" alt="用量來源・中"> | <img src="docs/images/widgets/21-sources-large.png" width="340" alt="用量來源・大"> |

Mac 的 `claude /usage` 附的用量來源（近 24 小時與近 7 天，比例互相重疊）和建議；大尺寸附節省數字（起始 context、200k 以上請求、清除提醒）。

### 日曆

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/7-calendar-small.png" width="170" alt="日曆・小"> | <img src="docs/images/widgets/7-calendar-medium.png" width="340" alt="日曆・中"> | <img src="docs/images/widgets/7-calendar-large.png" width="340" alt="日曆・大"> |

### 速度

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/12-speed-small.png" width="170" alt="速度・小"> | <img src="docs/images/widgets/12-speed-medium.png" width="340" alt="速度・中"> | <img src="docs/images/widgets/12-speed-large.png" width="340" alt="速度・大"> |

怎麼算的（每則回覆，近 30 天取中位數；輸出少於 200 token 或超過 10 分鐘的不計）：

| 指標 | 算法 |
| --- | --- |
| 含等待 | 輸出 token ÷（最後一行寫入時間 − 它回應的那一行，也就是你的訊息或工具結果的時間） |
| 等第一個字 | 第一行寫入前的時間，扣掉 Claude Code 記錄的思考時間 `thinkingDurationMs` |
| 生成 | 輸出 token ÷（總時間 − 等第一個字），最接近模型實際的出字速度 |
| 思考 | 思考 token（`output_tokens_details.thinking_tokens`）÷ 思考時間 |
| 工具輸入 | 非思考的輸出 token ÷ 工具輸入串流時間（`toolInputStreamMs`） |

時間戳是 Claude Code 寫入紀錄的時間，含網路延遲，所以是「你感受到的速度」而非伺服器端的純推論速度。

### 洞察

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/9-insight-small.png" width="170" alt="洞察・小"> | <img src="docs/images/widgets/9-insight-medium.png" width="340" alt="洞察・中"> | <img src="docs/images/widgets/9-insight-large.png" width="340" alt="洞察・大"> |

這些都從本機 Claude Code 紀錄算出來（近 30 天）：你送出的訊息數、每則回覆的停止原因（還要用工具，或這回合結束）、
輸出 token 裡思考占多少與每次思考花多久、工具結果是否出錯、你按 Esc 中斷的次數、自動壓縮對話時的 token 數、
子代理實際跑的模型、權限決定（設定自動核准／你親手核准／被擋下），以及用過的 Claude Code 版本。

### 趣味

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/2-fun-small.png" width="170" alt="趣味・小"> | <img src="docs/images/widgets/2-fun-medium.png" width="340" alt="趣味・中"> | <img src="docs/images/widgets/2-fun-large.png" width="340" alt="趣味・大"> |

### 在 iPad 與 Mac 上

| iPad（大） | iPad（特大） |
| :-: | :-: |
| <img src="docs/images/widgets/17-ipad-pet-large.png" width="300" alt="iPad・小克・大"> | <img src="docs/images/widgets/17-ipad-background-xl.png" width="600" alt="iPad・背景・特大"> |

| Mac（中） | Mac（大） |
| :-: | :-: |
| <img src="docs/images/widgets/18-mac-time-medium.png" width="330" alt="Mac・Session 時間・中"> | <img src="docs/images/widgets/18-mac-pet-large.png" width="330" alt="Mac・寵物・大"> |

- 寬度照 Apple 人機介面指南的小工具尺寸表算（iPhone 依螢幕大小；iPad 用裝置上的實際尺寸）。iPad 的小工具比 iPhone 窄也比較矮，文字與間距會等比縮小（文字最多縮到 72%），內容最多的幾頁在較矮的尺寸少列一段（例如狀態頁少列一個 session、費用頁不列各月份）。
- iPad 與 Mac 的特大尺寸用大尺寸的版面，寬度拉滿。
- Mac 沒有公布尺寸表，用 329 pt 寬（中、大）當下限，內容一定放得下。
- 預覽器加 `&device=iphone15|ipad11|ipadmini|mac` 可以看各裝置的尺寸；發布前用它檢查過 13 頁 × 5 種裝置 × 各尺寸都沒有超出或擠在一起。

### Codex（獨立腳本）

「Codex Token 用量」讀 Mac 上 `~/.codex/sessions` 彙整出的 `codex-usage.json`，只有計數，不含對話或專案名稱；沒有 Claude 的內容。費用是照 OpenAI API 牌價估算，用 ChatGPT 方案時 Codex 並不按 token 計費。細節與限制見 [docs/codex-support.md](docs/codex-support.md)。以下是用真實計數（無任何名稱）渲染的預覽。

#### 主頁

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/codex-overview-small.png" width="170" alt="主頁・小"> | <img src="docs/images/widgets/codex-overview-medium.png" width="340" alt="主頁・中"> | <img src="docs/images/widgets/codex-overview-large.png" width="340" alt="主頁・大"> |

5 小時與每週額度、今日 token、各模型 30 天 token／tok/s／估價；大尺寸有每日 token 圖。

#### 額度

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/codex-limits-small.png" width="170" alt="額度・小"> | <img src="docs/images/widgets/codex-limits-medium.png" width="340" alt="額度・中"> | <img src="docs/images/widgets/codex-limits-large.png" width="340" alt="額度・大"> |

#### 紀錄

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/codex-records-small.png" width="170" alt="紀錄・小"> | <img src="docs/images/widgets/codex-records-medium.png" width="340" alt="紀錄・中"> | <img src="docs/images/widgets/codex-records-large.png" width="340" alt="紀錄・大"> |

#### 費用

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/codex-cost-small.png" width="170" alt="費用・小"> | <img src="docs/images/widgets/codex-cost-medium.png" width="340" alt="費用・中"> | <img src="docs/images/widgets/codex-cost-large.png" width="340" alt="費用・大"> |

今日、近 7 天、近 30 天與各模型的 API 牌價估算與回覆占比；大尺寸有快取輸入與推論占比、每日估價與每日 token 圖。

### Antigravity（獨立腳本）

「Antigravity Token 用量」讀 `~/.gemini/antigravity/brain` 的 transcript 彙整出的 `antigravity-usage.json`：只有模型名稱、token 數、回合數與速度統計。速度是「模型回應到第一個工具呼叫」的時間差（1–300 秒），含 TTFT 與思考時間，排除工具執行。

#### 主頁

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/antigravity-overview-small.png" width="170" alt="主頁・小"> | <img src="docs/images/widgets/antigravity-overview-medium.png" width="340" alt="主頁・中"> | <img src="docs/images/widgets/antigravity-overview-large.png" width="340" alt="主頁・大"> |

主力模型 tok/s、今日輸出；大尺寸列各模型整體、p50、≥1k 速度與樣本數。

#### 分析

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/antigravity-analysis-small.png" width="170" alt="分析・小"> | <img src="docs/images/widgets/antigravity-analysis-medium.png" width="340" alt="分析・中"> | <img src="docs/images/widgets/antigravity-analysis-large.png" width="340" alt="分析・大"> |

API 牌價估算、各模型輸出占比、快取讀取占比、回合數與平均輸出；大尺寸有每日輸出與每日估價圖。

#### Codex 方案

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/codex-plan-small.png" width="170" alt="Codex 方案・小"> | <img src="docs/images/widgets/codex-plan-medium.png" width="340" alt="Codex 方案・中"> | <img src="docs/images/widgets/codex-plan-large.png" width="340" alt="Codex 方案・大"> |

腳本選「Codex Token 用量・04 方案」。OpenAI 沒公布各方案倍率，週高峰達 80% 或一週撞 3 次 5 小時上限才建議升到 Pro。

#### Antigravity 方案

| 小 | 中 | 大 |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/antigravity-plan-small.png" width="170" alt="Antigravity 方案・小"> | <img src="docs/images/widgets/antigravity-plan-medium.png" width="340" alt="Antigravity 方案・中"> | <img src="docs/images/widgets/antigravity-plan-large.png" width="340" alt="Antigravity 方案・大"> |

腳本選「Antigravity Token 用量・02 方案」。本機沒有額度資料，只列方案價格與 30 天 API 估價。

### 鎖定畫面

| 圓形 | 長方形 | 單行（時間上方） |
| :-: | :-: | :-: |
| <img src="docs/images/widgets/8-lock-circular.png" width="88" alt="鎖定畫面・圓形"> | <img src="docs/images/widgets/8-lock-rectangular.png" width="208" alt="鎖定畫面・長方形"> | <img src="docs/images/widgets/8-lock-inline.png" width="276" alt="鎖定畫面・單行"> |

圓形是 5 小時額度圓環（有 session 等你回應時下方會寫「等你 N」）；長方形多了即時倒數與每週額度；單行是一句話摘要。
iOS 會依鎖定畫面配色自動上色，所以實際顏色跟著你的桌布。加法：長按鎖定畫面 → 自訂 → 鎖定畫面 → 點小工具區 → Scriptable →
選樣式 → 點它選「Claude Token 用量」。鎖定畫面不分頁面。

Codex 與 Antigravity 各有自己的鎖定畫面版型（選「Codex Token 用量」或「Antigravity Token 用量」）：

| | 圓形 | 長方形 | 單行 |
| :-- | :-: | :-: | :-: |
| Codex | <img src="docs/images/widgets/codex-lock-circular.png" width="88" alt="Codex 鎖定畫面・圓形"> | <img src="docs/images/widgets/codex-lock-rectangular.png" width="208" alt="Codex 鎖定畫面・長方形"> | <img src="docs/images/widgets/codex-lock-inline.png" width="276" alt="Codex 鎖定畫面・單行"> |
| Antigravity | <img src="docs/images/widgets/antigravity-lock-circular.png" width="88" alt="Antigravity 鎖定畫面・圓形"> | <img src="docs/images/widgets/antigravity-lock-rectangular.png" width="208" alt="Antigravity 鎖定畫面・長方形"> | <img src="docs/images/widgets/antigravity-lock-inline.png" width="276" alt="Antigravity 鎖定畫面・單行"> |

### Siri 語音摘要

「捷徑」App 新增捷徑：動作加 Scriptable 的「Run Script」選「Claude Token 用量」，捷徑取名「Claude 狀態」。
之後說「嘿 Siri，Claude 狀態」，Siri 會直接念出（不必再加「朗讀文字」動作）：

> Claude 狀態：5 小時用了百分之42，1 小時 21 分後重置；每週用了百分之31；有 1 個 session 在等你回應；1 個 session 在執行；今天用了 169萬 token。

### 設定頁（在 Scriptable 裡執行腳本）

在 Scriptable 點「Claude Token 用量」會打開設定頁，所有選項都存在 iCloud，小工具與 App 共用：

<img src="docs/images/app/settings-preview.png" width="320" alt="設定頁的預覽區：每頁各有小、中、大三個按鈕，下面是鎖定畫面">

（預覽器模擬的設定頁：`tools/preview/?data=sample.json&settings=1&rows=16`；實機外觀以 Scriptable 為準）


| 區塊 | 選項 |
| --- | --- |
| 預覽 | 每頁各有「小／中／大」三個按鈕，點了直接預覽該尺寸；鎖定畫面長方形／圓形 |
| 通知 | **額度重置時通知**（5 小時與每週額度回滿的那一刻，事先排好、時間準）、**5 小時額度用到門檻時通知**（70／80／90%，每個區段一次）、**有 session 等你回應時通知**（附「打開 session」按鈕）、送一則測試通知 |
| 外觀 | **主題**：預設／暖橘漸層／夜空；**透明背景**（顯示桌布，iOS 27.2 以上）；**點標題列重新整理 ↻**（點小工具最上面那一列就地重畫，不必打開 Scriptable；iOS 17 以上，預設開）；**費用頁比較的方案**：$20／$100／$200（預設 $100） |
| 提醒事項與行事曆 | 每週額度用到門檻時建一則提醒事項、把每週額度重置時間寫進行事曆（第一次會詢問權限） |
| 版本 | 自動檢查新版（每 12 小時讀一次 GitHub 上的 `VERSION`，不傳出任何資料）；有新版時小工具底部會提示，設定頁可一鍵更新 |

| 夜空 | 暖橘漸層 |
| :-: | :-: |
| <img src="docs/images/widgets/10-theme-night-large.png" width="300" alt="夜空主題"> | <img src="docs/images/widgets/11-theme-warm-large.png" width="300" alt="暖橘漸層主題"> |
| <img src="docs/images/widgets/10-theme-night-medium.png" width="300" alt="夜空主題・中"> | <img src="docs/images/widgets/11-theme-warm-medium.png" width="300" alt="暖橘漸層主題・中"> |

圖示使用 Apple 的 SF Symbols（模擬圖以色點代替，實機是真正的圖示）。iPad 的特大尺寸會使用大尺寸版面。

開了專注模式（例如睡眠）時，通知會收進「專注模式期間」而不跳橫幅；想讓它照常提醒，到「設定 → 專注模式 → 該模式 → 允許的通知 → App」加入 Scriptable。

通知只能在腳本執行時排定（小工具刷新或你點開時）：「額度重置」時間事先知道，會準時送達；「有 session 等你回應」則取決於 iOS 多久刷新小工具，可能晚幾分鐘。

「幾分鐘前」與重置倒數由 iOS 即時跳動；其他數字在小工具刷新時更新（Mac 每 5 分鐘產生一次資料，
iOS 自己決定多久刷新小工具，通常 5–30 分鐘）。用量、趣味、更多頁點一下會打開 Scriptable 立刻重抓；
小克、額度頁點一下會打開 Claude App（中、大尺寸點某個 session 會直接開那個 session）。

## 需要

- macOS，已用過 Claude Code（會有 `~/.claude/projects/`），有 `python3`。
- iPhone 安裝 [Scriptable](https://apps.apple.com/app/scriptable/id1405459188)，Mac 與 iPhone 登入同一個 Apple 帳號並開啟 iCloud 雲碟。
- 想看 Codex：Mac 上用過 Codex CLI（有 `~/.codex/sessions`；壓縮過的紀錄要 python 3.14 的 `compression.zstd`）。想看 Antigravity：用過 Antigravity Desktop（有 `~/.gemini/antigravity/brain`）。兩者都是選用，沒有就不產生資料。
- 額度（5 小時、每週）需要 Mac 上有登入訂閱方案的 `claude` CLI（`~/.local/bin/claude`）；沒有的話這部分會改用 Claude Desktop 最後一筆紀錄或留空。
- 「小克」頁的 session 資訊來自 Claude Desktop；只用終端機 CLI 的話這頁會比較空。

## Mac 端安裝

```bash
bash install.sh
```

選項（可重複執行，改選項就重跑一次）：

- `--no-keepawake`：不要讓 Mac 插電時保持清醒。預設會用 `caffeinate -s` 讓 Mac **只在插電時**不睡（螢幕照樣關），以免 Remote Control 斷線；用電池時照常睡眠。
- `--no-heartbeat`：不要心跳。心跳每分鐘檢查 Claude Desktop 是否開著（沒開會在背景重新打開）、Remote Control 與網路。
  想暫停自動重開，在 `~/.claude/token-usage/` 建一個 `heartbeat.pause` 檔案。

安裝內容：

| 位置 | 用途 |
| --- | --- |
| `~/.claude/token-usage/export_usage.py` | 每 5 分鐘讀本機 Claude Code 紀錄，寫 `usage-daily.csv`（帳本）與 iCloud 的 `claude-usage.json` |
| `~/.claude/token-usage/heartbeat.py` | 每分鐘心跳，寫 `heartbeat.json` |
| `doctor.sh` | 健檢：安裝前後都能跑，逐項列出 `[OK]`／`[!!]`／`[--]` 與修法 |
| `~/Library/LaunchAgents/claude-usage-widget.*.plist` | 三個背景服務：`export`、`heartbeat`、`keepawake` |
| iCloud `Scriptable/Claude Token 用量.js` | iPhone 小工具腳本 |

立刻重跑一次匯出：

```bash
launchctl kickstart -k gui/$(id -u)/claude-usage-widget.export
```

> 注意：`claude-usage.json` 只能由背景服務寫。從終端機直接執行 `export_usage.py` 寫 iCloud 的檔案，
> 之後背景服務可能永遠卡在開檔（macOS 對 iCloud 檔案的限制）。要手動測試請加
> `USAGE_WIDGET_DIR=/tmp/某個資料夾` 寫到別處。

## iPhone 端

1. 打開 Scriptable，等「Claude Token 用量」出現在腳本清單（iCloud 同步可能要一兩分鐘；如果安裝 Mac 端時還沒裝 Scriptable，背景匯出會在 5 分鐘內自動補上腳本）。點一下執行，可預覽每一頁。
2. 長按主畫面空白處 → 左上「＋」→ 搜尋 Scriptable → 選尺寸 → 加入。
3. 長按新的小工具 → 編輯小工具：Script 選想看的頁面——「Claude Token 用量」（用量）或「Claude Token 用量・12 速度」等。
4. 想多頁，就加多個小工具，或疊成「智慧型堆疊」上下滑。

選用：讓資料更常更新——「捷徑」→ 自動化 →「＋」→ App → 選常開的 App、勾「已關閉」、「立即執行」→
動作加 Scriptable 的「Run Script」選「Claude Token 用量」。從捷徑執行時不會跳選單，只會更新手機上的資料。

## 修改

- 版面都在 `ios/Claude Token 用量.js`，每一頁是一個函式：`usagePage`、`funPage`、`morePage`、`statusPage`、`petPage`、`limitsPage`、`calendarPage`、`insightPage`、`speedPage`，鎖定畫面是 `lockPage`。
  大尺寸用 `BIG` 與 `S(小, 大)` 切換字級；`contentWidth()` 依 iPhone 寬度算內容寬（內容超過實際寬度時，iOS 會把整列字縮小）。
- 資料欄位在 Mac 的 `export_usage.py` 最後組成 `summary`；加欄位後小工具才讀得到。
- 預覽：不用 iPhone 也能看版面。

  ```bash
  cp "ios/Claude Token 用量.js" tools/preview/w.js
  cd tools/preview && python3 -m http.server 8765
  ```

  用瀏覽器開 `http://127.0.0.1:8765/?data=sample.json`（示範資料），一次看 10 頁 × 3 尺寸（加 `&lock=1` 看鎖定畫面）；
  `&pages=小克,額度` 只看指定頁；`&device=ipad11`（或 `iphone15`、`ipadmini`、`mac`）換成其他裝置的小工具尺寸；`&settings=1` 畫出在 Scriptable 裡執行腳本時的設定頁（`&rows=16` 只畫預覽區段）；`&pages=寵物&only=large&shot=1` 只畫一個小工具（README 的圖就是這樣截的）。想看自己的資料，把 iCloud 的 `claude-usage.json` 複製到 `tools/preview/`，網址拿掉 `?data=sample.json`。
  超出邊框的會標紅框。預覽器的尺寸是在 402pt 寬的 iPhone 量的（中、大 360pt 寬，大尺寸 359pt 高），
  實機字寬會略有差異，最後以手機為準。
- 改完把 `.js` 覆蓋到 iCloud 的 Scriptable 資料夾（或貼進 Scriptable），在 Scriptable 裡執行一次即生效。

## 資料與隱私

- 只讀本機檔案：`~/.claude/projects/**/*.jsonl`（token 數、時間、工具名稱、專案資料夾名稱，以及停止原因、思考時間、工具是否出錯、權限決定等統計欄位）、
  Claude Desktop 的 session 紀錄（標題、狀態）與 `remote-control-state.json`。**預設不讀對話內容**；只有在打開「同步對話文字」時（手機設定頁，或 Mac 上有 `~/.claude/token-usage/sync-text.on`），才讀各 session 紀錄最後 1.5 MB，把你和 Claude 最後 12 則文字、你最後 3 則指示與 Claude 最後一則長回覆（不含工具輸出），連同工作目錄與紀錄路徑寫進 iCloud 的 `claude-transcripts.json`；兩個開關都關掉後 Mac 會刪除。
- 會寫進你自己 iCloud 的內容：用量數字、專案資料夾名稱、session 標題與它們的 Remote Control 連結、子代理類型名稱（自訂代理的名稱，顯示在「分析」頁）、訂閱方案名稱與月費（Claude 與 Codex）。
  若標題或專案名稱敏感，分享截圖前請留意。
- Codex：另讀 `~/.codex/sessions` 與 `~/.codex/archived_sessions` 的 `rollout-*.jsonl(.zst)`，只取 token 計數、時間、模型名稱與額度百分比；不輸出 cwd、專案名稱、session 標題或 prompt。每天向 `developers.openai.com` 讀一次公開牌價頁。「同步對話文字」開啟時才讀最新 8 個 Codex session 的訊息文字（不含工具輸出與系統文字），寫進獨立的 `codex-transcripts.json`（Claude 的對話文字在 `claude-transcripts.json`）；預設關閉。
- Antigravity：另讀 `~/.gemini/antigravity/brain` 與 `~/.gemini/antigravity-cli/brain` 的 `transcript.jsonl`，只取模型名稱、token 數、回合數與時間戳；不輸出 prompt、思考文字、工具輸出或任何憑證，寫進獨立的 `antigravity-usage.json`。
- 額度由 `claude -p /usage --no-session-persistence` 取得；程式本身不讀取任何登入憑證，也不呼叫模型、不花 token。
- 「快取省下」與金額依公開 API 定價估算，不是你的實際帳單。Claude Desktop 一般聊天不在本機紀錄裡，不會被計入。
- Claude Desktop 的 session 檔是 App 內部格式，App 改版後「小克」頁可能失效；其他頁不受影響。

## 移除

```bash
bash uninstall.sh
```

再到 iPhone 刪除小工具與 Scriptable 腳本；不要的資料刪 `~/.claude/token-usage/`。

## 更新紀錄

見 [CHANGELOG.md](CHANGELOG.md)。

## 授權

MIT License，歡迎自由使用與修改。本專案與 Anthropic 無關；「小克」是原創角色。
