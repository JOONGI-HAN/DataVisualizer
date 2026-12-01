"""Optional AI enhancement API for 析数台.

Start with: python apiTest.py
The browser performs CSV parsing and statistical fallbacks without this service.
"""

import json
import logging
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import requests
from dotenv import load_dotenv

load_dotenv()
LOG = logging.getLogger(__name__)
MAX_BODY = 64 * 1024
ALLOWED_TYPES = {"bar", "line", "scatter", "pie"}
SYSTEM_PROMPT = (
    "你是给学生写实验数据报告的分析助手。输入只有数据的汇总统计，不含完整 CSV。"
    "根据字段类型、分组均值、首末变化、相关系数、缺失和异常信息，从 bar、line、scatter、pie "
    "中选择最合适的图表。只有明确展示少量类别的整体占比且数值非负时才选 pie；"
    "pie 按类别求和，没有可用数值时按类别计数。用准确字段名解释选图理由。"
    "用通俗中文给出 2-3 条可由统计摘要直接支持的数据特征，以及 2-4 句结论。"
    "不能编造数值、因果关系、显著性或实验背景；信息不足时明确说不确定。"
    "只返回 JSON 对象："
    '{"type":"bar","x":"准确字段名","y":"准确字段名","reason":"选图理由",'
    '"features":["数据特征1","数据特征2"],"conclusion":"通俗结论"}。'
    "x、y 必须是 fields 中的字段名；若不能判断，沿用 suggested。"
)


def fallback(payload):
    suggested = payload["suggested"]
    return {
        "source": "template",
        "chartSource": "rule",
        "insightSource": "template",
        "aiStatus": "missing_key",
        "type": suggested["type"],
        "x": suggested["x"],
        "y": suggested["y"],
        "reason": suggested.get("reason", ""),
        "interpretation": payload.get("fallback", ""),
        "features": [],
    }


def validate_payload(payload):
    if not isinstance(payload, dict):
        raise ValueError("请求体必须是 JSON 对象")
    fields = payload.get("fields")
    suggested = payload.get("suggested")
    if not isinstance(fields, list) or not 1 <= len(fields) <= 100:
        raise ValueError("fields 应包含 1–100 个字段")
    names = set()
    for field in fields:
        if not isinstance(field, dict) or not isinstance(field.get("name"), str):
            raise ValueError("字段名称无效")
        names.add(field["name"])
    if not isinstance(suggested, dict) or suggested.get("type") not in ALLOWED_TYPES:
        raise ValueError("图表推荐无效")
    if suggested.get("x") not in names or suggested.get("y") not in names:
        raise ValueError("图表字段不存在")
    if not isinstance(payload.get("rowCount"), int) or payload["rowCount"] < 1:
        raise ValueError("行数无效")
    return names


def valid_chart(candidate, fields):
    field_info = {field["name"]: field for field in fields}
    types = {name: field.get("type") for name, field in field_info.items()}
    chart_type, x, y = candidate.get("type"), candidate.get("x"), candidate.get("y")
    if chart_type not in ALLOWED_TYPES or x not in types or y not in types:
        return False
    if chart_type == "scatter":
        return types[x] == types[y] == "number" and x != y
    if chart_type == "line":
        return types[y] == "number"
    if chart_type == "pie":
        few_categories = types[x] == "text" and 2 <= field_info[x].get("unique", 0) <= 10
        nonnegative = types[y] == "number" and (field_info[y].get("min") is not None and field_info[y]["min"] >= 0)
        return few_categories and (nonnegative or x == y)
    return types[y] == "number" or x == y


def parse_ai_json(content):
    if not isinstance(content, str):
        raise ValueError("模型响应不是文本")
    content = content.strip()
    if content.startswith("```"):
        content = content.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
    if not content.startswith("{"):
        content = content[content.find("{"):content.rfind("}") + 1]
    return json.loads(content)


def analyze(payload, names):
    result = fallback(payload)
    api_key = os.getenv("NUWAFLUX_API_KEY", "")
    if not api_key:
        return result
    safe_payload = {
        "rowCount": payload["rowCount"],
        "missingCells": payload.get("missingCells", 0),
        "fields": payload["fields"],
        "selected": payload.get("selected", {}),
        "suggested": payload["suggested"],
        "outlierCount": payload.get("outlierCount", 0),
        "outlierExamples": payload.get("outlierExamples", [])[:5],
        "outlierMethod": payload.get("outlierMethod", ""),
    }
    result["aiStatus"] = "service_error"
    try:
        response = requests.post(
            "https://api.nuwaflux.com/v1/chat/completions",
            headers={"Authorization": "Bearer " + api_key, "Content-Type": "application/json"},
            json={
                "model": "gpt-5-mini",
                "messages": [
                    {"role": "system", "content": SYSTEM_PROMPT},
                    {"role": "user", "content": json.dumps(safe_payload, ensure_ascii=False)},
                ],
            },
            timeout=25,
        )
        response.raise_for_status()
        candidate = parse_ai_json(response.json()["choices"][0]["message"]["content"])
        if not isinstance(candidate, dict):
            return result
        if valid_chart(candidate, payload["fields"]):
            result.update(type=candidate["type"], x=candidate["x"], y=candidate["y"])
            result["source"] = "ai"
            result["chartSource"] = "ai"
            if isinstance(candidate.get("reason"), str):
                result["reason"] = candidate["reason"][:300]
        features = candidate.get("features")
        if isinstance(features, list):
            result["features"] = [item.strip()[:250] for item in features[:3] if isinstance(item, str) and item.strip()]
        conclusion = candidate.get("conclusion", candidate.get("interpretation"))
        if isinstance(conclusion, str) and conclusion.strip():
            result["interpretation"] = conclusion.strip()[:1200]
            result["source"] = "ai"
            result["insightSource"] = "ai"
        result["aiStatus"] = "used" if result["source"] == "ai" else "invalid_response"
    except (requests.RequestException, ValueError, KeyError, IndexError, TypeError) as exc:
        LOG.warning("AI enhancement unavailable: %s", exc)
    return result


class Handler(BaseHTTPRequestHandler):
    def _headers(self, status):
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Vary", "Origin")
        self.end_headers()

    def _send(self, status, value):
        self._headers(status)
        self.wfile.write(json.dumps(value, ensure_ascii=False).encode("utf-8"))

    def do_OPTIONS(self):
        self._headers(204)

    def do_POST(self):
        if self.path != "/api/analyze":
            self._send(404, {"error": "接口不存在"})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= MAX_BODY:
                self._send(413, {"error": "请求过大或为空"})
                return
            payload = json.loads(self.rfile.read(size))
            names = validate_payload(payload)
        except (ValueError, TypeError, json.JSONDecodeError) as exc:
            self._send(400, {"error": str(exc)})
            return
        self._send(200, analyze(payload, names))


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    port = int(os.getenv("PORT", "8000"))
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"析数台 AI 接口运行于 http://127.0.0.1:{port}")
    server.serve_forever()

