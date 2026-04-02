# MCP (Model Context Protocol) Architecture

## What is MCP?

**Model Context Protocol (MCP)** is a standardized way to connect LLMs with external tools and services. It acts as a bridge between your agent and external APIs, allowing the LLM to:

- Discover available tools
- Call tools with arguments
- Receive results back
- Use results for decision-making

Think of it as a **standard interface for tools**.

## Why MCP?

### Benefits

✅ **Decoupled** - Tools are separate from LLM logic  
✅ **Discoverable** - LLM automatically sees available tools  
✅ **Portable** - Same tool works with any LLM via MCP  
✅ **Composable** - Easily add/remove tools without code changes  
✅ **Standardized** - Industry standard (Microsoft, Claude ecosystem)

### Our Implementation

We use MCP via `@modelcontextprotocol/server-brave-search`:
- Exposes Brave Search as a tool
- LLM can call `brave_search(query, count)` when needed
- Results are automatically processed and returned

---

## Current Architecture

### Layer Diagram

```
┌─────────────────────────────────────────────┐
│  Python Agent (FastAPI + LangGraph)         │  Port 8085
│  - Processes user messages                  │
│  - Decides when to use tools                │
└────────────┬────────────────────────────────┘
             │ HTTP
             ▼
┌─────────────────────────────────────────────┐
│  MCP Server (Node.js + Express)             │  Port 3000 (Docker)
│  - Exposes tools via HTTP API               │
│  - /tools, /call, /search/intelligent       │
└────────────┬────────────────────────────────┘
             │ subprocess (stdio)
             ▼
┌─────────────────────────────────────────────┐
│  @modelcontextprotocol/server-brave-search  │
│  - Brave Search MCP server                  │
│  - Runs as subprocess in Node.js            │
└────────────┬────────────────────────────────┘
             │ HTTPS
             ▼
┌─────────────────────────────────────────────┐
│  Brave Search API                           │  Internet
│  - Returns raw search results               │
└─────────────────────────────────────────────┘
```

### Local vs Web

**LOCAL (within your infrastructure):**
```
Python App (8085) → MCP Server (3000) → subprocess
```
- Subprocess spawned inside Node.js container
- Uses stdio for communication (very fast, ~0ms)
- No network overhead between layers
- All internal to your Docker setup

**WEB (external internet):**
```
MCP subprocess → Brave Search API
```
- Makes HTTPS request to Brave's servers
- Uses your BRAVE_API_KEY
- Returns search results
- ~100-500ms latency (network)

---

## Tool Lifecycle

### 1. Startup (App Boot)

```python
# main.py - lifespan hook

app starts
  ↓
connect to MCP server (http://mcp-server:3000)
  ↓
GET /tools
  ↓
MCP returns: [
  {
    name: "brave_search",
    description: "Search the web...",
    inputSchema: {...}
  }
]
  ↓
initialize_tools(tools)  # Store in memory
  ↓
build_agent_graph()      # LLM binds tools
  ↓
agent ready ✓
```

### 2. Runtime (User Query)

```
User: "Search for Python frameworks"
  ↓
LLM sees user message
  ↓
LLM decides: "I should search"
  ↓
LLM calls: brave_search(query="Python frameworks", count=3)
  ↓
Agent intercepts tool call
  ↓
POST /call to MCP server
{
  "name": "brave_search",
  "arguments": {"query": "...", "count": 3}
}
  ↓
MCP server calls subprocess
  ↓
subprocess calls Brave API
  ↓
Results returned through layers
  ↓
LLM gets results
  ↓
LLM generates response
  ↓
Return to user ✓
```

### 3. Shutdown (App Stops)

```
docker-compose down
  ↓
Python app shuts down
  ↓
MCP server container stops
  ↓
subprocess (Brave MCP) exits gracefully
  ↓
All cleaned up ✓
```

---

## Tool Binding

### How LLM Knows About Tools

```python
# In agent.py

available_tools = tools_module.get_tools()  # [brave_search]

llm_with_tools = llm.bind_tools(available_tools)
# Now LLM knows it CAN call brave_search

response = llm_with_tools.invoke(messages)
# If LLM decides to search:
#   response.tool_calls = [{name: "brave_search", args: {...}}]
```

### Tool Node Execution

```python
# In agent.py

if state["messages"][-1].tool_calls:
    # LLM wants to use a tool
    tool_node.invoke(state)  # Execute tool calls
```

