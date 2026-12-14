# M-Automations Model Control

![Status](https://img.shields.io/badge/status-experimental-orange)
![Tests](https://img.shields.io/badge/tests-151%20passing-brightgreen)
![Node](https://img.shields.io/badge/node-tested%20on%2026.13.1-blue)
![Runtime](https://img.shields.io/badge/runtime-Ollama-lightgrey)
![License](https://img.shields.io/badge/license-All%20rights%20reserved-lightgrey)

A local-first control plane for managing and evaluating LLM runtime behaviour.

Model Control is an experimental application that sits between OpenAI-compatible clients and a local LLM runtime. It currently provides an OpenAI-compatible chat-completions proxy for Ollama, with a capability and configuration layer that distinguishes declared support from behaviour that has actually been verified.

> **Configuration is not proof of control.**
>
> A parameter being accepted by an API, forwarded to a runtime or included in a configuration does not necessarily mean it was applied as intended. Model Control is designed around making those distinctions explicit.

## Project status

**Experimental · Active development · Local-first**

The current implementation is a working Node.js proxy with health checks, model discovery, chat completions, runtime capability resolution and in-memory performance metrics. It is not yet a complete runtime-management platform.

| Area | Status |
|---|---|
| OpenAI-compatible proxy | Implemented |
| Ollama upstream connection | Verified on Ollama 0.40.22 |
| Non-streaming chat inference | Verified on Ollama 0.40.22 (single request, 12 Dec 2026) |
| Streaming chat inference | Implemented; covered by tests |
| Runtime capability profiles | Implemented for specific versions |
| Parameter-level behavioural evidence | Available for selected parameters and test conditions |
| Persistent evidence storage | Not implemented |
| Management API | Planned |
| Authentication and access control | Not implemented |
| Frontend | Planned |

Latest local test run (12 December 2026): **151 tests, 151 passed, 0 failed, 0 skipped.** Automated tests establish code-path behaviour under the test harness. They do not replace live runtime testing or behavioural verification.

## Runtime compatibility and evidence

Capability profiles are matched against the runtime name, exact runtime version and model name. A successful inference request alone does not establish that every parameter is supported.

| Runtime | Model | Capability status |
|---|---|---|
| Ollama 0.40.16 | `qwen3.5:9b` | Exact reference profile with parameter-specific verification |
| Ollama 0.40.19 | `qwen3.5:9b` | Compatibility profile; capabilities accepted but unverified |
| Ollama 0.40.22 | `qwen3.5:9b` | No exact profile; capabilities reported as unknown |

### Ollama 0.40.22 live check

The current local environment connected to Ollama 0.40.22 and completed a basic, non-streaming chat-completion request using `qwen3.5:9b`. Basic inference therefore works on this runtime version.

A separate request that explicitly set `max_tokens: 24` returned HTTP 400. Because 0.40.22 has no matching capability profile, explicit parameters may be rejected rather than assumed compatible. The exact rejection reason has not been investigated, so none is claimed here.

## Why this project exists

A runtime may expose configuration options without making it clear whether those options are recognised, forwarded, applied or reflected in model behaviour. Runtime upgrades can also change capabilities, defaults and compatibility. This creates a gap between what an application requests and what the runtime actually does.

### Design priorities

- **Visibility:** expose runtime state, configuration and performance information.
- **Control:** provide a consistent interface for managing model requests and runtime behaviour.
- **Evidence:** distinguish declared or accepted capabilities from behaviour demonstrated under known conditions.

## Architecture

The current application is a Node.js CommonJS service that acts as an OpenAI-compatible proxy in front of Ollama.

```mermaid
flowchart LR
    A[OpenAI-compatible client] --> B[Model Control proxy]
    B --> C[Request validation]
    C --> D[Capability provider]
    C --> E[Configuration resolver]
    E --> F[Ollama adapter]
    F --> G[Ollama runtime]
    G --> H[Local model]
    B --> I[Metrics collection]
```

Runtime-specific behaviour is kept in the adapter, so the client-facing interface and configuration policy do not depend on one runtime's conventions.

### Configuration resolution

For each request, the proxy:

1. Extracts registered generation parameters and aliases.
2. Validates explicit values.
3. Checks capabilities against the matched runtime and model profile.
4. Resolves accepted values to canonical parameter names and removes the original aliases.
5. Passes the prepared request to the Ollama adapter.

Explicit invalid or unsupported settings are rejected with HTTP 400 before any upstream request is made. Invalid or unsupported defaults are skipped with warnings. If several aliases for the same canonical parameter are supplied, the request is rejected rather than silently choosing one.

## Evidence model

Model Control distinguishes five stages in the lifecycle of a parameter:

| Stage | Meaning |
|---|---|
| Requested | The client included the parameter in its request. |
| Accepted | The application or runtime accepted the parameter. |
| Forwarded | The application passed the parameter to the upstream runtime. |
| Applied | There is evidence that the runtime applied the parameter. |
| Behaviourally verified | A controlled test demonstrated the expected effect on model behaviour. |

These stages are not interchangeable. A successful API response does not prove a parameter was applied, and seeing a parameter in an outgoing request does not prove the runtime honoured it.

### Capability statuses

| Status | Meaning |
|---|---|
| `supported` | Supported under the matched capability profile and its recorded evidence. |
| `accepted_unverified` | Accepted under the compatibility policy, but not verified against the target environment. |
| `unknown` | No matching evidence or profile establishes support. |
| `deprecated` | Should not be treated as a recommended setting. |

> **API visibility limitation:** The chat-completion response currently exposes runtime and timing metadata, but not a per-parameter evidence ledger covering all five stages. Capability evidence is maintained in the application's profile and verification logic.

### Example: `num_predict` verification

`num_predict` was tested through direct Ollama requests and through the Model Control proxy under this reference environment:

- Ollama 0.40.16
- Model: `qwen3.5:9b`
- Thinking disabled, temperature 0.2, seed 42
- Non-streaming requests

The proxy maps the OpenAI-compatible `max_tokens` parameter to Ollama's `options.num_predict`. The tests used controlled output limits and checked response token usage and finish reasons. This evidence applies to the tested conditions only.

Other parameters have different evidence levels. `think` has behavioural verification under the reference profile. The `low` and `high` thinking levels are accepted but behaviourally unverified. A reported runner context value is not treated as proof that a requested context setting was applied.

## Getting started

### Requirements

- Node.js. Developed and tested with Node.js 26.13.1; the minimum supported version has not been established.
- npm.
- Ollama installed and running.
- A model available in Ollama.
- Windows PowerShell, or a macOS/Linux terminal.

### 1. Start Ollama and pull a model

```bash
ollama pull qwen3.5:9b
```

### 2. Get the project

```bash
git clone https://github.com/Matilda92/m-automations-model-control.git
cd m-automations-model-control
```

### 3. Start Model Control

```bash
npm start
```

By default the proxy listens on `http://127.0.0.1:11435` and expects Ollama at `http://127.0.0.1:11434`.

### 4. Run the tests

```bash
npm test
```

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PROXY_HOST` | `127.0.0.1` | Proxy bind address |
| `PROXY_PORT` | `11435` | Proxy listening port |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Ollama upstream URL |
| `OLLAMA_THINKING` | `true` | Enables or disables the application's thinking default |

### PowerShell

```powershell
$env:PROXY_PORT = "11435"
$env:OLLAMA_URL = "http://127.0.0.1:11434"
$env:OLLAMA_THINKING = "false"
npm start
```

### macOS / Linux

```bash
PROXY_PORT=11435 OLLAMA_URL=http://127.0.0.1:11434 OLLAMA_THINKING=false npm start
```

The proxy binds to loopback by default. Do not expose it to an untrusted network without authentication, access controls and security review.

## API

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Proxy health and application information |
| GET | `/health/upstream` | Upstream Ollama connectivity and version |
| GET | `/v1/models` | OpenAI-compatible model listing |
| POST | `/v1/chat/completions` | OpenAI-compatible chat completions |

The `/v1` interface is the current client-facing inference API. A separate management API under `/api/v1` is planned but not implemented.

Request handling includes streaming and non-streaming completions, tool definitions and tool-call responses, JSON format handling, keep-alive configuration, and capability-aware parameter validation. The `max_tokens` and `max_completion_tokens` aliases resolve to `num_predict`.

### Example request

**curl:**

```bash
curl http://127.0.0.1:11435/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "qwen3.5:9b",
    "messages": [
      {
        "role": "user",
        "content": "Reply with exactly: Model Control inference test passed."
      }
    ],
    "stream": false
  }'
```

**PowerShell:**

```powershell
$body = @{
    model = "qwen3.5:9b"
    messages = @(
        @{
            role = "user"
            content = "Reply with exactly: Model Control inference test passed."
        }
    )
    stream = $false
} | ConvertTo-Json -Depth 10

Invoke-RestMethod `
    -Uri "http://127.0.0.1:11435/v1/chat/completions" `
    -Method Post `
    -ContentType "application/json" `
    -Body $body |
    ConvertTo-Json -Depth 10
```

### Observed response

Trimmed response captured from a successful local request on 12 December 2026 using Ollama 0.40.22 and `qwen3.5:9b`, with thinking enabled (the default). The `reasoning` field has been omitted.

```json
{
  "id": "chatcmpl-09795473e4dc4851ba55d876ab99b3ee",
  "object": "chat.completion",
  "created": 1797076609,
  "model": "qwen3.5:9b",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "Model Control inference test passed."
      },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 20,
    "completion_tokens": 240,
    "total_tokens": 260
  },
  "model_control": {
    "runtime": "ollama",
    "reasoning_available": true,
    "timings": {
      "total_duration_ns": 83087445400,
      "load_duration_ns": 15630908800,
      "prompt_eval_duration_ns": 1126587000,
      "eval_duration_ns": 66304043999
    }
  }
}
```

The 240 completion tokens include the model's reasoning, not only the five-word visible answer, so visible length and token usage should not be treated as interchangeable. This is one observed local request, not a benchmark. Timings depend on the machine, model, runtime and request conditions.

## Current limitations

| Limitation | Detail |
|---|---|
| Single runtime | Ollama is the only implemented upstream adapter. |
| Profile-specific evidence | Other runtime/model combinations resolve as `unknown` or `accepted_unverified`. |
| Tool choice | `tool_choice` supports `auto` only. |
| Thinking levels | `low` and `high` are accepted, but a behavioural difference is not established. |
| Context size | `num_ctx` acceptance and runner configuration were checked, but its behavioural effect is not established. |
| Evidence in responses | No per-parameter evidence ledger is returned yet. |
| Persistence | No SQLite-backed runtime, configuration or evidence records. |
| Management | No management API, authentication, role-based access control or web interface. |
| Operations | No backup, restore or retention workflows, and no public metrics endpoint. |

The architecture and specifications describe intended future capabilities. They should not be mistaken for delivered features.

## Roadmap

These are development objectives, not claims of current implementation.

- **Management API:** a versioned interface for runtime, model, profile and configuration management.
- **Persistent evidence:** SQLite-backed records for capability profiles, configuration snapshots, requests, verification runs and benchmark results.
- **Governance:** authentication, Viewer/Operator/Admin roles, auditability and controlled management operations.
- **Compatibility monitoring:** startup and periodic checks to detect runtime changes and profile mismatches.
- **Frontend:** a React and TypeScript interface for runtime visibility, configuration control and evidence inspection.
- **Operational readiness:** backup, restore, retention and deployment guidance.

## Security considerations

- Model Control is intended for local use. The default bind address is `127.0.0.1`.
- There is no completed authentication layer for management operations.
- Requests are subject to a 2 MB body-size limit.
- Do not expose the service publicly or to an untrusted network without additional security controls.
- Review logs, fixtures and configuration files for sensitive data before publishing or sharing the repository.
- Never commit API keys, passwords, tokens, private keys or local credential files.

## Development

```bash
npm test
npm start
```

The project uses Node.js and CommonJS modules. Package scripts are defined in `package.json`. When contributing:

- Keep runtime-specific behaviour inside the adapter.
- Preserve the distinction between accepted, applied and behaviourally verified settings.
- Add tests for parameter resolution and request translation.
- Record the runtime, version, model and test conditions behind any new capability claim.
- Do not describe planned functionality as implemented.

## Documentation

The following related design and implementation documents are referenced by the project:

- Architecture & Implementation Blueprint v1.2
- Technical Handover, 11 December 2026
- Deployment, Security & Operations SOP
- Management API v1 OpenAPI specification
- Frontend & UX Specification

These documents include proposed and approved design decisions as well as implementation plans. Use the project status above to tell planned architecture from delivered functionality.

## License

Copyright (c) 2026 Matilda Ivy Opondo. All rights reserved. No permission is granted to copy, modify, distribute or use this code without prior written permission from the copyright holder. Third-party dependencies remain subject to their own licences.

## About

M-Automations Model Control is an independent project exploring how local and open-source AI infrastructure can become more affordable, observable, adaptable and manageable. Making AI models available is not enough: people and organisations also need practical ways to understand, configure, evaluate and control the systems running them.

**Visibility. Control. Evidence.**
