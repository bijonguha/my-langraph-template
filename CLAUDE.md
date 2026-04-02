# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**📚 Comprehensive documentation is in the `artifacts/` folder:**
- **[artifacts/README.md](./artifacts/README.md)** - Navigation hub for all docs
- **[artifacts/INTELLIGENT_SEARCH.md](./artifacts/INTELLIGENT_SEARCH.md)** - 80-90% token reduction search
- **[artifacts/MCP_ARCHITECTURE.md](./artifacts/MCP_ARCHITECTURE.md)** - Tool system deep dive
- **[artifacts/SECURITY.md](./artifacts/SECURITY.md)** - SSRF prevention, security hardening
- **[artifacts/PHOENIX_AUTH.md](./artifacts/PHOENIX_AUTH.md)** - Nginx auth for observability
- **[artifacts/TOOL_INTEGRATION.md](./artifacts/TOOL_INTEGRATION.md)** - Adding new tools

## Project Overview

`hook-gen` is a LangGraph-based chatbot with:
- **Multi-provider LLM support**: OpenAI, Azure OpenAI, Grok, and Gemini
- **Conversation memory**: LangGraph MemorySaver (per thread_id)
- **MCP tool integration**: Brave Search via `@modelcontextprotocol/server-brave-search`
- **Observability**: Phoenix/OpenInference tracing (dev only)
- **Docker deployment**: App + Phoenix + Nginx (with basic auth for Phoenix)

## Project Structure

```
hook-gen/
├── main.py                     # FastAPI app + Phoenix instrumentation
├── requirements.txt            # Python dependencies (Python 3.11)
├── .env                        # Credentials only (no model params)
├── Dockerfile                  # App container image (Python 3.11-slim)
├── docker-compose.yml          # Multi-container: app, mcp-server, phoenix, nginx-proxy
├── docker-entrypoint.sh        # Nginx entrypoint (generates .htpasswd)
├── nginx.conf                  # Nginx reverse proxy config
├── mcp-server/                 # Separate MCP server service
│   ├── server.js               # Express HTTP wrapper for Brave Search MCP
│   ├── package.json            # Node.js dependencies
│   └── Dockerfile              # MCP server container (Node 20-alpine)
├── src/
│   ├── constants.py            # Environment-aware constants (ConstantsDev/ConstantsProd)
│   ├── api/v1/routes.py        # REST API: POST /api/v1/chat, GET /api/v1/health
│   ├── configs/
│   │   ├── app.dev.yaml        # LLM providers, model params, active_provider
│   │   └── app.prod.yaml       # Production LLM config (minimal)
│   └── services/
│       ├── llm_ops.py          # Multi-provider LLM factory (OpenAI, Azure, Grok, Gemini)
│       └── chat_agent/
│           ├── agent.py        # LangGraph graph definition
│           ├── state.py        # MessagesState (TypedDict)
│           └── tools/
│               └── __init__.py # Tools registry and lifecycle management
└── static/
    └── index.html              # Single-page chat UI (no framework)
```

## Key Architecture Patterns

### LLM Provider Selection
- **Config**: `src/configs/app.{dev,prod}.yaml` defines named providers + `active_provider`
- **Credentials**: `.env` stores only API keys (env var names referenced in YAML)
- **Factory**: `src/services/llm_ops.py` — `LLMClientOps(provider_name)` loads YAML, resolves env vars, instantiates LLM
  - Dispatch by `provider_type`: `"openai"`, `"azure_openai"`, `"grok"`, `"gemini"`
  - Model + temperature in YAML `constructor_params` → no code changes to swap LLMs
- **Usage**: Call `get_active_llm()` to get the active provider from YAML

### LangGraph Agent
- **State**: `MessagesState` (TypedDict with annotated message list + `add_messages` reducer)
- **Graph**:
  ```
  START → chatbot_node ←→ tools_node (Brave Search MCP)
              ↓ (no tool calls)
           END
  ```
- **Memory**: `MemorySaver` checkpointer per `thread_id` — conversation history persists across requests
- **MCP Tools**: Tools are initialized at startup via `src/services/chat_agent/tools/` module
- **Binding**: `llm.bind_tools(available_tools)` → LLM can call tools, `ToolNode` executes
- **Entry**: `run_chat_agent(message, thread_id)` → async invocation with config-based threading

### Tool System (MCP)

The system uses **Model Context Protocol (MCP)** to provide tools to the LLM.

**Current setup:** Brave Search tool for web search via Docker service

