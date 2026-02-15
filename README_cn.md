# LLM Router

一个本地 FastAPI Web 应用：可将用户问题路由到 Ollama 模型，并支持在界面中一次加载多个 LLM。

## 本次改动

- 推理后端已改为 LiteLLM（`litellm`），不再直接依赖 Ollama Python SDK。
- 模型发现/状态/预热仍通过 Ollama HTTP API。
- 路由逻辑已独立为占位策略，方便你后续替换。

## 占位路由策略

按问题词数路由：

- `> 50` 个词 -> `tier-large`
- `15 到 50` 个词 -> `tier-medium`
- `< 15` 个词 -> `tier-small`

Tier 到模型的映射：

- 若本地存在同名模型 `tier-small` / `tier-medium` / `tier-large`，直接使用。
- 否则按模型大小回退：
  - `tier-small` -> 最小模型
  - `tier-medium` -> 中位模型
  - `tier-large` -> 最大模型

## 环境要求

- 本地已启动 Ollama（默认 `http://127.0.0.1:11434`）。
- Python 3.10+。

## 安装与启动

```bash
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
python3 main.py
```

打开 `http://127.0.0.1:8000`。

## API

- `GET /api/models`
- `GET /api/models/status`
- `POST /api/models/load`
- `POST /api/ask`

`POST /api/ask` 返回：

```json
{
  "model": "...",
  "routing_reason": "...",
  "answer": "..."
}
```

## 环境变量

- `OLLAMA_BASE_URL`（默认：`http://127.0.0.1:11434`）
- `OLLAMA_HTTP_TIMEOUT`（默认：`30` 秒）
- `OLLAMA_KEEP_ALIVE`（默认：`30m`）
