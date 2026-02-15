import os
import json
from collections.abc import Mapping
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from litellm import acompletion
from pydantic import BaseModel, Field

app = FastAPI()

script_dir = os.path.dirname(__file__)
static_dir = os.path.join(script_dir, "static")

app.mount("/static", StaticFiles(directory=static_dir), name="static")

OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434")
HTTP_TIMEOUT_SECONDS = float(os.getenv("OLLAMA_HTTP_TIMEOUT", "30"))
DEFAULT_KEEP_ALIVE = os.getenv("OLLAMA_KEEP_ALIVE", "30m")
REQUIRED_TIER_MODELS = 3


# Explicit tier assignment from UI ordered selection.
configured_tier_models: dict[str, str] = {}


class AskRequest(BaseModel):
    question: str = Field(min_length=1)
    selected_models: list[str] = Field(default_factory=list)


class LoadModelsRequest(BaseModel):
    models: list[str] = Field(default_factory=list)
    keep_alive: str = DEFAULT_KEEP_ALIVE


def _as_dict(value: Any) -> dict[str, Any]:
    if isinstance(value, Mapping):
        return dict(value)
    if hasattr(value, "model_dump"):
        dumped = value.model_dump()
        if isinstance(dumped, dict):
            return dumped
    if hasattr(value, "dict"):
        dumped = value.dict()
        if isinstance(dumped, dict):
            return dumped
    return {}


def _normalize_model_name(name: str) -> str:
    return name.strip().strip("'\"` ")


def _word_count(text: str) -> int:
    return len([w for w in text.split() if w.strip()])


def route_tier_by_word_count(question: str) -> tuple[str, str]:
    words = _word_count(question)
    if words > 50:
        return "tier-large", f"Placeholder router: {words} words (>50) -> tier-large."
    if words >= 15:
        return "tier-medium", f"Placeholder router: {words} words (15-50) -> tier-medium."
    return "tier-small", f"Placeholder router: {words} words (<15) -> tier-small."


def _model_size_bytes(model: Mapping[str, Any]) -> int:
    size = model.get("size")
    if isinstance(size, (int, float)):
        return int(size)
    if isinstance(size, str):
        digits = "".join(ch for ch in size if ch.isdigit())
        if digits:
            return int(digits)
    return 2**63 - 1


def _normalize_ollama_models(raw_models: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_models, list):
        return []

    normalized: list[dict[str, Any]] = []
    for item in raw_models:
        item_dict = _as_dict(item)
        if not item_dict:
            continue

        name = item_dict.get("name") or item_dict.get("model")
        if not isinstance(name, str) or not name.strip():
            continue

        normalized.append(
            {
                **item_dict,
                "name": name,
                "model": name,
            }
        )
    return normalized


async def _ollama_get(path: str) -> dict[str, Any]:
    url = f"{OLLAMA_BASE_URL}{path}"
    async with httpx.AsyncClient(timeout=HTTP_TIMEOUT_SECONDS) as client:
        response = await client.get(url)
        response.raise_for_status()
        payload = response.json()
        return payload if isinstance(payload, dict) else {}


async def _ollama_post(path: str, payload: dict[str, Any]) -> dict[str, Any]:
    url = f"{OLLAMA_BASE_URL}{path}"
    async with httpx.AsyncClient(timeout=HTTP_TIMEOUT_SECONDS) as client:
        response = await client.post(url, json=payload)
        response.raise_for_status()
        data = response.json()
        return data if isinstance(data, dict) else {}


async def _get_all_models() -> list[dict[str, Any]]:
    payload = await _ollama_get("/api/tags")
    return _normalize_ollama_models(payload.get("models"))


async def get_routable_models() -> dict[str, Any]:
    try:
        all_models = await _get_all_models()
        if not all_models:
            return {"error": "No Ollama models found. Pull at least one model first."}
        return {"models": all_models}
    except Exception as e:
        return {
            "error": (
                f"Could not query Ollama at {OLLAMA_BASE_URL}. "
                f"Ensure Ollama is running. Error: {repr(e)}"
            )
        }


async def get_running_model_names() -> set[str]:
    try:
        payload = await _ollama_get("/api/ps")
        models = _normalize_ollama_models(payload.get("models"))
        return {m["name"] for m in models if isinstance(m.get("name"), str)}
    except Exception:
        return set()