**Key concepts:**
- `src/services/chat_agent/tools/__init__.py` — Tools registry
- `mcp-server/` — Separate Docker service exposing tools via HTTP
- `initialize_tools()` — Load tools at startup
- `get_tools()` — Get available tools for LLM binding

**For detailed architecture, see:** [artifacts/MCP_ARCHITECTURE.md](./artifacts/MCP_ARCHITECTURE.md)

### API Design
- `POST /api/v1/chat` — body: `{message, thread_id?}` → response: `{reply, thread_id}`
- Thread ID: auto-generated if not provided, returned to caller for session continuity
- `GET /api/v1/health` — simple health check

### Phoenix Observability
- **Setup**: `main.py` lifespan calls `phoenix.otel.register()` + `LangChainInstrumentor().instrument()`
- **Endpoint**: `PHOENIX_COLLECTOR_ENDPOINT` env var (dev: `http://localhost:6015`, docker: `http://phoenix:6015`)
- **Condition**: Only enabled if `APP_ENV != "PROD"`
- **Tracing**: All LangChain/LangGraph calls automatically traced (message flow, tool execution, LLM calls)

### Docker Deployment
- **App** (Python, port 8085): `docker-compose up --build`, env_file loads `.env`
  - Connects to MCP server via `MCP_SERVER_URL` env var
  - Waits for MCP server health before starting
- **MCP Server** (Node.js, port 3000): Exposes Brave Search tools via HTTP
  - Runs `@modelcontextprotocol/server-brave-search` subprocess internally
  - HTTP endpoints: `GET /health`, `GET /tools`, `POST /call`
  - Independent lifecycle — can be restarted without affecting app
  - Health check enabled: `docker-compose` waits for MCP before starting app
- **Phoenix** (port 6015): `arizephoenix/phoenix:latest` on internal port, data persisted to volume
- **Nginx proxy** (port 6007): Sits in front of Phoenix, enforces basic auth
  - Username/password from `PHOENIX_AUTH_USER` / `PHOENIX_AUTH_PASSWORD` env vars
  - Entrypoint script generates `.htpasswd` at container start (openssl apr1 hashing)
  - WebSocket support for real-time Phoenix UI

## Common Development Tasks

### Run locally (no Docker)
```bash
python -m pip install -r requirements.txt
uvicorn main:app --reload
# Visit http://localhost:8000/static/index.html
```

### Change the active LLM
Edit `src/configs/app.dev.yaml`: update `active_provider` field. No code changes needed.

### Test with different provider (e.g., Grok)
```yaml
# in app.dev.yaml
active_provider: "chatbot_grok"
```
Make sure `GROK_API_KEY` is set in `.env`.

### Run with Docker Compose
```bash
docker-compose up --build

# Services:
# - App: http://localhost:8085
# - MCP Server: http://localhost:3000 (internal, provides tools)
# - Phoenix: http://localhost:6015 (internal)
# - Phoenix (auth proxy): http://localhost:6007 (username: admin, password: changeme)
```

Check MCP server health:
```bash
curl http://localhost:3000/health
curl http://localhost:3000/tools
```

### Update Phoenix credentials for Docker
Edit `.env`:
```
PHOENIX_AUTH_USER=your_username
PHOENIX_AUTH_PASSWORD=your_password
```
Restart Docker: `docker-compose down && docker-compose up`

### View LangGraph graph structure
Access `GET /api/v1/tree` to see Mermaid diagram of the graph (if exposed).

### Intelligent Web Search

**Optimizes search with 80-90% token reduction** through intent detection, content extraction, and result structuring.

**Key feature:** `/search/intelligent` endpoint at `http://localhost:3000`
- Detects query intent (review, news, tutorial, code, etc.)
- Fetches and extracts content
- Generates structured results + markdown context
- Shows token savings

**For complete guide:** [artifacts/INTELLIGENT_SEARCH.md](./artifacts/INTELLIGENT_SEARCH.md)
- How it works vs dumb search
- API endpoints
- Customizing for your domain
- Token usage examples

### Add a new MCP tool

**Current Setup (Brave Search only):**
- `mcp-server/server.js` wraps Brave Search MCP and exposes via HTTP
- To add more tools to the same server:

1. **Edit `mcp-server/server.js`** to include additional MCP servers
   ```javascript
   // Example: Add Weather MCP alongside Brave
   const mcpProcess2 = spawn('npx', ['-y', '@modelcontextprotocol/server-weather']);
   ```

2. **Tools are auto-discovered** via `/tools` HTTP endpoint
3. **Restart the service**: `docker-compose up --build mcp-server`
4. **Python app automatically loads new tools** on next startup

