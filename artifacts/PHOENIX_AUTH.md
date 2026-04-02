# Phoenix Authentication & Observability

## Overview

Phoenix observability platform is protected by **Nginx basic authentication** with HTTP Basic Auth (username/password).

```
┌─────────────────┐
│  Your Browser   │
└────────┬────────┘
         │ HTTPS
         ▼
┌─────────────────────────────────────┐
│  Nginx Proxy (Port 6007)            │  ← Auth checkpoint
│  - Enforces HTTP Basic Auth         │
│  - Validates username/password      │
│  - Routes to Phoenix if valid       │
└────────┬────────────────────────────┘
         │ Internal network (no auth)
         ▼
┌─────────────────────────────────────┐
│  Phoenix (Port 6015)                │  ← No auth (internal only)
│  - Observability platform           │
│  - Traces, metrics, logs            │
└─────────────────────────────────────┘
```

**Key Point:** Phoenix itself has NO authentication. Nginx sits in front and adds it.

---

## How It Works

### Step 1: Nginx Configuration

**File:** `nginx.conf`

```nginx
upstream phoenix {
    server phoenix:6015;  # Internal Phoenix location
}

server {
    listen 6007;           # Public-facing port
    server_name _;

    location / {
        # Enforce HTTP Basic Auth
        auth_basic "Phoenix";
        auth_basic_user_file /etc/nginx/.htpasswd;

        # Forward to Phoenix after auth passes
        proxy_pass http://phoenix;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # WebSocket support (real-time updates)
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

**What happens:**
1. Browser requests `http://localhost:6007`
2. Nginx sees `auth_basic` directive
3. Browser prompted for username/password
4. Nginx checks against `.htpasswd` file
5. If valid → request forwarded to Phoenix
6. If invalid → 401 Unauthorized

### Step 2: Password File Generation

**File:** `docker-entrypoint.sh` (runs when container starts)

```bash
#!/bin/bash

# Read credentials from environment
PHOENIX_AUTH_USER="${PHOENIX_AUTH_USER:-admin}"
PHOENIX_AUTH_PASSWORD="${PHOENIX_AUTH_PASSWORD:-changeme}"

# Hash password using Apache apr1 (industry standard)
HASH=$(openssl passwd -apr1 "$PHOENIX_AUTH_PASSWORD")

# Write to .htpasswd file
echo "${PHOENIX_AUTH_USER}:${HASH}" > /etc/nginx/.htpasswd
chmod 644 /etc/nginx/.htpasswd
```

**Why apr1?**
- Industry standard for HTTP basic auth
- Secure hashing (one-way)
- Compatible with all browsers/tools

### Step 3: Service Startup

**File:** `docker-compose.yml`

```yaml
phoenix-proxy:
  image: nginx:latest
  container_name: hook-gen-nginx
  ports:
    - "6007:6007"          # Public port
  volumes:
    - ./nginx.conf:/etc/nginx/nginx.conf:ro
    - ./docker-entrypoint.sh:/docker-entrypoint.sh:ro
  environment:
    PHOENIX_AUTH_USER: ${PHOENIX_AUTH_USER:-admin}
    PHOENIX_AUTH_PASSWORD: ${PHOENIX_AUTH_PASSWORD:-changeme}
  depends_on:
    - phoenix              # Wait for Phoenix to start
  entrypoint: /docker-entrypoint.sh
  command: nginx -g "daemon off;"
```

**Flow:**
1. Container starts
2. Entrypoint script runs
3. `.htpasswd` file generated with `PHOENIX_AUTH_USER` and `PHOENIX_AUTH_PASSWORD`
4. Nginx starts with auth enabled

---

## Managing Credentials

### View Current Credentials

```bash
# View what's in your .env file
grep PHOENIX_AUTH .env

# Output:
PHOENIX_AUTH_USER=admin
PHOENIX_AUTH_PASSWORD=changeme
```

### Change Credentials

#### Option 1: Update .env (Recommended)

```bash
# Edit .env
nano .env

# Change these lines:
PHOENIX_AUTH_USER=myusername
PHOENIX_AUTH_PASSWORD=mySecurePassword123

# Save and restart containers
docker-compose down
docker-compose up
```

#### Option 2: Direct .htpasswd Edit (Advanced)

