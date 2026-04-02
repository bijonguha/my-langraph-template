# Security Considerations

## Web Fetching Safety

The `mcp-server/tools/web-fetch.js` module includes security measures to prevent common web request vulnerabilities:

### 1. URL Validation (SSRF Prevention)

**What it does:** Validates all URLs before making HTTP requests to prevent Server-Side Request Forgery (SSRF) attacks.

**Blocks:**
- Invalid protocols (only allows `http://` and `https://`)
- Private/internal IP addresses:
  - `127.0.0.1` - localhost
  - `10.0.0.0/8` - private networks
  - `172.16.0.0/12` - private networks
  - `192.168.0.0/16` - private networks
  - `169.254.0.0/16` - link-local addresses
  - IPv6 private ranges (`fc00::/7`, `fe80::/10`)
  - Special addresses (`0.0.0.0`, `255.255.255.255`)

**Code:**
```javascript
validateURL(url) {
  // Throws error if:
  // - Protocol is not http/https
  // - IP is in blocked ranges
  // - Hostname is 'localhost'
}
```

### 2. Request Limits

**Timeout:** 5 seconds per request
- Prevents hanging connections
- Configurable via `HTTP_TIMEOUT`

**Content Length:** Max 1MB per response
- Prevents memory exhaustion
- Configurable via `MAX_CONTENT_LENGTH`

**Redirects:** Max 5 redirects per request
- Prevents infinite redirect loops
- Configurable via `MAX_REDIRECTS`

### 3. SSL/TLS Validation

**Certificate verification enabled** by default:
```javascript
httpsAgent: {
  rejectUnauthorized: true  // Prevents MITM attacks
}
```

This ensures:
- Only valid certificates are accepted
- Self-signed certificates are rejected
- Man-in-the-middle attacks are prevented

### 4. User-Agent & Headers

**Identifies as a legitimate browser:**
```javascript
headers: {
  'User-Agent': 'Mozilla/5.0 ...',
  'Accept': 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-US,en;q=0.9',
  'Cache-Control': 'no-cache'
}
```

Helps with:
- Bypassing basic bot detection
- Being treated as a normal browser request
- Following standard HTTP practices

### 5. Error Handling

Errors are caught and logged safely:
- Sensitive details (full stack traces) not exposed
- Connection errors logged as warnings
- Security blocks logged separately
- User-safe error messages returned

**Example:**
```javascript
if (errorMsg.includes('SSRF') || errorMsg.includes('Blocked')) {
  console.warn(`🔒 Security check blocked: ${url}`);
}
```

## Content Extraction Safety

### XSS Prevention

The HTML parser (`node-html-parser`) automatically:
- Escapes dangerous content
- Doesn't execute JavaScript
- Treats all content as text

### DoS Prevention via Content Parsing

```javascript
// Limit extractions to prevent excessive processing
- Bullet points: max 10
- Code blocks: max 3
- Table rows: max 10
- Links: max 10
```

## Network Security

### MCP Server Security

1. **No external API keys exposed**
   - Brave Search API key stays in environment
   - Not passed to external services
   - Only used internally by MCP subprocess

2. **Subprocess isolation**
   - MCP runs as separate process
   - Uses stdio (local only)
   - No network exposure

3. **Port binding**
   - Default: localhost:3000
   - Only accessible locally in Docker
   - Can be firewalled in production

## Environment Security

### Credentials Management

```bash
# ✅ GOOD - Environment variables
BRAVE_API_KEY=sk_...  # In .env, not in code

# ❌ BAD - Hardcoded
const API_KEY = 'sk_...'  // Never do this
```

### Logging Security

```javascript
// ✅ Safe - Limited output
console.log(`📥 Fetching: ${url}`);

// ❌ Unsafe - Exposes full data
console.log(response.data);  // Could contain sensitive content
```

## Docker Security

### Container Restrictions (Recommended)

For production, add security constraints to `docker-compose.yml`:

```yaml
mcp-server:
  build: ./mcp-server
  # Prevent privilege escalation
  security_opt:
    - no-new-privileges:true
  
  # Read-only root filesystem
  read_only: true
  
  # Temporary mount for logs
  tmpfs:
    - /tmp
    - /var/log
  
  # Limit resources
  deploy:
    resources:
      limits:
        cpus: '0.5'
        memory: 512M
```

