import uuid
import logging
import os
import secrets
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel
from src.services.chat_agent.agent import run_chat_agent
from src.services.healthcheck import run_healthcheck

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1", tags=["chat"])

# In-memory token store (valid authentication tokens)
_valid_tokens: set[str] = set()


class ChatRequest(BaseModel):
    message: str
    thread_id: str | None = None


class ChatResponse(BaseModel):
    reply: str
    thread_id: str


@router.post("/chat")
async def chat(request: ChatRequest, http_request: Request) -> ChatResponse:
    """Main chat endpoint (requires valid auth token)."""
    # Token validation
    auth = http_request.headers.get("Authorization", "")
    token = auth.removeprefix("Bearer ").strip()
    if token not in _valid_tokens:
        raise HTTPException(status_code=401, detail="Unauthorized")

    thread_id = request.thread_id or str(uuid.uuid4())

    logger.info(f"📨 Chat request - thread_id: {thread_id[:8]}..., message: {request.message[:50]}...")

    try:
        reply = await run_chat_agent(request.message, thread_id)
        logger.info(f"✓ Chat response generated - thread_id: {thread_id[:8]}..., reply: {reply[:50]}...")
        return ChatResponse(reply=reply, thread_id=thread_id)
    except Exception as e:
        error_msg = f"{type(e).__name__}: {str(e)}"
        logger.error(f"✗ Chat error - thread_id: {thread_id[:8]}..., error: {error_msg}", exc_info=True)
        raise HTTPException(status_code=500, detail=error_msg)


@router.post("/auth/login")
async def login(http_request: Request):
    """Authenticate with username and password, return auth token."""
    try:
        body = await http_request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON")

    username = body.get("username", "")
    password = body.get("password", "")

    expected_user = os.environ.get("CHAT_AUTH_USERNAME", "")
    expected_pass = os.environ.get("CHAT_AUTH_PASSWORD", "")

    # Use constant-time comparison to prevent timing attacks
    if not (secrets.compare_digest(username, expected_user) and
            secrets.compare_digest(password, expected_pass)):
        logger.warning(f"Failed login attempt - invalid credentials")
        raise HTTPException(status_code=401, detail="Invalid credentials")

    # Generate a secure token
    token = secrets.token_urlsafe(32)
    _valid_tokens.add(token)
    logger.info(f"✓ User authenticated successfully")
    return {"token": token}


@router.get("/health")
async def health():
    """Basic health check endpoint (fast)."""
    logger.debug("🏥 Health check (basic)")
    return {"status": "ok"}


@router.get("/health/detailed")
async def health_detailed():
    """Detailed health check endpoint (tests all components)."""
    logger.info("🏥 Detailed health check requested")
    try:
        result = await run_healthcheck()
        status_code = 200 if result["status"] == "healthy" else 503
        return result
    except Exception as e:
        logger.error(f"Healthcheck error: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Healthcheck error: {str(e)}")
