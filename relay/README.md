# niBuild hosted MCP relay

The relay connects a remote MCP client to a workspace in an open niBuild browser tab. The tab runs the authoring operations and owns the workflow state. The relay keeps pairing credentials and in-flight calls in memory. Tool arguments and results pass through the relay and the connected AI service. A BIDS inventory call can disclose study metadata to that service. Export returns a receipt for the browser-created archive. The ZIP stays in the browser’s download flow.

## Run locally

Use Node.js 22.18 or newer from the repository root. The relay uses Node built-ins and the shared niBuild tool descriptions. Start it with `node relay/server.mjs`, then start the GUI with `VITE_NIBUILD_RELAY_URL=http://127.0.0.1:7345 npm run dev`. A same-origin reverse proxy can serve the GUI and relay under the same origin. The development relay listens on `http://127.0.0.1:7345`. Use a loopback MCP client to exercise this setup. A cloud-hosted client needs a reachable HTTPS deployment.

## Deploy

Run one Node process from the project checkout behind a TLS reverse proxy. Point the GUI at the deployed relay origin. The service needs the `relay/` and `src/authoring/` files that define its entry point and tool descriptors. The static GUI can stay on a separate host.

| Setting | Purpose |
| --- | --- |
| `NIBUILD_PUBLIC_ORIGIN` | Exact external HTTPS origin, e.g. `https://relay.example.org`. Omit a trailing slash. All generated URLs and the OAuth resource audience derive from it. |
| `NIBUILD_GUI_ORIGINS` | Comma-separated exact origins of trusted niBuild GUIs. For GitHub Pages use the page's origin, without the repository path. Deploy the GUI on a dedicated origin when other parties can publish pages on the same origin. |
| `NIBUILD_RELAY_KEY` | Stable, randomly generated signing key of at least 32 characters, provisioned as a deployment secret. Generate one with `openssl rand -hex 32`. Rotating it invalidates registered OAuth clients. |
| `NIBUILD_REDIRECT_URIS` | Comma-separated exact OAuth callbacks permitted at registration. Defaults include the native Codex and Claude Code loopback callbacks and the hosted ChatGPT and Claude callbacks. A portless HTTP loopback entry permits ephemeral ports on the same host and path. The exact URI registered by each client remains fixed for its OAuth exchange. |
| `HOST`, `PORT` | Internal bind address and port. Defaults are `127.0.0.1` and `7345`. Set `HOST=0.0.0.0` when the platform's private reverse proxy must connect over a container network. |

Forward the external `Host` header and `Authorization` to the service. Configure a proxy request timeout above 90 seconds to permit the consent dialog and long polling. Disable caching, buffering of request bodies to persistent storage, and body or authorization-header logging. Apply per-address request limits at the public ingress, especially to `/bridge/pair` and OAuth endpoints. Use `GET /health` for a liveness probe with the configured Host. The service supports 512 concurrent paired tabs and 16 pending operations per tab. A restart clears pairings, pending requests, and access grants. Previously registered OAuth clients remain valid with the same signing key. Multiple replicas need a shared grant and request store before they can serve this protocol correctly.

## Connect an AI client

1. Open the target workspace in niBuild and start pairing. Keep the tab open. Copy its temporary code and the stable MCP endpoint ending in `/mcp`.
2. In Codex, add the URL as a Streamable HTTP MCP server. The CLI equivalent is `codex mcp add nibuild --url https://relay.example.org/mcp`. If the prompt does not open, use `codex mcp login nibuild`.
3. In Claude Code, use `claude mcp add --transport http nibuild https://relay.example.org/mcp`. Open `/mcp`, select niBuild and authenticate. Versions with `claude mcp login` also support authentication from the shell.
4. In the relay consent page, enter the pairing code. Return to niBuild, review the client and workspace, and approve. The OAuth redirect returns control to your client. Use its tool discovery to inspect niBuild operations. The client name shown beside the callback host is self-reported by the registered application. Disconnecting the tab immediately revokes access. [Codex MCP](https://developers.openai.com/codex/mcp) · [Claude Code MCP](https://code.claude.com/docs/en/mcp)

Codex and Claude Code use a loopback OAuth callback for the installed client. For a browser-hosted client, use OAuth with dynamic client registration and allowlist the callback shown in its settings. Common hosted callbacks are `https://chatgpt.com/connector_platform_oauth_redirect` and `https://claude.ai/api/mcp/auth_callback`. [OpenAI authentication](https://developers.openai.com/plugins/build/auth) · [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

## Protocol

`POST /mcp` implements Streamable HTTP with JSON responses. The relay publishes the shared tool list, handles discovery and ping, and forwards tool calls to the authorized browser. A modern client can call `server/discover` using MCP 2026-07-28. Clients using 2025-11-25, 2025-06-18 or 2025-03-26 use `initialize` and `notifications/initialized`. The relay keeps application state in the paired browser and uses an OAuth bearer token on every MCP request. [Modern HTTP transport](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) · [Initialization-based HTTP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

An unauthenticated request receives a 401 bearer challenge that points to `/.well-known/oauth-protected-resource/mcp`. Discover the authorization server at `/.well-known/oauth-authorization-server`. Register an exact allowlisted redirect URI, request the `nibuild.author` scope and resource `<relay-origin>/mcp`, and use authorization code with PKCE S256. The relay supports public and confidential dynamically registered clients. Codes are single use and expire in one minute. Access tokens last up to an hour, and refresh tokens rotate on use within the browser session. Both are bound to the client, relay and tab. The shared endpoint URL carries no credentials. [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)

The GUI sends its allowed Origin on every bridge request. Initial pairing returns a browser-only bearer and a one-time code valid for ten minutes. Long-poll `GET /bridge/poll` again after each event or empty result. Keep a poll outstanding while presenting consent or handling a call. A delivered event has a numeric `expiresAt` in Unix milliseconds. The tab must discard expired events before applying changes. An authorization event has a 90-second deadline. A tool event has a 45-second deadline. Missing polls and expired calls return `SERVICE_UNAVAILABLE`; a timed-out write may already have reached the browser, so read the revision or replay using its original request ID. The relay never stores a backlog for an offline tab. A clean disconnect revokes all credentials immediately. A closed tab loses access after 90 seconds of inactivity, and a session ends after eight hours at the latest. [HTTP contract](../docs/api-v1.openapi.yaml)

## Verify

Run `node --test relay/test.mjs` for HTTP pairing, OAuth, tool routing and isolation checks. Set `MCP_TEST_PYTHON` to a Python interpreter with the official MCP SDK and httpx to additionally run a real SDK session against the loopback service. Set `MCP_TEST_CLAUDE` to the Claude Code executable for an additional integration test. The installed CLI discovers a test tool, calls it against the relay, and consumes its result. The test isolates CLI configuration and uses a local Messages API fixture to select the tool without a paid model call.

Set `PLAYWRIGHT_MODULE` to the installed Playwright module and run `node --test relay/consent-browser.test.mjs` to exercise the actual Chromium consent form through approval and the OAuth callback. Set `CHROME_EXECUTABLE` when using an existing Chrome installation.

With the local GUI and relay running, run `NIBUILD_CLAUDE_CONSENT=1 node --test relay/claude-consent.test.mjs` to verify Claude Code’s own dynamic registration, PKCE login, browser confirmation, callback and tool discovery with no model call. Use `NIBUILD_URL` and `NIBUILD_TEST_RELAY` for nondefault loopback instances. The same Playwright and Chrome settings apply. This test uses a temporary Claude profile and an isolated Chromium context.
