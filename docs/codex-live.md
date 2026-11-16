# Codex Live

`Codex Live` is a local human-in-the-loop relay. It exposes an
OpenAI-compatible endpoint at `http://127.0.0.1:9803/v1` (the v4 default in `shared/local-runtime.json`), but it does not call
an external model API.

To register the relay, open **Models** and add an **API** model with display
name `Codex Live`, model ID `codex-live`, and base URL `http://127.0.0.1:9803/v1`.
Enter `local-human-relay` in **API key** as a local placeholder, save the model,
and select it in **ChairAI**.

When AutoPhysicist selects `Codex Live`, each request is written to:

```text
app-data/live-api/codex/inbox/req-NNNNNN.json
```

Codex reads that request and writes the raw assistant response to:

```text
app-data/live-api/codex/outbox/resp-NNNNNN.txt
```

The relay then returns that text as a normal non-streaming chat completion.
The response may be JSON or LaTeX, depending on the workflow prompt. Request
and response files are moved to `done/` after consumption.

The runtime directory is excluded from Git because `app-data/` is ignored and
requests can contain source papers, unpublished research context, and prompts.

## Important limitation

This is not an unattended cloud API. The current Codex task must remain active,
and Codex must be asked to monitor and answer pending relay requests. If no
operator writes the response file, AutoPhysicist waits until the relay timeout.

## Timeout policy

Codex Live reads the shared timeout policy from
`shared/workflow-timeouts.mjs`. The default workflow-stage budget is 30 minutes
and the default relay wait is 35 minutes. `AP_LIVE_RELAY_WAIT_MS` can change the
relay wait; `--wait-ms=<integer>` takes precedence for a one-off relay process.
Both forms use integer milliseconds.

The relay wait must be at least `AP_WORKFLOW_STEP_TIMEOUT_MS + 300000`, so the
relay cannot expire immediately before an otherwise valid workflow stage. The
configuration also reserves one additional minute for the Node HTTP socket
timer and rejects values above its supported timer range. Invalid timeout
configuration stops the relay at startup instead of silently changing the
requested duration.

## Optional archive retention

Completed request and response files remain in `done/` by default. Retention is
disabled unless at least one of these settings is explicitly supplied:

- `AP_LIVE_RELAY_RETENTION_TTL_MS` (minimum one hour)
- `AP_LIVE_RELAY_RETENTION_MAX_REQUESTS` (minimum one complete request group)

Equivalent one-off relay options are `--retention-ttl-ms=<integer>` and
`--retention-max-requests=<integer>`. Set
`AP_LIVE_RELAY_RETENTION_DRY_RUN=true` or
`--retention-dry-run=true` to report candidates without deleting them.

Cleanup runs at relay startup and then hourly only when enabled. It considers
only ordinary `req-*.json` and `resp-*.txt` files directly inside `done/`, keeps
request/response pairs together, does not follow symlinks, and never scans or
deletes `inbox/`, `outbox/`, subdirectories, or unrecognized files. The status
endpoint reports the active policy and the latest cleanup summary.

## Local endpoints

- Model catalog: `GET http://127.0.0.1:9803/v1/models`
- Relay status: `GET http://127.0.0.1:9803/__status`
- Chat completion: `POST http://127.0.0.1:9803/v1/chat/completions`
