# Tool Integration Guide

## Overview

This guide explains how to add new tools to the hook-gen system. Tools extend the agent's capabilities by connecting to external services (APIs, databases, etc.).

## Current Setup

**Current tool:** Brave Search (web search)

```
Agent → MCP Server (localhost:3000) → Brave Search subprocess → Brave API
```

---

## Adding a Single New Tool

### Scenario: Add Weather Tool

**Goal:** Allow LLM to get current weather

### Step 1: Understand the Tool Interface

Every tool needs:

```javascript
{
  name: "tool_name",
  description: "What this tool does",
  inputSchema: {
    type: "object",
    properties: {
      param1: { type: "string", description: "..." },
      param2: { type: "number", description: "..." }
    },
    required: ["param1"]
  }
}
```

**Example for weather:**

```javascript
{
  name: "get_weather",
  description: "Get current weather for a location",
  inputSchema: {
    type: "object",
    properties: {
      location: { 
        type: "string", 
        description: "City name (e.g., 'London', 'New York')" 
      },
      units: { 
        type: "string", 
        description: "Temperature units: celsius or fahrenheit",
        enum: ["celsius", "fahrenheit"]
      }
    },
    required: ["location"]
  }
}
```

### Step 2: Check if MCP Package Exists

```bash
# Check if there's a MCP server for this tool
npm search @modelcontextprotocol/server-weather

# If yes:
npm install @modelcontextprotocol/server-weather

# If no:
# → You'll need to create a custom implementation (see Custom Tools)
```

### Step 3: Add to MCP Server

If MCP package exists, add it to `mcp-server/server.js`:

```javascript
// Start multiple MCP servers
const braveMCP = spawn('npx', ['-y', '@modelcontextprotocol/server-brave-search']);
const weatherMCP = spawn('npx', ['-y', '@modelcontextprotocol/server-weather']);

// In /tools endpoint, merge both tool lists
app.get('/tools', (req, res) => {
  const allTools = [
    ...getBraveSearchTools(),
    ...getWeatherTools()
  ];
  res.json(allTools);
});

// In /call endpoint, route to correct subprocess
app.post('/call', (req, res) => {
  const { name, arguments: args } = req.body;
  
  if (name.startsWith('brave_')) {
    // Route to Brave Search
    callBraveSearch(name, args, res);
  } else if (name.startsWith('weather_')) {
    // Route to Weather
    callWeatherTool(name, args, res);
  }
});
```

### Step 4: Test the Tool

```bash
# Restart MCP server
docker-compose up --build mcp-server

# Check tools are loaded
curl http://localhost:3000/tools

# Should see both brave_search and get_weather

# Test weather tool
curl -X POST http://localhost:3000/call \
  -H "Content-Type: application/json" \
  -d '{
    "name": "get_weather",
    "arguments": {"location": "London"}
  }'
```

### Step 5: Use in Agent (No Changes Needed!)

Tools are automatically discovered:

```python
# main.py - tools are auto-loaded from MCP
tools = await mcp_client.get_tools()  # Gets [brave_search, get_weather]
initialize_tools(tools)

# In agent.py - LLM automatically sees both tools
available_tools = tools_module.get_tools()
llm_with_tools = llm.bind_tools(available_tools)
```

**Done!** LLM can now call `get_weather` when needed.

---

## Adding Multiple Tools (Recommended Approach)

### Scenario: Add Weather + GitHub + Slack

For 2+ tools, create a **custom MCP meta-server**:

```
mcp-server/
├── server.js                 # Express HTTP wrapper
├── package.json
├── tools/
│   ├── index.js              # Export all tools
│   ├── brave-search.js       # Tool implementation or wrapper
│   ├── weather.js            # Tool implementation or wrapper
│   ├── github.js             # Tool implementation or wrapper
│   └── slack.js              # Tool implementation or wrapper
```

### Step 1: Create Tool Module

**File:** `mcp-server/tools/weather.js`

