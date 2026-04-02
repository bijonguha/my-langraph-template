import logging
from typing import Dict, Any
from src.services.llm_ops import LLMClientOps
from src.constants import Constants

logger = logging.getLogger(__name__)


async def run_healthcheck() -> Dict[str, Any]:
    """Run detailed healthcheck for all components."""
    results = {
        "status": "unknown",
        "components": {},
        "errors": [],
    }

    # 1. Check LLM providers
    logger.info("🏥 Running healthcheck...")
    logger.info("  Testing LLM providers...")

    try:
        config_path = Constants.CONFIG_FILE_PATH
        logger.debug(f"  Config path: {config_path}")

        # Load config
        import yaml
        with open(config_path, 'r') as f:
            config = yaml.safe_load(f)

        providers = config.get('llm_providers', {})
        active = config.get('active_provider')

        results["components"]["config"] = {
            "status": "ok",
            "providers": list(providers.keys()),
            "active_provider": active,
        }
        logger.debug(f"    Config OK - {len(providers)} providers found")

    except Exception as e:
        results["components"]["config"] = {"status": "error", "error": str(e)}
        results["errors"].append(f"Config error: {str(e)}")
        logger.error(f"    ✗ Config error: {str(e)}")

    # 2. Test active LLM provider
    logger.info("  Testing active LLM provider...")
    try:
        llm_ops = LLMClientOps()
        llm = llm_ops.llm
        logger.debug(f"    LLM client created: {llm_ops.provider_name}")

        # Test inference
        test_message = "Say 'healthy' in one word."
        response = llm.invoke(test_message)
        response_text = response.content if hasattr(response, 'content') else str(response)

        results["components"]["llm"] = {
            "status": "ok",
            "provider": llm_ops.provider_name,
            "type": llm_ops.provider_config.get('provider_type'),
            "model": llm_ops.provider_config.get('constructor_params', {}).get('model', 'unknown'),
            "test_response": response_text[:50],
        }
        logger.info(f"    ✓ LLM test passed - {llm_ops.provider_name} responding")

    except Exception as e:
        results["components"]["llm"] = {"status": "error", "error": str(e)}
        results["errors"].append(f"LLM error: {str(e)}")
        logger.error(f"    ✗ LLM error: {str(e)}")

    # 3. Check Brave Search MCP tools (optional)
    logger.info("  Checking Brave Search MCP tools...")
    try:
        from src.services.chat_agent.tools import get_tools
        tools = get_tools()
        if tools:
            tools_list = [getattr(t, 'name', getattr(t, '__name__', str(t))) for t in tools]
            results["components"]["mcp_tools"] = {
                "status": "ok",
                "tools": tools_list,
                "count": len(tools),
            }
            logger.info(f"    ✓ MCP tools loaded: {len(tools)} tools")
        else:
            results["components"]["mcp_tools"] = {
                "status": "skipped",
                "reason": "MCP tools not loaded",
            }
            logger.debug(f"    MCP tools not available (optional)")
    except Exception as e:
        results["components"]["mcp_tools"] = {
            "status": "error",
            "error": str(e),
        }
        logger.warning(f"    ⚠️  MCP tools error (optional): {str(e)}")

    # 4. Check Phoenix (optional)
    logger.info("  Checking Phoenix observability...")
    try:
        if Constants.ENABLE_PHOENIX:
            results["components"]["phoenix"] = {
                "status": "ok",
                "endpoint": Constants.PHOENIX_COLLECTOR_ENDPOINT,
                "enabled": True,
            }
            logger.info(f"    ✓ Phoenix enabled: {Constants.PHOENIX_COLLECTOR_ENDPOINT}")
        else:
            results["components"]["phoenix"] = {
                "status": "disabled",
                "enabled": False,
            }
            logger.debug(f"    Phoenix disabled (production mode)")
    except Exception as e:
        results["components"]["phoenix"] = {"status": "error", "error": str(e)}
        logger.warning(f"    ⚠️  Phoenix error (optional): {str(e)}")

    # 5. Determine overall status
    critical_errors = [e for e in results["errors"] if "LLM error" in e or "Config error" in e]
    if critical_errors:
        results["status"] = "unhealthy"
        logger.error(f"✗ Healthcheck FAILED - critical errors present")
    else:
        results["status"] = "healthy"
        logger.info(f"✓ Healthcheck PASSED - all critical components operational")

    logger.info("=" * 60)

    return results
