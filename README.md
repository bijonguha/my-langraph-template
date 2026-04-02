# LangGraph Template

A production-ready LangGraph chatbot template with multi-provider LLM support, integrated tools, observability, and Docker deployment.

## Features

- **Multi-Provider LLMs** — OpenAI, Azure OpenAI, Grok, Gemini (swap via YAML config)
- **Conversation Memory** — LangGraph MemorySaver with persistent thread-based sessions
- **MCP Tool Integration** — Brave Search + extensible architecture for custom tools
- **Full Observability** — Phoenix/OpenInference tracing for all LangGraph nodes and LLM calls
- **Production Ready** — Docker Compose with Nginx auth, health checks, and proper isolation
- **No Vendor Lock** — Switch LLMs without code changes (config-driven)

## Quick Start

### Local Development
```bash
python -m pip install -r requirements.txt
uvicorn main:app --reload
```
Visit `http://localhost:8000/static/index.html`

### Docker
```bash
docker-compose up --build
```
- App: `http://localhost:8085`
- Phoenix: `http://localhost:6007` (credentials: `admin` / `changeme`)

## Configuration

All model parameters and provider selection live in **config files** — no code changes needed.

```yaml
# src/configs/app.dev.yaml
active_provider: "chatbot_openai"  # Switch LLMs here

providers:
  chatbot_openai:
    provider_type: openai
    constructor_params:
      model: gpt-4-turbo
      temperature: 0.7
```

## Project Structure

```
.
├── main.py                 # FastAPI + Phoenix instrumentation
├── requirements.txt        # Python 3.11 dependencies
├── .env                    # Credentials (git-tracked template)
├── Dockerfile              # App container
├── docker-compose.yml      # Full stack orchestration
├── mcp-server/             # MCP tools service (Node.js)
├── src/
│   ├── api/v1/routes.py   # REST endpoints
│   ├── configs/            # Provider + model configs
│   └── services/
│       ├── llm_ops.py      # Multi-provider LLM factory
│       └── chat_agent/     # LangGraph agent
└── static/index.html       # Chat UI
```

## API

### POST `/api/v1/chat`
```json
{
  "message": "Search for LangGraph tutorials",
  "thread_id": "optional-session-id"
}
```

### GET `/api/v1/health`
Health check for k8s or monitoring.

## Environment

Create a `.env` file with credentials:
```env
APP_ENV=LOCAL
OPENAI_API_KEY=sk-...
BRAVE_API_KEY=...
PHOENIX_AUTH_USER=admin
PHOENIX_AUTH_PASSWORD=changeme
```

See CLAUDE.md for complete configuration reference.

## Documentation

- **[CLAUDE.md](./CLAUDE.md)** — Detailed architecture, debugging, common tasks
- **[artifacts/](./artifacts/)** — Security, MCP integration, performance optimization

## Architecture Highlights

```
START → ChatBot Node ←→ Tools Node (Brave Search)
            ↓ (no tool calls)
          END
```

- **Stateless HTTP API** — scalable, containerized
- **Message State Management** — TypedDict with annotated reducer
- **Tool Binding** — LLM can invoke tools, ToolNode handles execution
- **Memory Checkpointer** — MemorySaver for per-thread conversation history

## Extending

### Add a Custom Tool
1. Edit `mcp-server/server.js` to spawn your MCP server
2. Tools are auto-discovered and loaded on app startup
3. No Python code changes needed

### Switch LLM Provider
```bash
# Edit src/configs/app.dev.yaml
active_provider: "chatbot_grok"
# Restart app
```

### Add to Your Project
```bash
git clone <this-repo> my-chatbot
cd my-chatbot
python -m pip install -r requirements.txt
# Edit .env with your API keys
uvicorn main:app --reload
```

---

**Built with [LangGraph](https://python.langchain.com/docs/langgraph/) • [Model Context Protocol](https://modelcontextprotocol.io/) • [FastAPI](https://fastapi.tiangolo.com/)**