```bash
# Inside nginx container
docker exec hook-gen-nginx bash

# Generate new password hash
openssl passwd -apr1

# Enter password twice
# Output: $apr1$abcdefgh$1234567890...

# Edit .htpasswd
nano /etc/nginx/.htpasswd

# Replace username:hash with new value
myusername:$apr1$abcdefgh$1234567890...

# Exit and reload nginx
nginx -s reload
```

### Best Practices for Credentials

✅ **Good credentials:**
```
Username: your-org-team
Password: GeneratedSecureRandomString123!
```

❌ **Bad credentials:**
```
admin / admin           ← Too obvious
user123 / password      ← Predictable
```

---

## Accessing Phoenix

### From Web Browser

1. **Open browser**
   ```
   http://localhost:6007
   ```

2. **Browser prompts for credentials**
   ```
   Username: [enter username]
   Password: [enter password]
   [✓ OK]
   ```

3. **Phoenix dashboard loads**
   ```
   See: Traces, metrics, logs
   ```

### From Command Line

```bash
# Test connection
curl -u admin:changeme http://localhost:6007/health

# Get traces
curl -u admin:changeme http://localhost:6007/api/traces

# With credentials in URL (less secure)
curl http://admin:changeme@localhost:6007/api/traces
```

### From Python/Code

```python
import requests

# Create session with auth
session = requests.Session()
session.auth = ('admin', 'changeme')

# Now all requests use auth
response = session.get('http://localhost:6007/api/traces')
```

---

## WebSocket Support

Phoenix uses WebSockets for real-time updates. Nginx must proxy WebSocket connections:

```nginx
location / {
    # ... auth config ...

    # WebSocket headers
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
}
```

**What this does:**
- Upgrades HTTP connection to WebSocket
- Maintains persistent connection
- Allows real-time trace streaming

**No additional auth needed** - HTTP Basic Auth works with WebSockets.

---

## Troubleshooting

### Can't Access Phoenix

**Issue:** Browser shows "401 Unauthorized" or password prompt repeatedly

**Solutions:**

```bash
# 1. Verify credentials are set
grep PHOENIX_AUTH .env

# 2. Check .htpasswd file exists
docker exec hook-gen-nginx ls -la /etc/nginx/.htpasswd

# 3. Verify nginx is running
docker ps | grep nginx

# 4. Check logs
docker logs hook-gen-nginx

# 5. Restart
docker-compose restart phoenix-proxy
```

### Password Not Working

**Issue:** Wrong credentials, or credentials changed but not applied

**Solution:**

```bash
# Update .env
PHOENIX_AUTH_USER=newuser
PHOENIX_AUTH_PASSWORD=newpass

# Restart to regenerate .htpasswd
docker-compose down
docker-compose up
```

### Browser Caches Credentials

**Issue:** Browser remembers old password, won't let you enter new one

**Solution:**

```javascript
// In browser console
localStorage.clear();
sessionStorage.clear();

// Or use Incognito/Private mode
```

### Nginx Shows 502 Bad Gateway

**Issue:** Phoenix container not running or not responding

**Solution:**

```bash
# Check Phoenix is running
docker ps | grep phoenix

# Check Phoenix logs
docker logs hook-gen-phoenix

# Ensure phoenix depends_on Phoenix in compose
# docker-compose.yml: depends_on: - phoenix

# Restart both
docker-compose restart phoenix phoenix-proxy
```

---

## Network Architecture

### Local Development

```
Localhost (6007)
  ↓ HTTP Basic Auth
Nginx (6007)
  ↓ Internal network (no auth)
Phoenix (6015)
```

**Access:** `http://localhost:6007` (requires auth)

### Docker Network

```
Python App (internal network)
  ↓ URL: http://phoenix:6015 (no auth)
Phoenix (internal only)
  
User (external)
  ↓ URL: http://localhost:6007
Nginx (public-facing, requires auth)
  ↓ URL: http://phoenix:6015
Phoenix
```

**Key:** App uses internal URL (no auth), users use external URL (with auth)

---

## Security Considerations

### HTTP Basic Auth Limitations

✅ **Good for:**
- Internal/trusted networks
- Dev/staging environments
- Basic access control

⚠️ **Not good for:**
- Production without HTTPS (credentials sent in headers)
- Sensitive/high-security systems
- Single-user systems with shared access