```javascript
import axios from 'axios';

export const weatherTool = {
  name: "get_weather",
  description: "Get current weather for a location",
  inputSchema: {
    type: "object",
    properties: {
      location: { 
        type: "string", 
        description: "City name" 
      },
      units: { 
        type: "string", 
        description: "celsius or fahrenheit",
        enum: ["celsius", "fahrenheit"],
        default: "celsius"
      }
    },
    required: ["location"]
  },
  
  async execute(args) {
    try {
      const { location, units } = args;
      
      // Use free weather API (Open-Meteo)
      const response = await axios.get(
        'https://geocoding-api.open-meteo.com/v1/search',
        { params: { name: location, count: 1 } }
      );
      
      if (!response.data.results.length) {
        return { error: `Location not found: ${location}` };
      }
      
      const { latitude, longitude } = response.data.results[0];
      
      const weather = await axios.get(
        'https://api.open-meteo.com/v1/forecast',
        { 
          params: { 
            latitude, 
            longitude,
            current: 'temperature_2m,weather_code,wind_speed_10m',
            temperature_unit: units === 'fahrenheit' ? 'fahrenheit' : 'celsius'
          } 
        }
      );
      
      return {
        location,
        temperature: weather.data.current.temperature_2m,
        units: units || 'celsius',
        wind_speed: weather.data.current.wind_speed_10m,
        condition: weather.data.current.weather_code
      };
    } catch (error) {
      return { error: error.message };
    }
  }
};
```

**File:** `mcp-server/tools/github.js`

```javascript
import axios from 'axios';

export const githubTool = {
  name: "github_search",
  description: "Search GitHub repositories",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Search query" },
      limit: { type: "number", description: "Max results (1-100)", default: 10 }
    },
    required: ["query"]
  },
  
  async execute(args) {
    try {
      const { query, limit = 10 } = args;
      
      const response = await axios.get('https://api.github.com/search/repositories', {
        params: {
          q: query,
          sort: 'stars',
          per_page: limit
        },
        headers: {
          'Accept': 'application/vnd.github.v3+json'
        }
      });
      
      return {
        total: response.data.total_count,
        repos: response.data.items.map(repo => ({
          name: repo.name,
          url: repo.html_url,
          stars: repo.stargazers_count,
          description: repo.description,
          language: repo.language
        }))
      };
    } catch (error) {
      return { error: error.message };
    }
  }
};
```

**File:** `mcp-server/tools/slack.js`

```javascript
import axios from 'axios';

export const slackTool = {
  name: "send_slack_message",
  description: "Send a message to Slack",
  inputSchema: {
    type: "object",
    properties: {
      channel: { type: "string", description: "#channel or @user" },
      message: { type: "string", description: "Message text" }
    },
    required: ["channel", "message"]
  },
  
  async execute(args) {
    const { channel, message } = args;
    
    if (!process.env.SLACK_WEBHOOK_URL) {
      return { error: "SLACK_WEBHOOK_URL not configured" };
    }
    
    try {
      await axios.post(process.env.SLACK_WEBHOOK_URL, {
        channel,
        text: message
      });
      
      return { success: true, message: "Message sent" };
    } catch (error) {
      return { error: error.message };
    }
  }
};
```

### Step 2: Export All Tools

**File:** `mcp-server/tools/index.js`

```javascript
import { braveTool } from './brave-search.js';
import { weatherTool } from './weather.js';
import { githubTool } from './github.js';
import { slackTool } from './slack.js';

export const TOOLS = [
  braveTool,
  weatherTool,
  githubTool,
  slackTool
];
```

### Step 3: Update Server

**File:** `mcp-server/server.js`

```javascript
import { TOOLS } from './tools/index.js';

// Get available tools
app.get('/tools', (req, res) => {
  res.json(
    TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema
    }))
  );
});

// Call a tool
app.post('/call', async (req, res) => {
  const { name, arguments: args } = req.body;

  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) {
    return res.status(404).json({ error: `Tool not found: ${name}` });
  }

  try {
    const result = await tool.execute(args);
    res.json({ result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
```

### Step 4: Update Dependencies

**File:** `mcp-server/package.json`

```json
{
  "dependencies": {
    "axios": "^1.6.0",
    "express": "^4.18.2"
    // No need for individual MCP packages anymore
  }
}
```