def _set_configured_tier_models(selected: list[str]) -> None:
    configured_tier_models.clear()
    configured_tier_models.update(
        {
            "tier-small": selected[0],
            "tier-medium": selected[1],
            "tier-large": selected[2],
        }
    )


def _tier_mapping_from_selected(selected: list[str]) -> dict[str, str]:
    return {
        "tier-small": selected[0],
        "tier-medium": selected[1],
        "tier-large": selected[2],
    }


def resolve_tier_to_model(
    tier: str,
    models: list[dict[str, Any]],
    tier_mapping: dict[str, str] | None = None,
) -> tuple[str | None, str]:
    model_names = [m["name"] for m in models if isinstance(m.get("name"), str)]
    if not model_names:
        return None, "No available models to route to."

    active_mapping = tier_mapping if tier_mapping is not None else configured_tier_models
    configured_name = active_mapping.get(tier)
    if not configured_name:
        return None, (
            "No selected tier mapping is configured. "
            "Click 'Run Selected Together' to set 1st=tier-small, 2nd=tier-medium, 3rd=tier-large."
        )
    if configured_name not in model_names:
        return None, f"Configured {tier} model '{configured_name}' is not available in Ollama."
    return configured_name, f"Using configured {tier} model from selected order."


async def generate_with_litellm(model_name: str, question: str) -> str:
    response = await acompletion(
        model=f"ollama/{model_name}",
        api_base=OLLAMA_BASE_URL,
        messages=[{"role": "user", "content": question}],
    )

    choices = getattr(response, "choices", None) or []
    if not choices:
        return ""

    first = choices[0]
    message = getattr(first, "message", None)
    if message is None and isinstance(first, dict):
        message = first.get("message")

    message_dict = _as_dict(message)
    content = message_dict.get("content", "")
    return str(content).strip()


async def generate_with_litellm_stream(model_name: str, question: str):
    url = f"{OLLAMA_BASE_URL}/api/chat"
    payload = {
        "model": model_name,
        "messages": [{"role": "user", "content": question}],
        "stream": True,
    }

    async with httpx.AsyncClient(timeout=None) as client:
        async with client.stream("POST", url, json=payload) as response:
            response.raise_for_status()

            async for line in response.aiter_lines():
                if not line:
                    continue

                try:
                    chunk = _as_dict(json.loads(line))
                except Exception:
                    continue
                if not chunk:
                    continue

                message = _as_dict(chunk.get("message"))
                content = message.get("content")
                if isinstance(content, str) and content:
                    yield content


def _sse(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=True)}\n\n"


@app.get("/api/models")
async def get_models() -> dict[str, Any]:
    models_response = await get_routable_models()
    if "error" in models_response:
        raise HTTPException(status_code=503, detail=models_response["error"])
    return models_response


@app.get("/api/models/status")
async def get_models_status() -> dict[str, Any]:
    models_response = await get_routable_models()
    if "error" in models_response:
        raise HTTPException(status_code=503, detail=models_response["error"])

    running = await get_running_model_names()
    models_with_status = []

    for model in models_response["models"]:
        model_copy = dict(model)
        model_copy["running"] = model_copy.get("name") in running
        models_with_status.append(model_copy)

    return {"models": models_with_status}


