from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .api.routes import router
from .core.config import settings
from .db.database import init_db

@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield

cors_origins = [origin.strip() for origin in settings.cors_origins.split(",") if origin.strip()]

app = FastAPI(title="Topic 6 — Create and Validate User Prompts", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=cors_origins, allow_methods=["*"], allow_headers=["*"])
app.include_router(router)
