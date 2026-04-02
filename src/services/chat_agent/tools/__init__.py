"""Chat agent tools module."""
import logging

logger = logging.getLogger(__name__)

# Global tools registry
_tools = []


def initialize_tools(tools: list):
    """Initialize tools. Called once at startup."""
    global _tools
    _tools = tools
    if tools:
        tool_names = [getattr(t, 'name', getattr(t, '__name__', str(t))) for t in tools]
        logger.info(f"✓ Tools initialized: {tool_names}")
    else:
        logger.info("No tools available")


def get_tools() -> list:
    """Get the currently initialized tools."""
    return _tools


def has_tools() -> bool:
    """Check if tools are available."""
    return len(_tools) > 0