@app.post("/api/models/load")
async def load_models(request: LoadModelsRequest) -> dict[str, Any]:
    selected = [_normalize_model_name(name) for name in request.models if name.strip()]
    if not selected:
        raise HTTPException(status_code=400, detail="Select at least one model to load.")
    if len(selected) != REQUIRED_TIER_MODELS:
        raise HTTPException(
            status_code=400,
            detail=(
                "Select exactly 3 models in order: "
                "1st=tier-small, 2nd=tier-medium, 3rd=tier-large."
            ),
        )

    available_response = await get_routable_models()
    if "error" in available_response:
        raise HTTPException(status_code=503, detail=available_response["error"])

    available_names = {m["name"] for m in available_response["models"]}
    invalid = [name for name in selected if name not in available_names]
    if invalid:
        raise HTTPException(status_code=400, detail=f"Unknown model(s): {', '.join(invalid)}")

    failed: dict[str, str] = {}

    for name in selected:
        try:
            await _ollama_post(
                "/api/generate",
                {
                    "model": name,
                    "prompt": " ",
                    "keep_alive": request.keep_alive,
                    "stream": False,
                },
            )
        except Exception as e:
            failed[name] = str(e)

    running_now = await get_running_model_names()
    for name in selected:
        if name in failed:
            continue
        if name not in running_now:
            failed[name] = (
                "Model did not remain running after load request. "
                "Most likely RAM/VRAM capacity is insufficient for all selected models."
            )

    loaded = [name for name in selected if name not in failed]
    _set_configured_tier_models(selected)

    return {
        "requested": selected,
        "loaded": loaded,
        "running": [name for name in selected if name in running_now],
        "failed": failed,
        "keep_alive": request.keep_alive,
        "tier_mapping": dict(configured_tier_models),
    }


@app.get("/")
async def read_index() -> FileResponse:
    return FileResponse(os.path.join(static_dir, "index.html"))


@app.post("/api/ask")
async def ask(request: AskRequest) -> dict[str, Any]:
    models_response = await get_routable_models()
    if "error" in models_response:
        raise HTTPException(status_code=503, detail=models_response["error"])

    models = models_response["models"]
    selected = [_normalize_model_name(name) for name in request.selected_models if name.strip()]
    request_mapping: dict[str, str] | None = None
    if selected:
        if len(selected) != REQUIRED_TIER_MODELS:
            raise HTTPException(
                status_code=400,
                detail=(
                    "When selected_models is provided, it must include exactly 3 models in order: "
                    "1st=tier-small, 2nd=tier-medium, 3rd=tier-large."
                ),
            )
        request_mapping = _tier_mapping_from_selected(selected)

    tier, base_reason = route_tier_by_word_count(request.question)
    model_name, resolution_reason = resolve_tier_to_model(tier, models, request_mapping)

    if not model_name:
        raise HTTPException(
            status_code=400,
            detail=f"Could not select a suitable LLM model. {resolution_reason}".strip(),
        )

    if request_mapping is not None:
        configured_tier_models.clear()
        configured_tier_models.update(request_mapping)

    try:
        answer = await generate_with_litellm(model_name, request.question)
        return {
            "model": model_name,
            "routing_reason": f"{base_reason} {resolution_reason}".strip(),
            "answer": answer,
        }
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Error communicating with model via LiteLLM: {e}")


@app.post("/api/ask/stream")
async def ask_stream(request: AskRequest) -> StreamingResponse:
    models_response = await get_routable_models()
    if "error" in models_response:
        raise HTTPException(status_code=503, detail=models_response["error"])

    models = models_response["models"]
    selected = [_normalize_model_name(name) for name in request.selected_models if name.strip()]
    request_mapping: dict[str, str] | None = None
    if selected:
        if len(selected) != REQUIRED_TIER_MODELS:
            raise HTTPException(
                status_code=400,
                detail=(
                    "When selected_models is provided, it must include exactly 3 models in order: "
                    "1st=tier-small, 2nd=tier-medium, 3rd=tier-large."
                ),
            )
        request_mapping = _tier_mapping_from_selected(selected)

    tier, base_reason = route_tier_by_word_count(request.question)
    model_name, resolution_reason = resolve_tier_to_model(tier, models, request_mapping)
    if not model_name:
        raise HTTPException(
            status_code=400,
            detail=f"Could not select a suitable LLM model. {resolution_reason}".strip(),
        )

    if request_mapping is not None:
        configured_tier_models.clear()
        configured_tier_models.update(request_mapping)

    routing_reason = f"{base_reason} {resolution_reason}".strip()

    async def event_generator():
        yield _sse(
            {
                "type": "meta",
                "model": model_name,
                "routing_reason": routing_reason,
            }
        )
        try:
            async for token in generate_with_litellm_stream(model_name, request.question):
                yield _sse({"type": "delta", "content": token})
            yield _sse({"type": "done"})
        except Exception as e:
            yield _sse(
                {
                    "type": "error",
                    "detail": f"Error communicating with model via LiteLLM: {e}",
                }
            )

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
