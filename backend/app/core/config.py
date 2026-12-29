import os
from dataclasses import dataclass
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

@dataclass(frozen=True)
class Settings:
    provider_mode: str = os.getenv("PROVIDER_MODE", "local_mock")
    llm_api_base_url: str = os.getenv("LLM_API_BASE_URL", "https://api.openai.com/v1")
    llm_api_key: str = os.getenv("LLM_API_KEY", "")
    llm_model: str = os.getenv("LLM_MODEL", "gpt-4o-mini")
    db_path: str = os.getenv("DB_PATH", "./data/assessment.db")
    traces_dir: str = os.getenv("TRACES_DIR", "../traces")
    max_input_chars: int = int(os.getenv("MAX_INPUT_CHARS", "4000"))
    max_token_budget: int = int(os.getenv("MAX_TOKEN_BUDGET", "1200"))
    max_steps: int = int(os.getenv("MAX_STEPS", "12"))
    call_timeout_s: float = float(os.getenv("CALL_TIMEOUT_S", "5.0"))
    max_retries: int = int(os.getenv("MAX_RETRIES", "3"))
    cors_origins: str = os.getenv("CORS_ORIGINS", "http://localhost:5173")

settings = Settings()
