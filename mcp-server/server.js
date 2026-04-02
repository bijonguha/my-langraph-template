import express from 'express';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { detectIntent, filterAndRankResults, dedupResults } from './tools/intent-classifier.js';
import { processSearchResults, estimateTokens, compareTokenUsage } from './tools/result-processor.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

// Global state for MCP server process and tools
let mcpProcess = null;
let toolDefinitions = [];
let toolCallBuffer = '';

// Start Brave Search MCP server as subprocess
function startMCPServer() {
  return new Promise((resolve, reject) => {
    console.log('🚀 Starting Brave Search MCP server...');

    mcpProcess = spawn('npx', ['-y', '@modelcontextprotocol/server-brave-search'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env }
    });

    let initTimeout = setTimeout(() => {
      reject(new Error('MCP server initialization timeout'));
    }, 15000);

    mcpProcess.stdout.on('data', (data) => {
      const message = data.toString();
      console.log('[MCP stdout]', message);

      // Look for tools list response
      if (message.includes('tools') && message.includes('name')) {
        try {
          const json = JSON.parse(message);
          if (json.result && json.result.tools) {
            toolDefinitions = json.result.tools;
            console.log(`✓ Loaded ${toolDefinitions.length} tools from MCP`);
            clearTimeout(initTimeout);
            resolve();
          }
        } catch (e) {
          // Not JSON, skip
        }
      }
    });

    mcpProcess.stderr.on('data', (data) => {
      console.error('[MCP stderr]', data.toString());
    });

    mcpProcess.on('error', (err) => {
      clearTimeout(initTimeout);
      reject(new Error(`Failed to start MCP: ${err.message}`));
    });

    mcpProcess.on('close', (code) => {
      console.log(`⚠️  MCP process exited with code ${code}`);
    });

    // Send initial tools/list request
    setTimeout(() => {
      const request = JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {}
      }) + '\n';
      mcpProcess.stdin.write(request);
    }, 1000);
  });
}

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', tools: toolDefinitions.length });
});

// Get available tools
app.get('/tools', (req, res) => {
  res.json(
    toolDefinitions.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema
    }))
  );
});

// Intelligent search endpoint
app.post('/search/intelligent', async (req, res) => {
  const { query } = req.body;

  if (!query) {
    return res.status(400).json({ error: 'Query required' });
  }

  try {
    console.log(`\n🚀 Intelligent Search: "${query}"`);

    // Step 1: Detect intent
    const intent = detectIntent(query);
    console.log(`📊 Intent detected: ${intent.type}`);

    // Step 2: Get raw search results
    const searchResults = await callBraveSearch(query, intent.maxResults * 2); // Fetch more, filter later

    if (!searchResults.length) {
      return res.json({
        query,
        intent: intent.type,
        sources: [],
        context: 'No results found.',
        message: 'No web results found for this query.'
      });
    }

    // Step 3: Process results intelligently
    const processed = await processSearchResults(query, searchResults, intent);

    // Step 4: Calculate token savings
    const tokenComparison = compareTokenUsage(processed, searchResults);

    res.json({
      ...processed,
      tokenUsage: {
        structured: tokenComparison.structured,
        raw: tokenComparison.raw,
        savings: tokenComparison.savings,
        savingsPercent: tokenComparison.savingsPercent
      }
    });
  } catch (error) {
    console.error('❌ Intelligent search failed:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Detect intent only
app.post('/intent/detect', (req, res) => {
  const { query } = req.body;

  if (!query) {
    return res.status(400).json({ error: 'Query required' });
  }

  const intent = detectIntent(query);
  res.json(intent);
});

// Call a tool
app.post('/call', (req, res) => {
  const { name, arguments: args } = req.body;

  if (!name) {
    return res.status(400).json({ error: 'Tool name required' });
  }

  const tool = toolDefinitions.find((t) => t.name === name);
  if (!tool) {
    return res.status(404).json({ error: `Tool not found: ${name}` });
  }

  try {
    // Send tool call request to MCP
    const callId = Date.now();
    const request = JSON.stringify({
      jsonrpc: '2.0',
      id: callId,
      method: 'tools/call',
      params: {
        name,
        arguments: args
      }
    }) + '\n';

    console.log(`📤 Calling tool: ${name}`, args);

    // Listen for response
    let response = '';
    const dataHandler = (data) => {
      response += data.toString();
      try {
        const lines = response.split('\n');
        for (const line of lines) {
          if (line.trim()) {
            const json = JSON.parse(line);
            if (json.id === callId) {
              mcpProcess.stdout.removeListener('data', dataHandler);
              console.log(`✓ Tool response for ${name}`);
              return res.json({
                result: json.result || json.error || {}
              });
            }
          }
        }
      } catch (e) {
        // Not complete JSON yet
      }
    };

    const timeout = setTimeout(() => {
      mcpProcess.stdout.removeListener('data', dataHandler);
      res.status(504).json({ error: 'Tool execution timeout' });
    }, 30000);

    mcpProcess.stdout.once('data', dataHandler);
    mcpProcess.stdin.write(request);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Helper: Call Brave Search via MCP
async function callBraveSearch(query, count = 10) {
  return new Promise((resolve) => {
    if (!mcpProcess) {
      resolve([]);
      return;
    }

    const callId = Date.now();
    let response = '';

    const dataHandler = (data) => {
      response += data.toString();

      try {
        const lines = response.split('\n');
        for (const line of lines) {
          if (line.trim()) {
            const json = JSON.parse(line);
            if (json.id === callId && json.result) {
              mcpProcess.stdout.removeListener('data', dataHandler);
              const results = json.result.web || [];
              resolve(results);
              return;
            }
          }
        }
      } catch (e) {
        // Not complete JSON yet
      }
    };

    const timeout = setTimeout(() => {
      mcpProcess.stdout.removeListener('data', dataHandler);
      resolve([]);
    }, 10000);

    mcpProcess.stdout.on('data', dataHandler);

    const request = JSON.stringify({
      jsonrpc: '2.0',
      id: callId,
      method: 'tools/call',
      params: {
        name: 'brave_search',
        arguments: { query, count }
      }
    }) + '\n';

    mcpProcess.stdin.write(request);
  });
}

// Start server
async function start() {
  try {
    await startMCPServer();
    app.listen(PORT, () => {
      console.log(`\n✓ MCP server running on http://0.0.0.0:${PORT}`);
      console.log(`  Tools: ${toolDefinitions.map((t) => t.name).join(', ')}`);
      console.log(`  Endpoints:`);
      console.log(`    GET  /health`);
      console.log(`    GET  /tools`);
      console.log(`    POST /call`);
      console.log(`    POST /search/intelligent  (✨ NEW)`);
      console.log(`    POST /intent/detect       (✨ NEW)`);
      console.log();
    });
  } catch (error) {
    console.error('❌ Failed to start MCP server:', error.message);
    process.exit(1);
  }
}

process.on('SIGTERM', () => {
  console.log('🛑 Shutting down gracefully...');
  if (mcpProcess) {
    mcpProcess.kill();
  }
  process.exit(0);
});

start();
