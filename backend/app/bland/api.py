"""Thin Bland API client. Endpoints confirmed live on 2026-11-10 (see LIVE.md)."""

import httpx

from app.bland import settings

CHAT_BASE = "https://us.api.bland.ai"  # the Pathway Chat pages list this host


class BlandError(RuntimeError):
    pass


class Bland:
    def __init__(self, key: str | None = None, transport: httpx.BaseTransport | None = None):
        key = key or settings.api_key()
        if not key:
            raise BlandError("BLAND_API_KEY is not set")
        self.http = httpx.Client(
            headers={"authorization": key, "content-type": "application/json"},
            timeout=60,
            transport=transport,
        )

    def _call(self, method: str, url: str, **kw) -> dict:
        resp = self.http.request(method, url, **kw)
        try:
            data = resp.json()
        except ValueError:
            data = {"raw": resp.text[:300]}
        if resp.status_code >= 400:
            raise BlandError(f"{method} {url} -> {resp.status_code}: {str(data)[:300]}")
        return data

    # account
    def balance(self) -> float:
        return float(self._call("GET", f"{settings.API_BASE}/v1/me")["billing"]["current_balance"])

    # tools (v2). `body` of a rest_api tool carries the url, method, headers and request body.
    def create_tool(self, payload: dict) -> str:
        return self._call("POST", f"{settings.API_BASE}/v2/tools", json=payload)["data"]["id"]

    def update_tool(self, tool_id: str, payload: dict) -> None:
        self._call("POST", f"{settings.API_BASE}/v2/tools/{tool_id}", json=payload)

    # pathways
    def create_pathway(self, name: str, description: str) -> str:
        r = self._call(
            "POST",
            f"{settings.API_BASE}/v1/pathway/create",
            json={"name": name, "description": description},
        )
        return r["data"]["pathway_id"]  # docs show a top-level pathway_id; live wraps it in data

    def update_pathway(self, pathway_id: str, body: dict) -> dict:
        return self._call("POST", f"{settings.API_BASE}/v1/pathway/{pathway_id}", json=body)

    def get_pathway(self, pathway_id: str) -> dict:
        return self._call("GET", f"{settings.API_BASE}/v1/pathway/{pathway_id}")

    def publish_pathway(self, pathway_id: str) -> dict:
        return self._call("POST", f"{settings.API_BASE}/v1/pathway/{pathway_id}/publish", json={})

    def learn_text(self, name: str, text: str, description: str = "") -> str:
        r = self._call(
            "POST",
            f"{settings.API_BASE}/v1/knowledge/learn",
            json={"type": "text", "name": name, "description": description, "text": text},
        )
        data = r.get("data") or {}
        if data.get("id"):
            return data["id"]
        # live: the create response did not carry `id` where the docs say; look it up by name
        listed = self._call("GET", f"{settings.API_BASE}/v1/knowledge")["data"]["kbs"]
        return next(k["id"] for k in listed if k["name"] == name)

    # pathway chat
    def chat_create(self, pathway_id: str, request_data: dict | None = None) -> str:
        body: dict = {"pathway_id": pathway_id}
        if request_data:
            body["request_data"] = request_data
        r = self._call("POST", f"{CHAT_BASE}/v1/pathway/chat/create", json=body)
        return r["data"]["chat_id"]

    def chat_send(self, chat_id: str, message: str | None = None) -> dict:
        body = {"message": message} if message else {}
        return self._call("POST", f"{CHAT_BASE}/v1/pathway/chat/{chat_id}", json=body)["data"]

    # web agent (browser voice through the Bland web SDK)
    def create_web_agent(self, pathway_id: str, max_duration: int, prompt: str) -> str:
        r = self._call(
            "POST",
            f"{settings.API_BASE}/v1/agents",
            json={"prompt": prompt, "pathway_id": pathway_id, "max_duration": max_duration},
        )
        return r["agent"]["agent_id"]

    def authorize_web_agent(self, agent_id: str, request_data: dict) -> str:
        """A single-use session token for the browser; request_data becomes session variables."""
        r = self._call(
            "POST",
            f"{settings.API_BASE}/v1/agents/{agent_id}/authorize",
            json={"request_data": request_data},
        )
        return r["token"]
