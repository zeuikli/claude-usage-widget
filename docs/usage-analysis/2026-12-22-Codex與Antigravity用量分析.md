# Codex 與 Antigravity 用量分析（2026-12-22）

資料：小工具匯出的 codex-usage.json（12/22 19:37，含封存 session 修正）與 antigravity-usage.json（19:32），只算這台 Mac。Claude 見 `2026-12-22-Claude用量分析.md`。

## 1. 今天與近 7 天
| 工具 | 今天 | 近 7 天 |
|---|---|---|
| Claude（截至 19:29） | 約 $303 | 約 $745 |
| Codex | 0 | 0（最後用量 12/15） |
| Antigravity | 0 | 12/18–12/21：2,250 回合、輸出 1.92M |

Codex 官方讀數每週 5%（12/28 重置），但本機這 7 天沒有紀錄，推論用量來自其他裝置、雲端或沒寫入本機紀錄的 session。

## 2. Codex 近 30 天
回覆 14,935 則、實際 token 41.6M（input 不含快取＋output）、估價約 $140（API 牌價換算，ChatGPT 方案不按 token 扣款）。

| 模型 | 回覆 | 實際 token | 估價 | 速度 p50（tok/s） |
|---|---|---|---|---|
| gpt-6.1-terra | 5,294 | 17.2M | $66.96 | 37.5 |
| gpt-6.2-astra | 384 | 1.5M | $33.77 | 27.5 |
| gpt-6.2-sol | 692 | 2.1M | $17.76 | 33.6 |
| gpt-6-luna | 8,324 | 19.0M | $14.93 | 41.4 |
| gpt-6.1-sol | 200 | 1.6M | $5.93 | 33.2 |
| gpt-6-sol | 41 | 0.1M | $1.15 | 37.4 |

- 用量集中在 12/8–12/15。12/8 最高（16.6M、約 $79）。
- 單一封存 session 就有 6,117 則、14.5M、約 $54。
- astra 回覆占 3%，估價占 24%。
- 沒有未定價的模型。
- 12/19 報告的 7,686 則／$47.72 少算了封存 session，以輸出 token（4.1M 對 51.5M）和估價（約 $140 對 $4,311）看，Codex 仍遠小於 Claude；兩邊「實際 token」定義不同（Claude 不含快取寫入），不能直接比。

## 3. Antigravity（紀錄自 12/11）
24 個對話、3,649 回合、input 52.3M、快取讀取 854M、輸出 3.27M。直接讀 transcript 重算，回合數與輸出 token 一致。小工具沒有牌價資料，不估金額。

| 模型 | 回合 | 輸出 | 速度 p50（tok/s） |
|---|---|---|---|
| gemini-helium-medium | 2,013 | 1.70M | 119.7 |
| gemini-4-neon-medium | 1,393 | 1.34M | 74.9 |
| gemini-4-hydrogen-medium | 173 | 0.11M | 108.9 |
| gemini-helium-high | 55 | 0.11M | 174.2 |
| claude-sonnet-5-5-medium | 9 | 0.005M | 76.0 |
| gemini-4-hydrogen-tiered-high | 6 | 0.004M | 197.7 |

- 最高日 12/12（1,109 回合）與 12/20（1,034 回合、輸出 0.83M）。
- 沒有 Claude 5.6 的紀錄。
- 小工具只算桌面版。Antigravity CLI 另有 19 回合（12/12），未計入。
- 三家速度算法不同，不能跨工具比較。