### Making It More Secure

#### 1. Use HTTPS (Production)

```yaml
# docker-compose.yml
phoenix-proxy:
  ports:
    - "6007:443"  # HTTPS instead of HTTP
  volumes:
    - ./certs/cert.pem:/etc/nginx/cert.pem:ro
    - ./certs/key.pem:/etc/nginx/key.pem:ro
    
# nginx.conf
server {
    listen 443 ssl;
    ssl_certificate /etc/nginx/cert.pem;
    ssl_certificate_key /etc/nginx/key.pem;
}
```

#### 2. Use OAuth/OIDC (Advanced)

```nginx
# nginx-oauth module
auth_request /oauth/authorize;
```

Requires external OAuth provider (GitHub, Google, etc.)

#### 3. Firewall Rules

```yaml
# docker-compose.yml
phoenix-proxy:
  # Only accessible from specific IPs
  # (depends on your Docker setup)
  environment:
    ALLOWED_IPS: "192.168.1.0/24,10.0.0.0/8"
```

#### 4. Disable Direct Access to Phoenix

```yaml
phoenix:
  # Don't expose port 6015 to host
  # ports: - "6015:6015"  ← Remove this
  
  # Only accessible via internal network
  # from phoenix-proxy
```

---

## Monitoring Trace Collection

Phoenix collects traces from your app during startup:

```python
# main.py - lifespan

_setup_phoenix()  # Initialize OpenTelemetry + Phoenix

# After this, all LangChain/LangGraph calls are traced
# Traces appear in Phoenix dashboard
```

### View Traces

1. **Open Phoenix**
   ```
   http://localhost:6007
   (enter: admin / changeme)
   ```

2. **Navigate to Traces**
   - Click "Traces" in sidebar
   - Filter by span name
   - Drill down into details

3. **Common Spans**
   ```
   - chain_invoke (full request)
   - langchain.chat (LLM call)
   - langchain.tool (tool execution)
   - langchain.retriever (if using retrieval)
   ```

---

## Logging & Debugging

### Enable Debug Logging

```bash
# In .env
LOG_LEVEL=DEBUG

# In Phoenix (nginx)
# See: docker logs hook-gen-nginx
```

### Common Logs

```
# Nginx access log
127.0.0.1 - admin [15/Jan/2024 10:00:00] "GET /api/traces HTTP/1.1" 200

# Nginx error log
Invalid credentials from 127.0.0.1

# Check both
docker logs hook-gen-nginx
```

---

## Configuration Reference

### Environment Variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `PHOENIX_AUTH_USER` | `admin` | Username for Phoenix access |
| `PHOENIX_AUTH_PASSWORD` | `changeme` | Password for Phoenix access |
| `PHOENIX_COLLECTOR_ENDPOINT` | `http://phoenix:6015` | Where app sends traces |

### .htpasswd Format

```
username:$apr1$hashed_password_here
```

- Generated from `openssl passwd -apr1 password`
- One user per line
- Edit with: `htpasswd -b .htpasswd user pass`

### nginx.conf Sections

```nginx
# User/group
user nginx;

# Process count
worker_processes auto;

# Logging
error_log /var/log/nginx/error.log warn;
access_log /var/log/nginx/access.log main;

# Auth directive (in location block)
auth_basic "Phoenix";
auth_basic_user_file /etc/nginx/.htpasswd;
```

---

## Summary

| Task | Command/File | Notes |
|------|--------------|-------|
| View credentials | `grep PHOENIX_AUTH .env` | Check current user/pass |
| Change credentials | Edit `.env` → `docker-compose down && up` | Regenerates .htpasswd |
| Access Phoenix | `http://localhost:6007` | Requires auth |
| Test auth | `curl -u user:pass http://localhost:6007` | From command line |
| View logs | `docker logs hook-gen-nginx` | Auth success/failures |
| Debug traces | `docker logs hook-gen-app` | App-side tracing |
| Disable auth | Remove `auth_basic` from `nginx.conf` | Not recommended |

---

## References

- **Nginx docs:** https://nginx.org/en/docs/
- **HTTP Basic Auth:** https://httpwg.org/specs/rfc7617.html
- **Phoenix docs:** https://docs.arize.com/phoenix
- **OpenTelemetry:** https://opentelemetry.io/
