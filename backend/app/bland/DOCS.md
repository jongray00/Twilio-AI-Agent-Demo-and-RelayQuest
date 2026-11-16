# Bland docs relied on (read 2026-11-10)

LIVE UPDATE: several items below were corrected by live testing the same day. LIVE.md is the
authority where it disagrees with this file (edge `label` is top-level, the global-prompt node is
rejected, backend calls are Webhook nodes with node-level headers, confirmed endpoint URLs).


Index: https://docs.bland.ai/llms.txt. Every page below was fetched as `<url>.md`. Nothing here was
checked against a live account (no credentials exist); fixtures in `tests/bland/fixtures/` are
labeled `"_source": "docs example, not captured live"`.

## Pages and the exact fields used

**Webhook tools** (https://docs.bland.ai/agents/tools.md, tutorials/tools/overview.md,
tutorials/tools/custom-api.md)
- Webhook tools run GET or POST only. Variables are `{{name}}` in URL, headers, or body; each is
  either an "input variable" the agent fills or resolved from call variables.
- Authorization tab: No Auth / Bearer / API Key (API Key header name defaults to `X-API-Key`).
  Custom headers go on the Headers tab. Secret refs: `{{secret.NAME}}` (body uses the name form).
- Output fields: `ok`, `message`, `data`. For POST the data paths are
  `$.data.rest_api_post_data` (also `rest_api_post_status`, `rest_api_post_status_text`). Extra rows
  use a name plus a JSONPath, e.g. `$.data.rest_api_post_data.prompt.id`. Prompts reference outputs by
  bare name. Failed calls return only `ok` and `message`. Checking at least one output field makes
  the tool wait for the response.
- Timeout 1000-60000 ms; cooldown 1-30 s. Tools attach per prompt with `@`, and do not follow an
  agent into a pathway.
- Built-in pathway variables (tutorials/pathways.md): `{{call_id}}`, `{{from}}`, `{{to}}`,
  `{{now_utc}}`, `{{lastUserMessage}}`, `{{prevNodePrompt}}`.

**Create/Update Tool API** (api-v2/post/tools.md, tools-tool-id.md): fields `name`, `description`,
`integration` (enum incl. `rest_api`), `action`, `input_schema`, `body`, `speech`, `timeout`,
`response_data[] {name,data,context}`, `max_retries`, `cooldown`. Not used: URL and valid `action`
keys for `rest_api` are not stated, so `sync_tools` prints dashboard steps.

**Pathway API** (api-v1/post/pathways.md, update_pathways.md, get/pathway.md):
- Create: `name`, `description` -> `pathway_id`. Update: path param `pathway_id`; body `name`,
  `description`, `nodes[]`, `edges[]`.
- Node: `id`, `type` (Default, End Call, Transfer Call, Knowledge Base, Webhook, ...), `data`.
  `data` fields used: `name`, `text`, `prompt`, `isStart`, `isGlobal`, `globalLabel`, `condition`,
  `transferNumber`, `kb`, `extractVars` as `[[name, type, description]]`. Global prompt is a node
  `{"globalConfig": {"globalPrompt"}, "position"}`.
- Edge: `id`, `source`, `target`, `data.label`.
- Webhook node fields (`url`, `method`, `body`, `responseData`, `responsePathways`) exist but headers
  are not documented, which is why the pathway uses custom tools (they have a Headers tab).

**Inbound number** (api-v1/post/inbound-number-update.md): path param `phone_number`; body
`pathway_id`, `pathway_version`, `record` (default true), `webhook`, `max_duration` (minutes),
`timezone`, `metadata`, `request_data`. Printed by `sync_pathway`.

**Send call** (api-v1/post/calls.md): `POST https://api.bland.ai/v1/calls`, header `authorization`
(`Bearer <key>` or bare key). Body fields used: `phone_number`, `pathway_id`, `request_data`
(only available if answered), `metadata`, `record`, `webhook` (https), `from`, `max_duration`
(minutes, default 30), `wait_for_greeting`, `timezone`. Response: `status`, `message`, `call_id`,
`batch_id`.

