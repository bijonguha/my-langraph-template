import os
from enum import Enum


class Environment(Enum):
    LOCAL = "LOCAL"
    DEV = "DEV"
    PROD = "PROD"


class ConstantsBase:
    APP_ENV = Environment(os.getenv("APP_ENV", "LOCAL"))
    LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO")
    PHOENIX_COLLECTOR_ENDPOINT = os.getenv("PHOENIX_COLLECTOR_ENDPOINT", "http://localhost:6006/v1/traces")
    ENABLE_PHOENIX = os.getenv("ENABLE_PHOENIX", "true").lower() != "false"
    PHOENIX_PROJECT = "hook-gen"
    RECURSION_LIMIT = 8
    MAX_HISTORY_MESSAGES = 5


class ConstantsDev(ConstantsBase):
    CONFIG_FILE_PATH = "src/configs/app.dev.yaml"


class ConstantsProd(ConstantsBase):
    CONFIG_FILE_PATH = "src/configs/app.prod.yaml"


def get_constants():
    """Return appropriate constants based on APP_ENV"""
    app_env = os.getenv("APP_ENV", "LOCAL")
    if app_env == Environment.PROD.value:
        return ConstantsProd()
    return ConstantsDev()


Constants = get_constants()