### Network Isolation

```yaml
mcp-server:
  networks:
    - internal  # Only connect to app, not external internet
  
  # Disable unnecessary capabilities
  cap_drop:
    - ALL
  cap_add:
    - NET_BIND_SERVICE
```

## Best Practices for Future Developers

### 1. Keep URL Validation Updated

If you add new intent types or sources, ensure URLs are validated:

```javascript
// ✅ Good - URLs are pre-validated
const results = filterAndRankResults(filteredUrls, intent);

// ❌ Bad - Skipping validation
const url = getUserInput();
fetchAndExtract(url);  // Should validate first!
```

### 2. Never Disable HTTPS Verification

```javascript
// ❌ NEVER DO THIS
httpsAgent: {
  rejectUnauthorized: false  // Vulnerable to MITM!
}

// ✅ Always verify
httpsAgent: {
  rejectUnauthorized: true
}
```

### 3. Content Sanitization

When processing fetched content:

```javascript
// ✅ Good - Extract text only
const summary = content.mainPoints[0];  // Safe text

// ❌ Bad - Raw HTML
const html = content.rawHTML;  // Potential XSS if returned to user
```

### 4. Rate Limiting

If scaling, implement rate limiting to prevent abuse:

```javascript
// Example: limit requests per IP
const requestCount = new Map();

app.post('/search/intelligent', (req, res) => {
  const ip = req.ip;
  const count = (requestCount.get(ip) || 0) + 1;
  
  if (count > 100) {  // 100 requests per minute
    return res.status(429).json({ error: 'Rate limit exceeded' });
  }
  
  requestCount.set(ip, count);
  setTimeout(() => requestCount.delete(ip), 60000);
  
  // ... continue processing
});
```

### 5. Input Validation

Always validate query input:

```javascript
// ✅ Good
if (!query || query.length > 500 || query.length < 2) {
  return res.status(400).json({ error: 'Invalid query' });
}

// ❌ Bad - No validation
app.post('/search/intelligent', (req, res) => {
  const { query } = req.body;  // What if query is null/huge?
});
```

## Monitoring & Auditing

### Log Security Events

```javascript
// Track blocked requests
console.warn(`🔒 Security check blocked: ${url}`);

// Track connection failures
console.warn(`⚠️  Connection failed for ${url}`);

// Track validation failures
console.warn(`Security: Invalid URL provided`);
```

### Regular Updates

- Keep axios updated: `npm update axios`
- Keep node-html-parser updated: `npm update node-html-parser`
- Check for vulnerabilities: `npm audit`

## Compliance Considerations

### Data Privacy

When fetching web content:
- No PII is extracted
- No login credentials stored
- Content is not logged or cached (by default)
- Results are ephemeral

### Robots.txt Compliance

The current implementation does NOT check `robots.txt`. For production:

```javascript
// Add robots.txt checking
async function checkRobotsTxt(url) {
  const robotsUrl = new URL(url);
  robotsUrl.pathname = '/robots.txt';
  
  try {
    const response = await axios.get(robotsUrl.toString());
    // Parse and respect disallow rules
  } catch {
    // Assume allowed if no robots.txt
  }
}
```

### Terms of Service

Ensure your use of Brave Search and web scraping complies with:
1. Brave Search API Terms
2. Website Terms of Service
3. Local laws (CFAA in US, GDPR in EU, etc.)

## Incident Response

If a security issue is found:

1. **Stop the service**
   ```bash
   docker-compose down mcp-server
   ```

2. **Identify the issue**
   - Check logs: `docker logs hook-gen-mcp-server`
   - Review recent changes
   - Test with controlled inputs

3. **Fix and test**
   - Apply security patch
   - Test with malicious inputs
   - Re-deploy

4. **Monitor**
   - Watch logs for similar attacks
   - Update security rules if needed

## References

- [OWASP: Server-Side Request Forgery (SSRF)](https://owasp.org/www-community/attacks/Server-Side_Request_Forgery)
- [OWASP: Web Security Testing Guide](https://owasp.org/www-project-web-security-testing-guide/)
- [Node.js Security Best Practices](https://nodejs.org/en/docs/guides/nodejs-security/)
- [Axios Security](https://axios-http.com/docs/safety)
