import os
from contextlib import asynccontextmanager
from typing import Optional
from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware

# Load environment variables
load_dotenv()

from src.constants import Constants
from src.logger import setup_logging, get_logger
from src.api.v1 import routes
from src.services.healthcheck import run_healthcheck
from src.services.chat_agent.agent import get_agent_graph
from src.services.chat_agent.tools import initialize_tools

# Setup logging
setup_logging()
logger = get_logger(__name__)

logger.info("=" * 60)
logger.info("🚀 Starting hook-gen ChatBot")
logger.info(f"   Environment: {Constants.APP_ENV.value}")
logger.info(f"   Log Level: {Constants.LOG_LEVEL}")
logger.info(f"   Phoenix Enabled: {Constants.ENABLE_PHOENIX}")
logger.info("=" * 60)

# Phoenix instrumentation
def _setup_phoenix():
    """Initialize Phoenix observability."""
    if not Constants.ENABLE_PHOENIX:
        logger.info("📊 Phoenix observability disabled for this environment")
        return

    try:
        from phoenix.otel import register
        from openinference.instrumentation.langchain import LangChainInstrumentor

        logger.info(f"📊 Initializing Phoenix at {Constants.PHOENIX_COLLECTOR_ENDPOINT}...")
        tracer_provider = register(
            project_name=Constants.PHOENIX_PROJECT,
            auto_instrument=False,
            endpoint=Constants.PHOENIX_COLLECTOR_ENDPOINT,
        )
        logger.debug(f"📊 Phoenix tracer provider created successfully")

        LangChainInstrumentor().instrument(tracer_provider=tracer_provider)
        logger.info(f"✓ Phoenix initialized and LangChain instrumented at {Constants.PHOENIX_COLLECTOR_ENDPOINT}")
    except ImportError as e:
        logger.warning(f"⚠️  Phoenix packages not installed: {e}")
    except Exception as e:
        error_str = str(e).lower()
        # Phoenix is observability-only; suppress version compatibility issues
        if "status code 204" in error_str or "no response body" in error_str or "success code" in error_str:
            logger.info(f"📊 Phoenix running (client library compatibility note, tracing in background)")
        else:
            logger.error(f"⚠️  Failed to initialize Phoenix: {e}", exc_info=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """FastAPI lifespan context manager."""
    logger.info("🔧 Application startup...")
    _setup_phoenix()

    # Connect to MCP server (running as separate Docker service)
    try:
        logger.info("🔧 Connecting to MCP server...")
        import aiohttp

        mcp_server_url = os.getenv("MCP_SERVER_URL", "http://localhost:3000")

        async with aiohttp.ClientSession() as session:
            async with session.get(f"{mcp_server_url}/tools", timeout=aiohttp.ClientTimeout(total=10)) as resp:
                if resp.status == 200:
                    tools_data = await resp.json()
                    # Convert tool definitions to LangChain Tool objects
                    from langchain_core.tools import StructuredTool
                    from pydantic import BaseModel, create_model, Field

                    def make_tool(tool_def):
                        """Factory to create LangChain StructuredTool with schema."""
                        tool_name = tool_def["name"]
                        description = tool_def["description"]
                        input_schema = tool_def.get("inputSchema", {})

                        # Build Pydantic schema from JSON schema
                        schema_properties = input_schema.get("properties", {})
                        schema_required = input_schema.get("required", [])

                        # Create dynamic Pydantic model from JSON schema
                        field_definitions = {}
                        for prop_name, prop_info in schema_properties.items():
                            prop_type = str  # default to string
                            if prop_info.get("type") == "integer":
                                prop_type = int
                            elif prop_info.get("type") == "number":
                                prop_type = float
                            elif prop_info.get("type") == "boolean":
                                prop_type = bool

                            if prop_name in schema_required:
                                field_definitions[prop_name] = (prop_type, Field(description=prop_info.get("description", "")))
                            else:
                                field_definitions[prop_name] = (Optional[prop_type], Field(default=None, description=prop_info.get("description", "")))

                        ArgsSchema = create_model(f"{tool_name}_schema", **field_definitions) if field_definitions else BaseModel

                        async def async_tool_func(**kwargs):
                            async with aiohttp.ClientSession() as s:
                                result = await s.post(
                                    f"{mcp_server_url}/call",
                                    json={"name": tool_name, "arguments": kwargs}
                                )
                                data = await result.json()
                                return str(data.get("result", ""))

                        return StructuredTool.from_function(
                            name=tool_name,
                            description=description,
                            coroutine=async_tool_func,
                            args_schema=ArgsSchema,
                        )

                    tools = [make_tool(td) for td in tools_data]

                    initialize_tools(tools)
                    logger.info(f"✓ Connected to MCP server: {len(tools)} tools loaded")
                else:
                    logger.warning(f"⚠️  MCP server returned status {resp.status}")
                    initialize_tools([])
    except Exception as e:
        logger.warning(f"⚠️  Failed to connect to MCP server: {e}")
        initialize_tools([])

    # Pre-build agent graph at startup
    try:
        get_agent_graph()
    except Exception as e:
        logger.error(f"Failed to build agent graph: {e}", exc_info=True)

    # Run detailed healthcheck
    logger.info("")
    healthcheck_result = await run_healthcheck()
    logger.info("")

    if healthcheck_result["status"] == "unhealthy":
        logger.error("⚠️  Healthcheck detected critical issues!")
        for error in healthcheck_result["errors"]:
            logger.error(f"  - {error}")
    else:
        logger.info("✓ Application startup complete")

    yield

    logger.info("🛑 Application shutdown")


# Create FastAPI app
app = FastAPI(
    title="hook-gen",
    description="LangGraph chatbot with multi-provider LLM support",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Include routers
logger.info("📡 Registering API routes...")
app.include_router(routes.router)
logger.info("✓ API routes registered")

# Mount static files
logger.info("📁 Mounting static files...")
app.mount("/static", StaticFiles(directory="static"), name="static")
logger.info("✓ Static files mounted")


@app.get("/")
async def root():
    """Root endpoint - redirect to chat UI."""
    logger.debug("GET / - Root endpoint accessed")
    return {"message": "Welcome to hook-gen. Visit /static/index.html for the chat UI."}


if __name__ == "__main__":
    import uvicorn
    logger.info("🚀 Starting Uvicorn server on http://0.0.0.0:8085")
    uvicorn.run("main:app", host="0.0.0.0", port=8085, reload=True)