### Step 5: Add Credentials

**File:** `.env`

```bash
# Existing
BRAVE_API_KEY=sk_...

# New
SLACK_WEBHOOK_URL=https://hooks.slack.com/services/...
GITHUB_TOKEN=ghp_...  # Optional, for higher rate limits
```

### Step 6: Test

```bash
docker-compose up --build mcp-server

# Check all tools
curl http://localhost:3000/tools

# Should return 4 tools:
# - brave_search
# - get_weather
# - github_search
# - send_slack_message

# Test weather
curl -X POST http://localhost:3000/call \
  -d '{"name": "get_weather", "arguments": {"location": "London"}}'

# Test GitHub
curl -X POST http://localhost:3000/call \
  -d '{"name": "github_search", "arguments": {"query": "python langraph"}}'
```

---

## Advanced: Custom Implementation

### When to Create Custom Tools

- No MCP package exists for your service
- Need to wrap proprietary API
- Complex logic that spans multiple APIs

### Example: Custom Database Tool

**File:** `mcp-server/tools/database.js`

```javascript
import sqlite3 from 'sqlite3';

const db = new sqlite3.Database(process.env.DB_PATH || ':memory:');

export const databaseTool = {
  name: "database_query",
  description: "Execute SQL queries (SELECT only, for safety)",
  inputSchema: {
    type: "object",
    properties: {
      query: { 
        type: "string", 
        description: "SQL SELECT query"
      }
    },
    required: ["query"]
  },
  
  async execute(args) {
    const { query } = args;
    
    // Safety: only allow SELECT
    if (!query.trim().toUpperCase().startsWith('SELECT')) {
      return { error: "Only SELECT queries allowed" };
    }
    
    return new Promise((resolve) => {
      db.all(query, (err, rows) => {
        if (err) {
          resolve({ error: err.message });
        } else {
          resolve({ rows, count: rows.length });
        }
      });
    });
  }
};
```

**Add to exports:**

```javascript
// mcp-server/tools/index.js
import { databaseTool } from './database.js';

export const TOOLS = [
  // ... other tools ...
  databaseTool
];
```

---

## Testing Tools

### 1. Direct API Test

```bash
curl -X POST http://localhost:3000/call \
  -H "Content-Type: application/json" \
  -d '{
    "name": "tool_name",
    "arguments": {"arg1": "value1"}
  }'
```

### 2. Check Tool Discovery

```bash
curl http://localhost:3000/tools | jq '.[] | .name'

# Output:
# brave_search
# get_weather
# github_search
# send_slack_message
```

### 3. Agent Integration Test

```python
# In Python shell
from src.services.chat_agent import tools as tools_module

tools = tools_module.get_tools()
print([t.name for t in tools])

# Should show all 4 tools
```

### 4. Integration Test

```bash
# Send message that triggers tool use
curl -X POST http://localhost:8085/api/v1/chat \
  -H "Content-Type: application/json" \
  -d '{
    "message": "What is the weather in London?",
    "thread_id": "test-123"
  }'

# LLM should:
# 1. See get_weather tool
# 2. Call it with location="London"
# 3. Get result
# 4. Generate response
```

---

## Tool Development Checklist

- [ ] Tool interface defined (name, description, schema)
- [ ] Implementation created (`mcp-server/tools/new-tool.js`)
- [ ] Tool exported in `tools/index.js`
- [ ] Dependencies added to `package.json`
- [ ] Credentials added to `.env`
- [ ] Direct API test passes
- [ ] Tool discovery test passes
- [ ] Agent integration test passes
- [ ] Error handling implemented
- [ ] Documentation updated
- [ ] Code reviewed for security (SSRF, injection, etc.)

---

## Common Patterns

### Pattern 1: API Wrapper

Wrap external API:

```javascript
export const myTool = {
  name: "my_api_call",
  inputSchema: { ... },
  async execute(args) {
    const response = await axios.get('https://api.example.com/endpoint', {
      params: args,
      headers: { 'Authorization': `Bearer ${process.env.API_KEY}` }
    });
    return response.data;
  }
};
```

