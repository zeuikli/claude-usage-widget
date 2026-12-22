#!/usr/bin/env python3
"""Every page script name (and every old name or Parameter) picks the intended page."""
import json, re, subprocess, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WANT = {
    "Claude": {"01 總覽": "overviewPage", "02 額度": "limitsPage", "03 小克": "petPage", "04 背景": "backgroundPage",
               "05 時間": "sessionTimePage", "06 紀錄": "recordsPage", "07 費用": "costPage", "08 分析": "analysisPage",
               "09 來源": "sourcesPage", "11 日曆": "calendarPage", "12 速度": "speedPage", "13 洞察": "insightPage",
               "14 趣味": "funPage", "10 節省": "sourcesPage", "15 花絮": "funPage", "節省": "sourcesPage",
               "更多": "funPage", "寵物": "petPage", "狀態": "petPage", "流程": "backgroundPage", "": "usagePage"},
    "Codex": {"01 額度": "codexLimitsPage", "02 紀錄": "codexRecordsPage", "03 費用": "codexCostPage",
              "04 日曆": "codexPage", "05 速度": "codexPage", "06 洞察": "codexCostPage", "日曆": "codexPage",
              "速度": "codexPage", "洞察": "codexCostPage", "分析": "codexCostPage", "總覽": "codexPage", "": "codexPage"},
    "Antigravity": {"01 分析": "analysisPage", "02 日曆": "analysisPage", "日曆": "analysisPage",
                    "洞察": "analysisPage", "速度": "overviewPage", "總覽": "overviewPage", "": "overviewPage"},
}

class TestPageNames(unittest.TestCase):
    def test_pick_page(self):
        for tool, want in WANT.items():
            src = (ROOT / "ios" / (tool + " Token 用量.js")).read_text(encoding="utf-8")
            body = re.search(r"^function pickPage\(param\) \{.*?^\}", src, re.M | re.S).group(0)
            names = sorted(set(re.findall(r"\b\w*Page\b", body)) - {"pickPage"})
            js = "".join("const %s = '%s';" % (n, n) for n in names) + body + \
                "console.log(JSON.stringify(%s.map(pickPage)))" % json.dumps(list(want), ensure_ascii=False)
            got = json.loads(subprocess.check_output(["node", "-e", js]))
            self.assertEqual(dict(zip(want, got)), want, tool)


if __name__ == "__main__":
    unittest.main()
