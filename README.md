# dsh-google-ai-ultra

A DeepSeek Harness (DSH) model provider plugin that serves Google AI Ultra models. It builds on `@earendil-works/pi-ai` for the provider protocol and `@deepseek-ai/dsh-llm-pi-ai` for message conversion and streaming.

## Overview

The plugin registers `google-ai-ultra` as a native DSH model provider without modifying DSH packages. DSH keeps its agent loop, tools, skills, context management, and model picker; `pi-ai` owns OAuth 2.0 PKCE, DPoP, token refresh, and the Gemini Interactions API request; `PiAiAdapter` owns the harness message and stream conversion.

| Concern | Owner |
| --- | --- |
| Model catalogue, context windows, reasoning levels | `pi-ai`'s installed Google AI Ultra catalogue |
| Sign-in, DPoP keys, token refresh | `pi-ai` |
| Credential storage | DSH `ctx.credentials` record `dsh-google-ai-ultra/google-ai-ultra` |
| Sign-in UI | DSH Plugins page account card, registered through `ctx.connectorAccounts` |
| Message conversion, streaming, tool calls | `@deepseek-ai/dsh-llm-pi-ai` |

## Prerequisites

- DeepSeek Harness `>= 0.2.3-alpha.4`
- A Google-approved Desktop OAuth client for the Google AI Ultra plan
- An eligible Google AI Ultra account

## Installation

```sh
pnpm install
pnpm run build
```

Install the directory as a local bundle in DSH (**Plugins** > **Add plugin**, or `dsh plugin add <path>`).

## Configuration and sign-in

1. Open **Plugins** > **Google AI Ultra** and open **Configure** on the `google-ai-ultra` row.
2. Set `clientId` and `clientSecret`. The host launch environment can supply them instead, as `DSH_GOOGLE_AI_ULTRA_CLIENT_ID` / `DSH_GOOGLE_AI_ULTRA_CLIENT_SECRET` or `GOOGLE_AI_ULTRA_CLIENT_ID` / `GOOGLE_AI_ULTRA_CLIENT_SECRET`; both names of a pair must be present.
3. Click **Connect** on the **Google AI Ultra account** card and approve the sign-in in the browser.
4. Pick a Google AI Ultra model in DSH's model picker.

The route appears only while an OAuth client is configured, and it serves no model until a grant exists.

### Browser on another machine

The sign-in callback listens on `127.0.0.1` on the machine running DSH. When the browser cannot reach it, paste the final `oauth2callback` URL from the browser's address bar into the **Callback URL** field and save; the waiting sign-in finishes with that URL. Authorization codes are single-use and short-lived, so a failed attempt needs a new **Connect**.

## Development

```sh
pnpm run typecheck
pnpm run build
pnpm test
```

## Limitations

- Live subscription inference requires a Google-approved application OAuth client and an eligible account. Google lists the pilot applications it has approved, and DSH is not among them, so Google's terms govern whether this integration may use the subscription.
- The plugin ships no OAuth client of its own; a client belonging to another application is that application's identity.
- The model list and its capabilities come from the installed `pi-ai` release. Upgrading `pi-ai` is what adds or retires models.
- Tests exercise OAuth/DPoP, refresh, streaming, tool calls, and reasoning effort offline against mocked Google endpoints; a live run needs real credentials.
