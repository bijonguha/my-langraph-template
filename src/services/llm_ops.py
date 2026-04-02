import os
import logging
from typing import Optional
import yaml
from langchain_openai import ChatOpenAI, AzureChatOpenAI
from langchain_google_genai import ChatGoogleGenerativeAI
from src.constants import Constants

logger = logging.getLogger(__name__)

_loaded_llm_yaml_config = None


def _load_and_validate_llm_config():
    """Load and validate LLM config from YAML file."""
    global _loaded_llm_yaml_config

    if _loaded_llm_yaml_config is not None:
        logger.debug("Using cached LLM config")
        return _loaded_llm_yaml_config

    config_path = Constants.CONFIG_FILE_PATH
    logger.info(f"📋 Loading LLM config from {config_path}")

    with open(config_path, 'r') as f:
        config = yaml.safe_load(f)

    # Validate structure
    if 'llm_providers' not in config:
        raise ValueError(f"Missing 'llm_providers' in {config_path}")

    if 'active_provider' not in config:
        raise ValueError(f"Missing 'active_provider' in {config_path}")

    logger.info(f"✓ LLM config loaded - version: {config.get('version', 'unknown')}")
    logger.info(f"  Active provider: {config['active_provider']}")
    logger.info(f"  Available providers: {', '.join(config['llm_providers'].keys())}")

    _loaded_llm_yaml_config = config
    return config


class LLMClientOps:
    """Factory for creating LLM clients from config."""

    def __init__(self, provider_name: Optional[str] = None):
        """Initialize LLM client by provider name or use active provider."""
        config = _load_and_validate_llm_config()

        if provider_name is None:
            provider_name = config.get('active_provider')
            logger.debug(f"No provider specified, using active provider: {provider_name}")

        if provider_name not in config['llm_providers']:
            raise ValueError(f"Provider '{provider_name}' not found in config")

        self.provider_name = provider_name
        self.provider_config = config['llm_providers'][provider_name]
        self._llm = None

        logger.debug(f"🤖 Initializing LLMClientOps - provider: {provider_name}, type: {self.provider_config.get('provider_type', 'unknown')}")

    def _resolve_env_vars(self) -> dict:
        """Resolve environment variables from config."""
        env_vars = self.provider_config.get('env_vars', {})
        resolved = {}
        for key, env_var_name in env_vars.items():
            value = os.getenv(env_var_name)
            if not value:
                raise ValueError(f"Missing environment variable: {env_var_name}")
            resolved[key] = value
        return resolved

    def _get_llm(self):
        """Lazily instantiate and return the LLM client."""
        if self._llm is not None:
            logger.debug(f"Using cached {self.provider_name} LLM client")
            return self._llm

        provider_type = self.provider_config.get('provider_type')
        constructor_params = self.provider_config.get('constructor_params', {})
        resolved_env = self._resolve_env_vars()

        logger.debug(f"🔧 Instantiating {provider_type} LLM client - {self.provider_name}")
        logger.debug(f"   Model: {constructor_params.get('model', 'N/A')}, Temperature: {constructor_params.get('temperature', 'N/A')}")

        if provider_type == 'openai':
            logger.info(f"✓ Creating OpenAI client - model: {constructor_params.get('model')}")
            self._llm = ChatOpenAI(
                api_key=resolved_env['api_key'],
                **constructor_params
            )

        elif provider_type == 'azure_openai':
            logger.info(f"✓ Creating Azure OpenAI client - deployment: {constructor_params.get('azure_deployment')}")
            self._llm = AzureChatOpenAI(
                api_key=resolved_env['api_key'],
                azure_endpoint=resolved_env['endpoint'],
                api_version=resolved_env['api_version'],
                **constructor_params
            )

        elif provider_type == 'grok':
            # Grok uses OpenAI SDK with custom base_url
            logger.info(f"✓ Creating Grok client - model: {constructor_params.get('model')}")
            self._llm = ChatOpenAI(
                api_key=resolved_env['api_key'],
                base_url="https://api.x.ai/v1",
                **constructor_params
            )

        elif provider_type == 'gemini':
            logger.info(f"✓ Creating Google Gemini client - model: {constructor_params.get('model')}")
            self._llm = ChatGoogleGenerativeAI(
                google_api_key=resolved_env['api_key'],
                **constructor_params
            )

        else:
            raise ValueError(f"Unknown provider type: {provider_type}")

        return self._llm

    @property
    def llm(self):
        """Get the LLM client."""
        return self._get_llm()

    def invoke(self, messages):
        """Invoke the LLM."""
        return self.llm.invoke(messages)

    async def ainvoke(self, messages):
        """Async invoke the LLM."""
        return await self.llm.ainvoke(messages)


def get_llm(provider_name: Optional[str] = None) -> ChatOpenAI:
    """Get LLM client by provider name or active provider."""
    client = LLMClientOps(provider_name)
    return client.llm


def get_active_llm() -> ChatOpenAI:
    """Get the active LLM client from config."""
    client = LLMClientOps()
    return client.llm