---

## Adding New Tools

### Simple: Add to Existing MCP Server

If you want to add a new MCP tool (e.g., weather):

**Option 1: Add as separate MCP server subprocess**

```javascript
// mcp-server/server.js

// Spawn multiple MCP servers
const braveMCP = spawn('npx', [...brave-search...]);
const weatherMCP = spawn('npx', [...weather-server...]);

// Call whichever tool is needed
app.post('/call', async (req, res) => {
  if (req.body.name === 'brave_search') {
    // Route to braveMCP
  } else if (req.body.name === 'weather') {
    // Route to weatherMCP
  }
});
```

**Option 2: Create custom implementation**

```javascript
// mcp-server/tools/weather.js

export const weatherTool = {
  name: "get_weather",
  description: "Get weather for a location",
  inputSchema: {...},
  async execute(args) {
    // Custom weather API call
  }
};

// mcp-server/tools/index.js
export const TOOLS = [braveTool, weatherTool];
```

### Complex: Custom MCP Meta-Server

For 2+ tools, create a custom MCP server:

```
mcp-server/
├── server.js              # Express HTTP wrapper
├── tools/
│   ├── index.js           # Export all tools
│   ├── brave-search.js    # Tool 1
│   ├── weather.js         # Tool 2
│   ├── github.js          # Tool 3
│   └── slack.js           # Tool 4
```

Benefits:
- Single connection from Python to MCP
- Easy to add new tools (just new .js file)
- Clean separation of concerns
- Production-ready architecture

---

## Deployment Approaches

### Dev Setup (Subprocess)

```python
# Run Brave Search as subprocess of Python
mcpProcess = spawn('npx', [...])
```

**Pros:**
- Simple, single container
- No network overhead

**Cons:**
- Coupled lifecycle (subprocess dies with Python)
- Hard to restart independently
- Resource contention

### Production Setup (Docker Service)

```yaml
mcp-server:
  build: ./mcp-server
  ports: [3000]

app:
  environment:
    MCP_SERVER_URL: http://mcp-server:3000
  depends_on: [mcp-server]
```

**Pros:**
- ✅ Decoupled services
- ✅ Independent restart/monitoring
- ✅ Better resource isolation
- ✅ Scales independently

**Cons:**
- Slight network overhead (~1-2ms)
- More Docker containers

---

## Tool Discovery Process

### What Happens Behind the Scenes

```
1. App starts
   └─ MCP server also starts (depends_on)

2. Python app connects to MCP (http://localhost:3000)
   └─ Health check: GET /health → {"status": "ok"}

3. Fetch tool definitions
   └─ GET /tools → [
        {
          name: "brave_search",
          description: "...",
          inputSchema: {...}
        }
      ]

4. Convert to LangChain Tool objects
   └─ LLM sees tools as available

5. Build agent graph
   └─ ToolNode knows how to execute these tools

6. Ready to receive queries ✓
```

### Health Checks

MCP server includes built-in health checks:

```bash
# In docker-compose.yml
healthcheck:
  test: ["CMD", "wget", "--quiet", "--spider", "http://localhost:3000/health"]
  interval: 10s
  timeout: 5s
  retries: 5
```

Docker waits for health check to pass before starting Python app.

---

## Debugging Tools

### 1. Check MCP Health

```bash
curl http://localhost:3000/health
# Response: {"status": "ok", "tools": 1}
```

### 2. List Available Tools

```bash
curl http://localhost:3000/tools
# Response: [{name: "brave_search", description: "...", ...}]
```

### 3. Call a Tool Directly

```bash
curl -X POST http://localhost:3000/call \
  -H "Content-Type: application/json" \
  -d '{
    "name": "brave_search",
    "arguments": {"query": "Python", "count": 3}
  }'
```

### 4. View Logs

```bash
# MCP server logs
docker logs hook-gen-mcp-server

# Python app logs
docker logs hook-gen-app

# Real-time
docker-compose logs -f mcp-server
```

### 5. Test Intelligent Search

```bash
curl -X POST http://localhost:3000/search/intelligent \
  -H "Content-Type: application/json" \
  -d '{"query": "best Python frameworks"}'
```

---

## Tool Invocation Flow (Detailed)

