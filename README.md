# LLM Router

A local FastAPI web app that routes user questions to Ollama models and lets you load multiple LLMs from the UI.

## What Changed

- Inference backend is now LiteLLM (`litellm`) instead of direct Ollama Python SDK calls.
- Model list/status/load still use Ollama HTTP API directly.
- Routing logic is now a placeholder policy you can replace easily.

## Placeholder Routing Policy

Routing is based on question word count:

- `> 50` words -> `tier-large`
- `15 to 50` words -> `tier-medium`
- `< 15` words -> `tier-small`

Tier resolution:

- If a model named exactly `tier-small`, `tier-medium`, or `tier-large` exists, it is used directly.
- Otherwise, the tier maps by model size:
  - `tier-small` -> smallest model
  - `tier-medium` -> middle-sized model
  - `tier-large` -> largest model

## Requirements

- Ollama running locally (`http://127.0.0.1:11434` by default).
- Python 3.10+.

## Setup

```bash
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
python3 main.py
```

Open `http://127.0.0.1:8000`.

## API

- `GET /api/models`
- `GET /api/models/status`
- `POST /api/models/load`
- `POST /api/ask`

`POST /api/ask` returns:

```json
{
  "model": "...",
  "routing_reason": "...",
  "answer": "..."
}
```

## Environment Variables

- `OLLAMA_BASE_URL` (default: `http://127.0.0.1:11434`)
- `OLLAMA_HTTP_TIMEOUT` (default: `30` seconds)
- `OLLAMA_KEEP_ALIVE` (default: `30m`)
