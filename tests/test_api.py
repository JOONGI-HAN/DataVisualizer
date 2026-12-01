import unittest
from unittest.mock import Mock, patch

import apiTest


class AnalyzeTests(unittest.TestCase):
    def setUp(self):
        self.payload = {
            "rowCount": 5,
            "fields": [{"name": "日期", "type": "date"}, {"name": "测量值", "type": "number"}],
            "suggested": {"type": "line", "x": "日期", "y": "测量值", "reason": "时间序列"},
            "fallback": "测量值呈变化趋势。",
            "outlierCount": 0,
        }

    def test_fallback_without_key(self):
        names = apiTest.validate_payload(self.payload)
        with patch.dict("os.environ", {"OPENROUTER_API_KEY": ""}):
            result = apiTest.analyze(self.payload, names)
        self.assertEqual(result["source"], "template")
        self.assertEqual(result["interpretation"], self.payload["fallback"])

    def test_invalid_ai_fields_do_not_override_chart(self):
        names = apiTest.validate_payload(self.payload)
        response = Mock()
        response.json.return_value = {"choices": [{"message": {"content": '{"type":"scatter","x":"不存在","y":"测量值","features":["数值有所变化"],"conclusion":"数据有变化。"}'}}]}
        with patch.dict("os.environ", {"OPENROUTER_API_KEY": "test"}), patch.object(apiTest.requests, "post", return_value=response):
            result = apiTest.analyze(self.payload, names)
        self.assertEqual(result["type"], "line")
        self.assertEqual(result["x"], "日期")
        self.assertEqual(result["source"], "ai")
        self.assertEqual(result["chartSource"], "rule")
        self.assertEqual(result["insightSource"], "ai")

    def test_ai_recommends_chart_and_plain_language_features(self):
        names = apiTest.validate_payload(self.payload)
        response = Mock()
        response.json.return_value = {"choices": [{"message": {"content": '{"type":"line","x":"日期","y":"测量值","reason":"按日期观察变化","features":["测量值逐日上升"],"conclusion":"这组实验的测量值越来越高，仍需结合实验条件解释。"}'}}]}
        with patch.dict("os.environ", {"OPENROUTER_API_KEY": "test"}), patch.object(apiTest.requests, "post", return_value=response):
            result = apiTest.analyze(self.payload, names)
        self.assertEqual(result["chartSource"], "ai")
        self.assertEqual(result["insightSource"], "ai")
        self.assertEqual(result["features"], ["测量值逐日上升"])
        self.assertIn("越来越高", result["interpretation"])

    def test_rejects_missing_chart_column(self):
        self.payload["suggested"]["x"] = "不存在"
        with self.assertRaises(ValueError):
            apiTest.validate_payload(self.payload)

    def test_pie_requires_few_categories_and_nonnegative_values(self):
        fields = [
            {"name": "类别", "type": "text", "unique": 3},
            {"name": "金额", "type": "number", "min": 0},
        ]
        self.assertTrue(apiTest.valid_chart({"type": "pie", "x": "类别", "y": "金额"}, fields))
        fields[1]["min"] = -1
        self.assertFalse(apiTest.valid_chart({"type": "pie", "x": "类别", "y": "金额"}, fields))


if __name__ == "__main__":
    unittest.main()
