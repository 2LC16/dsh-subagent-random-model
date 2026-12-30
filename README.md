# subagent-random-model

A small DeepSeek Harness (DSH) plugin: when the main agent delegates to a subagent without naming a provider/model, pick a random usable model from the host's authorized subagent model allowlist.

## What it does

DSH's built-in subagent model selection only supports a fixed default model or inheriting the parent's model. This plugin adds a third behavior:

- Hooks the `tools/execute` event for the `subagent` tool.
- When the main agent calls `subagent` without `provider`/`model`, reads the host's `subagentModelSelection.allowedRoutes()` (the same allowlist configured in Settings → Subagent).
- Shuffles the allowlist, probes up to `maxAttempts` candidates with a tiny ping via `ctx.llm.stream`, and injects the first one that responds successfully.
- If all candidates fail, falls back to the default model so delegation still works.
- If the main agent explicitly passes a model (and `respectExplicit` is true), the plugin leaves it alone.

## Install

1. Copy `subagent-random-model.mjs` into your DSH profile directory, e.g. `<DSH_HOME>/profiles/<profile>/subagent-random-model.mjs`.
2. Add an insert entry to the profile's `cordis.patch.yml` (see `cordis.patch.example.yml`).
3. The host hot-loads the plugin; no restart required.

## Configuration

All fields are optional:

| Field | Default | Meaning |
|---|---|---|
| `probeTimeoutMs` | `10000` | Per-candidate probe timeout in ms |
| `maxAttempts` | `5` | Max candidates probed per delegation |
| `respectExplicit` | `true` | Keep an explicitly chosen model instead of overriding |
| `toolNames` | `["subagent"]` | Tool names to intercept |

Example:

```yaml
- insert:
    - id: subagent-random-model
      name: '<absolute path to subagent-random-model.mjs>'
      config:
        maxAttempts: 5
        probeTimeoutMs: 10000
```

## Known limitations

- Each delegation may add up to 5 tiny ping calls (latency and tokens), each with a 10s timeout.
- Only acts when the main agent does not specify a model; `subagent_fork` is not intercepted.
- Depends on DSH internal host APIs and may break across DSH upgrades.
- Random selection is stateless; different delegations may pick different models.

## License

Licensed under the **MIT + NO CLAUDE License (MITNC-1.0)** — an MIT-style license with an exclusion for Anthropic, PBC and its affiliates.
See `LICENSE` for the full text. Upstream license project: https://github.com/the-shop/mitnc (MITNC-1.0 frozen; newer MITNC-1.1 is the No Capture variant).
Note: this is a source-available license, not OSI-approved open source.