**For detailed tool integration guide:** [artifacts/TOOL_INTEGRATION.md](./artifacts/TOOL_INTEGRATION.md)
- Single tool integration
- Custom MCP meta-server (recommended)
- Testing and debugging
- Security considerations

## Environment Variables

### `.env` (credentials only)
- `APP_ENV` — `LOCAL` (default), `DEV`, or `PROD`
- `LOG_LEVEL` — logging level (default: `INFO`)
- `PHOENIX_COLLECTOR_ENDPOINT` — Phoenix server URL
- `MCP_SERVER_URL` — MCP server URL (default: `http://localhost:3000`)
- `OPENAI_API_KEY` — OpenAI API key
- `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_ENDPOINT`, `AZURE_API_VERSION` — Azure OpenAI config
- `GROK_API_KEY` — Grok API key
- `GEMINI_API_KEY` — Google Gemini API key
- `BRAVE_API_KEY` — Brave Search API key
- `PHOENIX_AUTH_USER`, `PHOENIX_AUTH_PASSWORD` — Nginx basic auth for Phoenix proxy

### Config files
- `src/configs/app.dev.yaml` — all 4 providers + dev model settings + `active_provider`
- `src/configs/app.prod.yaml` — production providers + prod model settings

## Model Parameters

Model parameters (e.g., temperature, model name) are controlled by YAML `constructor_params`, not env vars. To change:
1. Edit `src/configs/app.{dev,prod}.yaml`
2. Update `constructor_params` for the desired provider
3. Restart the app (no code changes)

## Thread ID Persistence

- Each request without a `thread_id` gets a new `uuid4`
- The UI stores the last `thread_id` in `localStorage` → automatic session continuity
- "New Chat" button clears the stored `thread_id` (new conversation)
- Server-side: `MemorySaver` retains all messages per thread (in-memory, not persistent)
- For cross-session persistence, replace `MemorySaver` with a database checkpointer (e.g., SQLite, Postgres)

## Testing the Agent

1. **Health check**: `curl http://localhost:8085/api/v1/health`
2. **Chat**:
   ```bash
   curl -X POST http://localhost:8085/api/v1/chat \
     -H "Content-Type: application/json" \
     -d '{"message": "Search for Python langraph", "thread_id": "test-thread"}'
   ```
3. **MCP Server health**: `curl http://localhost:3000/health`
4. **Observe traces**: Open Phoenix at `http://localhost:6015` (dev) or `http://localhost:6007` (docker, with auth)

## Security & Authentication

**Web Fetching Security:** [artifacts/SECURITY.md](./artifacts/SECURITY.md)
- SSRF prevention (URL validation, blocked IPs)
- HTTPS/TLS hardening
- Rate limiting examples
- Compliance considerations

**Phoenix Access Control:** [artifacts/PHOENIX_AUTH.md](./artifacts/PHOENIX_AUTH.md)
- Nginx basic authentication
- Changing credentials
- WebSocket support
- Troubleshooting auth issues

Key highlights:
- ✅ All URLs validated before fetching (blocks internal IPs)
- ✅ HTTPS certificate verification enabled
- ✅ Max 5 redirects, 5s timeout per request
- ✅ API keys stored in environment, not code
- ✅ Safe error handling (no sensitive leaks)
- ✅ Phoenix protected behind Nginx auth

## Debugging

- **Phoenix traces**: If tracing doesn't appear, check that `PHOENIX_COLLECTOR_ENDPOINT` points to a running Phoenix server
- **LLM errors**: Check `LOG_LEVEL=DEBUG` in `.env` and review stdout logs
- **MCP server fails to start**: 
  - Check MCP container logs: `docker logs hook-gen-mcp-server`
  - Verify health: `curl http://localhost:3000/health`
  - Check available tools: `curl http://localhost:3000/tools`
  - Ensure Node.js and npm are available in container
- **Python app can't connect to MCP**: 
  - Check `MCP_SERVER_URL` env var is set correctly
  - From Python container: `curl http://mcp-server:3000/health`
  - Check app logs for "Connected to MCP server" message
  - Verify `docker-compose up` includes mcp-server in `depends_on`
- **Tools not available in agent**: 
  - Check `LOG_LEVEL=DEBUG` to see tool loading
  - Verify `BRAVE_API_KEY` is set in `.env` (passed to mcp-server)
  - Restart MCP server: `docker-compose restart mcp-server`
- **Docker fails to start**: 
  - Check all required ports available: 8085, 3000, 6015, 6007
  - View all logs: `docker-compose logs`
  - Rebuild services: `docker-compose up --build`
