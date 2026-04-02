#!/bin/bash
set -e

# Generate .htpasswd from environment variables
PHOENIX_AUTH_USER="${PHOENIX_AUTH_USER:-admin}"
PHOENIX_AUTH_PASSWORD="${PHOENIX_AUTH_PASSWORD:-changeme}"

# Create .htpasswd using openssl for password hashing (apache-utils not always available)
# Using a simple approach: openssl passwd or htpasswd if available
if command -v htpasswd &> /dev/null; then
    htpasswd -bc /etc/nginx/.htpasswd "$PHOENIX_AUTH_USER" "$PHOENIX_AUTH_PASSWORD"
else
    # Fallback: generate using openssl apr1
    HASH=$(openssl passwd -apr1 "$PHOENIX_AUTH_PASSWORD")
    echo "${PHOENIX_AUTH_USER}:${HASH}" > /etc/nginx/.htpasswd
fi

chmod 644 /etc/nginx/.htpasswd

# Execute the main command
exec "$@"