**Batch** (api-v2/post/batches.md, tutorials/batch-calls.md): body `global` (needs `task` or
`pathway_id`, no `phone_number`), `call_objects[]` (same schema as /v1/calls, per-recipient
`request_data`), `description` (<=60), `status_webhook`. Response `data.batch_id`, `errors`.

**Post-call webhook** (tutorials/post-call-webhooks.md, tutorials/webhook-signing.md): fields
`call_id`, `c_id`, `call_length` (minutes), `corrected_duration` (seconds, string), `to`, `from`,
`completed`, `created_at`, `started_at`, `end_at`, `inbound`, `queue_status`, `max_duration`,
`error_message`, `variables`, `answered_by`, `record`, `recording_url`, `metadata`, `summary`,
`price`, `call_ended_by`, `transferred_to`, `status`, `pathway_id`, `pathway_logs`, `pathway_tags`,
`concatenated_transcript`, `transcripts[] {id,user,text,created_at}`, `disposition_tag`. Signature
header `X-Webhook-Signature` = HMAC-SHA256 hex of the body with the account secret (Dev Portal >
Keys). Configure inbound webhook on the number, outbound via `webhook`.

**Call details** (api-v1/get/calls-id.md): `GET https://api.bland.ai/v1/calls/{call_id}`; fields
above plus `transcripts[].user` in `user | assistant | robot | agent-action`, `recording_url`
(only if `record` was true), `started_at`, `pathway_logs`.

**Scenarios / testing** (tutorials/scenarios.md, api-v1/post/agent-testing-scenarios.md,
agent-testing-batch-run.md, agent-testing-runs-id.md): `POST /v1/agent-testing/scenarios`
(`pathway_id`, `name`, `category`, `scenario_type`, `tester_persona_prompt`, `tester_persona_name`,
`max_turns` <=50, `assertions[] {type, name, config, is_required, weight, order}`; LLM_JUDGE config
shape `{prompt, output_type: "score", threshold}` from the example),
`POST /v1/agent-testing/batch-run` (`scenario_ids`) -> `batch_id`, `runs[] {run_id, scenario_id}`,
`GET /v1/agent-testing/runs/:id` -> `status` (PENDING, RUNNING, PASSED, FAILED, ERROR, CANCELLED),
`duration_ms`, `overall_score`, `error_message`, `chat_history`.

**Knowledge** (api-v1/post/knowledge-learn-text.md): `POST https://api.bland.ai/v1/knowledge/learn`
with `type: "text"`, `name`, `text` (<=1 MB). Not used by code; `knowledge_base.md` is pasted into
the Knowledge Base node's `kb` text field instead.

## Could not confirm from the docs
- Request URLs for Create/Update Pathway, Create Tool, Update Inbound Number, Create Batch, Get Call
  Recording (pages give fields but not URLs). Code that needs them prints steps instead
  (`sync_tools`, `sync_pathway`) or is opt-in (`BLAND_BATCH_URL`; without it batches go out as
  individual `/v1/calls`).
- Whether Bland sends `call_id` to a webhook tool unprompted. We map `{{call_id}}` into the body.
- Header or signature behavior on tool requests (none documented), so tools authenticate with a
  custom `X-Tool-Secret` header the tool config adds.
- Whether the post-call webhook signature covers the raw body or `JSON.stringify(body)`; both are
  accepted. Whether the post-call webhook can carry custom headers (not documented); the `token`
  query parameter is the shared-secret fallback.
- JSON field for a global node's "Enable Forwarding" toggle and for per-node tool tags.
- `transcripts[].created_at` is the only per-utterance timing; offsets are derived from it, with
  `end_ms` taken from the next utterance.
- Recording format (docs say WAV default / MP3 via content-type on the recording endpoint, which
  we do not use); capture saves whatever `recording_url` serves.
- LLM_JUDGE `boolean` config shape (only the `score` shape is shown).