```
User sends message
    ↓
┌─ Python App (main.py) ────────────────────────┐
│ input_state = {                                │
│   "messages": [HumanMessage("Search Python")]  │
│ }                                              │
│    ↓                                           │
│ graph.ainvoke(input_state)                     │
└────┬──────────────────────────────────────────┘
     ↓
┌─ LangGraph Agent ────────────────────────────┐
│ _chatbot_node(state)                         │
│   available_tools = get_tools()              │
│   llm_with_tools = llm.bind_tools(tools)     │
│   response = llm_with_tools.invoke(state)    │
│                                              │
│ LLM output: {                                │
│   "content": "...",                          │
│   "tool_calls": [                            │
│     {                                         │
│       "name": "brave_search",                │
│       "arguments": {                          │
│         "query": "Python",                   │
│         "count": 3                           │
│       }                                       │
│     }                                         │
│   ]                                          │
│ }                                            │
└────┬──────────────────────────────────────────┘
     │ Tool calls detected
     ↓
┌─ ToolNode ───────────────────────────────────┐
│ for each tool_call:                          │
│   tool = find_tool(tool_call.name)           │
│   result = await tool.invoke(arguments)      │
└────┬──────────────────────────────────────────┘
     │
     ├─→ Route to MCP Server (HTTP)
     │   POST /call
     │   {
     │     "name": "brave_search",
     │     "arguments": {...}
     │   }
     │
     └─→ MCP Server (localhost:3000)
         ├─→ subprocess (stdio)
         │   └─→ Brave Search MCP
         │       └─→ Brave API (HTTPS)
         │
         ↓
         Response: {
           "result": {
             "web": [
               {title: "...", url: "..."},
               {title: "...", url: "..."}
             ]
           }
         }

     ↓ Result back to ToolNode
┌─ Add Tool Result to Messages ────────────────┐
│ messages.append(ToolMessage(result))         │
└────┬──────────────────────────────────────────┘
     │
     ↓ Route to chatbot again (if more thinking needed)
     
     ↓ Or exit to user

    Return final response
```

---

## Common Issues

### MCP Server Won't Start

```bash
# Check logs
docker logs hook-gen-mcp-server

# Typical causes:
# - Port 3000 already in use
# - Node.js/npm not installed in container
# - BRAVE_API_KEY not set

# Fix:
docker-compose restart mcp-server
```

### Tools Not Available

```bash
# Check if tools are loaded
curl http://localhost:3000/tools

# If empty, check:
# - Is MCP subprocess running?
# - docker logs hook-gen-mcp-server
# - npm packages installed?

# Fix:
docker-compose up --build mcp-server
```

### LLM Not Calling Tools

```bash
# Check if LLM knows about tools:
# Set LOG_LEVEL=DEBUG in .env

# Check agent logs:
docker logs hook-gen-app | grep -i "tool"

# If no tool calls appear:
# - Check if prompt asks for tool use
# - Check if model supports tool binding
```

### Connection Timeout

```
Error: Cannot reach MCP server at http://mcp-server:3000

Fix:
# 1. Check MCP is running
docker ps | grep mcp-server

# 2. Check health
docker exec hook-gen-mcp-server wget -O- http://localhost:3000/health

# 3. Check network
docker network ls
docker network inspect hook-gen_default

# 4. Restart
docker-compose down && docker-compose up
```

---

## Future Evolution

### Phase 1 (Current)
- Single Brave Search tool
- Docker service deployment
- HTTP API layer

### Phase 2 (Planned)
- Multiple tools (Weather, GitHub, Slack)
- Custom tool implementations
- Smart result filtering per intent

### Phase 3 (Future)
- Tool composition (chain multiple tools)
- Caching of results
- Custom extractors per domain
- Rate limiting per tool

---

## Performance Tips

1. **Keep MCP Server Running**
   - Cold start: ~2-3 seconds
   - Warm start: ~200ms
   - Use `restart: unless-stopped` in compose

2. **Parallel Tool Execution**
   - Multiple tools can run in parallel
   - LLM waits for all results
   - Optimize slowest tool first

3. **Result Caching** (Future)
   - Cache fetched pages
   - Avoid re-downloading
   - ~100x speedup for repeat queries

---

## References

- **Code:** `mcp-server/server.js`, `src/services/chat_agent/agent.py`
- **MCP Standard:** https://modelcontextprotocol.io/
- **Our Tools:** `mcp-server/tools/`
- **API:** `POST /call`, `GET /tools`, `GET /health`