### Pattern 2: Data Transformation

Fetch and transform:

```javascript
export const transformTool = {
  name: "transform_data",
  inputSchema: { ... },
  async execute(args) {
    const raw = await fetchData(args);
    const cleaned = transformData(raw);
    const formatted = formatForLLM(cleaned);
    return formatted;
  }
};
```

### Pattern 3: Multi-Step Tool

Chain multiple operations:

```javascript
export const complexTool = {
  name: "complex_operation",
  inputSchema: { ... },
  async execute(args) {
    // Step 1
    const step1 = await doStep1(args);
    
    // Step 2 (uses result of step 1)
    const step2 = await doStep2(step1);
    
    // Step 3
    const result = await doStep3(step2);
    
    return result;
  }
};
```

---

## Troubleshooting Tool Integration

### Tool Not Appearing

```bash
# 1. Check tools endpoint
curl http://localhost:3000/tools

# 2. Check MCP logs
docker logs hook-gen-mcp-server

# 3. Verify export in tools/index.js
grep "export const TOOLS" mcp-server/tools/index.js

# 4. Verify tool module syntax
node -c mcp-server/tools/your-tool.js

# 5. Restart
docker-compose restart mcp-server
```

### Tool Call Fails

```bash
# 1. Check tool definition
curl http://localhost:3000/tools | jq '.[] | select(.name=="your_tool")'

# 2. Test with valid arguments
curl -X POST http://localhost:3000/call \
  -d '{"name":"your_tool","arguments":{"required_arg":"value"}}'

# 3. Check for credentials
grep YOUR_TOOL_KEY .env

# 4. Check MCP logs
docker logs hook-gen-mcp-server | tail -50
```

### Agent Doesn't Use Tool

```bash
# 1. Check agent sees tool
LOG_LEVEL=DEBUG in .env

docker logs hook-gen-app | grep -i "tool"

# 2. Check LLM model supports tool binding
# (Most modern models do: GPT-4, Claude 3, etc.)

# 3. Verify agent graph includes ToolNode
# See: src/services/chat_agent/agent.py _build_agent_graph()
```

---

## Security Considerations

### Before Adding a Tool

1. **Validate inputs** - Check argument types/formats
2. **Escape outputs** - Don't pass raw data to LLM if possible
3. **Limit permissions** - E.g., database queries are SELECT only
4. **Rate limit** - Prevent abuse (tool called 1000x)
5. **Credentials** - Store in env, never in code
6. **Error messages** - Don't leak sensitive details

### Example: Safe Tool

```javascript
export const safeTool = {
  name: "safe_operation",
  inputSchema: { ... },
  
  async execute(args) {
    // ✅ Validate input
    if (!args.query || args.query.length > 500) {
      return { error: "Invalid query" };
    }
    
    // ✅ Use credentials safely
    const apiKey = process.env.API_KEY;
    if (!apiKey) {
      return { error: "API not configured" };
    }
    
    try {
      // ✅ Don't log sensitive data
      console.log("API call for query: [sanitized]");
      
      const result = await apiCall(args.query, apiKey);
      
      // ✅ Return safe subset of data
      return {
        success: true,
        results: result.data.slice(0, 5),  // Limit results
        count: result.data.length
      };
    } catch (error) {
      // ✅ Generic error message
      return { error: "Operation failed" };
    }
  }
};
```

---

## Summary

| Task | Approach | Files | Time |
|------|----------|-------|------|
| Add single tool (MCP exists) | Add to server.js | 1 file | 10 min |
| Add single tool (custom) | Create .js module | 2 files | 30 min |
| Add multiple tools | Create meta-server | 5+ files | 1 hour |
| Add tool with complex logic | Custom implementation | 2 files | 1-2 hours |

**Recommended:** Use custom meta-server approach for future-proofing, even for single tool.

---

## References

- **MCP Standard:** https://modelcontextprotocol.io/
- **Available MCP Servers:** https://github.com/modelcontextprotocol/servers
- **Our Implementation:** `mcp-server/` directory
- **Agent Integration:** `src/services/chat_agent/agent.py`
