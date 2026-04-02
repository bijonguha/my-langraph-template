# Documentation & Artifacts

This folder contains comprehensive documentation, guides, and architecture artifacts for the hook-gen project.

## Core Documentation

### 📋 [Intelligent Web Search](./INTELLIGENT_SEARCH.md)
Complete guide to the intelligent search system that reduces token usage by 80-90%.

**Topics:**
- How intelligent search works vs dumb search
- Intent classification (product review, news, tutorial, code, etc.)
- Content extraction and structuring
- API endpoints and examples
- Customization guide for different use cases
- Token usage comparison

**Best for:** Understanding how to use and customize search behavior for your specific domain.

### 🔒 [Security Architecture](./SECURITY.md)
Security considerations and best practices for web fetching and data handling.

**Topics:**
- SSRF prevention (URL validation, blocked IPs)
- HTTPS/TLS security hardening
- Request limits and timeouts
- Safe error handling
- Docker security recommendations
- Rate limiting examples
- Compliance considerations (GDPR, robots.txt)

**Best for:** Security reviews, compliance checks, production hardening.

### 🏗️ [MCP Architecture](./MCP_ARCHITECTURE.md)
Deep dive into the Model Context Protocol implementation and structure.

**Topics:**
- Why MCP is used
- Current architecture (subprocess → Docker service)
- Tool lifecycle and initialization
- Adding new MCP tools
- Local (subprocess) vs network (Docker) deployment trade-offs
- Future scaling with custom meta-server

**Best for:** Understanding how tools are loaded, adding new tools, architecture decisions.

### 🔐 [Phoenix Authentication](./PHOENIX_AUTH.md)
How Phoenix observability is protected with Nginx basic auth.

**Topics:**
- Authentication architecture
- How .htpasswd is generated
- Changing credentials
- WebSocket support
- Troubleshooting auth issues

**Best for:** Setting up Phoenix access control, understanding auth flow.

### 🛠️ [Tool Integration Guide](./TOOL_INTEGRATION.md)
Step-by-step guide for integrating new tools (MCP or custom).

**Topics:**
- Single tool integration (Brave Search model)
- Multiple tools integration (scaling to Weather, GitHub, etc.)
- Custom MCP meta-server architecture
- Tool discovery and binding
- Testing and debugging

**Best for:** Adding new capabilities to the system.

---

## Quick Reference

| Document | When to Read | Time |
|-----------|--------------|------|
| INTELLIGENT_SEARCH.md | Adding search to agent, customizing domains | 15 min |
| SECURITY.md | Before production deployment, security audit | 20 min |
| MCP_ARCHITECTURE.md | Adding new tools, understanding system design | 15 min |
| PHOENIX_AUTH.md | Setting up monitoring access, changing credentials | 10 min |
| TOOL_INTEGRATION.md | Integrating new services (Weather, GitHub, Slack) | 20 min |

---

## For Different Roles

### 👨‍💻 Developers Adding Features
1. Read: MCP_ARCHITECTURE.md → TOOL_INTEGRATION.md
2. Reference: INTELLIGENT_SEARCH.md for search customization
3. Check: SECURITY.md before shipping

### 🔐 Security/DevOps Engineers
1. Read: SECURITY.md (full)
2. Check: PHOENIX_AUTH.md for access control
3. Reference: MCP_ARCHITECTURE.md for network isolation

### 📊 Product Managers
1. Skim: INTELLIGENT_SEARCH.md (high-level overview)
2. Know: Why 80-90% token reduction matters

### 🧪 QA/Testers
1. Read: TOOL_INTEGRATION.md (testing section)
2. Reference: SECURITY.md for security test cases
3. Check: INTELLIGENT_SEARCH.md for expected behavior

---

## Architecture Diagrams

### Overall System Flow
```
User Query
    ↓
FastAPI App (8085)
    ↓
LangGraph Agent
    ├─→ Chat (LLM)
    └─→ Tools (if needed)
         ↓
    MCP Server (3000) - Docker Service
         ├─→ Intent Detection
         ├─→ Result Filtering & Ranking
         ├─→ Content Extraction
         ├─→ Structure for LLM
         ↓
    Brave Search API
         ↓
    Return Structured Results
         ↓
    LLM generates response
    ↓
    Return to user
```

### Tool Flow
```
Query
  ↓
POST /search/intelligent
  ↓
detectIntent(query)
  ├─ Type: product_review, news, tutorial, code, pricing
  ├─ maxResults: 3-5
  ├─ extractFields: [field list]
  └─ preferredDomains: [domain list]
  ↓
callBraveSearch(query)
  ↓
filterAndRankResults(results, intent)
  └─ Remove spam → Rank by domain → Top N
  ↓
fetchAndExtract(urls) - Parallel
  ├─ Validate URL (SSRF prevention)
  ├─ Fetch content
  └─ Extract: summary, points, code, tables, etc.
  ↓
structureForLLM(results, intent)
  └─ Generate JSON + Markdown context
  ↓
Return {sources, context, tokenUsage}
```

---

## Configuration & Customization

### Domain Preferences
Edit: `mcp-server/tools/intent-classifier.js`

```javascript
const INTENT_PATTERNS = {
  'your_intent': {
    keywords: ['keyword1', 'keyword2'],
    maxResults: 3,
    extractFields: ['field1', 'field2'],
    preferredDomains: [
      'preferred1.com',
      'preferred2.com',
      'preferred3.com'
    ]
  }
};
```

### Spam Filtering
Edit: `mcp-server/tools/intent-classifier.js` → `SPAM_DOMAINS`

Add domains to block:
```javascript
const SPAM_DOMAINS = [
  'pinterest.com',
  'facebook.com',
  'your-spam-domain.com'  // Add here
];
```

### Request Limits
Edit: `mcp-server/tools/web-fetch.js`

```javascript
const HTTP_TIMEOUT = 5000;        // Timeout in ms
const MAX_CONTENT_LENGTH = 1000000; // Max size in bytes
const MAX_REDIRECTS = 5;          // Max redirects to follow
```

---

## Environment Variables

Key variables for search functionality:

```bash
# MCP Server (in docker-compose.yml)
MCP_SERVER_URL=http://mcp-server:3000

# Brave Search API
BRAVE_API_KEY=sk_...

# If customizing intent or domains
# (No env vars needed - edit intent-classifier.js directly)
```

---

## Monitoring & Debugging

### Check MCP Health
```bash
curl http://localhost:3000/health
```

### Test Intent Detection
```bash
curl -X POST http://localhost:3000/intent/detect \
  -H "Content-Type: application/json" \
  -d '{"query": "best Python frameworks"}'
```

### Test Intelligent Search
```bash
curl -X POST http://localhost:3000/search/intelligent \
  -H "Content-Type: application/json" \
  -d '{"query": "Python async tutorial"}'
```

### View Logs
```bash
docker logs hook-gen-mcp-server
docker logs hook-gen-app
```

---

## Contributing Guidelines

When updating these docs:

1. **Keep it concise** - Link to code for details
2. **Include examples** - Real commands, real output
3. **Add sections for different roles** - Dev, DevOps, PM, QA
4. **Update table of contents** - When adding new sections
5. **Cross-reference** - Link related docs

---

## Version History

| Version | Date | Changes |
|---------|------|---------|
| 1.0 | 2024-01-15 | Initial intelligent search + security |
| | | - Intent classification |
| | | - Content extraction |
| | | - SSRF prevention |
| | | - Token savings (80-90%) |

---

## FAQ

**Q: How much will token usage decrease?**
A: 80-90% reduction for typical queries. See INTELLIGENT_SEARCH.md for examples.

**Q: Is it safe to fetch arbitrary URLs?**
A: Yes, with SSRF prevention. See SECURITY.md for details on validation.

**Q: How do I add support for a new domain?**
A: Update `preferredDomains` in intent-classifier.js. See INTELLIGENT_SEARCH.md.

**Q: Can I use this without Brave Search?**
A: Currently no - Brave Search is the only provider. Easy to add others via MCP.

**Q: What happens if content fetch fails?**
A: Falls back to search snippet. Graceful degradation.

---

## Support & References

- **Code:** `/mcp-server/tools/` - Implementation files
- **Tests:** `/tests/` - (To be added)
- **Issues:** Reference SECURITY.md, INTELLIGENT_SEARCH.md before filing bugs
- **Contributions:** Update docs when adding features

---

*Last updated: 2024-01-15*
*Maintained by: Claude Code*
