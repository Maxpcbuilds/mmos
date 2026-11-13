import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI, APIRouter, Request
from fastapi.responses import JSONResponse
from pymongo.errors import PyMongoError, DuplicateKeyError
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
import os
import logging
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List
import uuid
from datetime import datetime


ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# MongoDB connection
from lib.db import client, db, initialize_database
from lib import admin_auth, scheduler
from lib.http_security import public_origin, security_headers
from models.auth import RootOut


# Startup runs before the yield, shutdown after it. Add your own setup/teardown here.
@asynccontextmanager
async def lifespan(app: FastAPI):
    public_origin()
    await initialize_database()
    await admin_auth.bootstrap_from_env()
    jobs = scheduler.start()  # automations + email delivery, once a minute
    yield
    if jobs:
        jobs.cancel()
    client.close()


# API documentation is intentionally disabled on the public application surface.
# Internal operations use the checked-in API contract and authenticated test tooling.
app = FastAPI(lifespan=lifespan, docs_url=None, openapi_url=None, redoc_url=None)
app.middleware('http')(security_headers)

# Create a router with the /api prefix
api_router = APIRouter(prefix="/api")


# No public writable skeleton collections.
@api_router.get('/', response_model=RootOut)
async def root():
    return RootOut(message='MAXIMUMOS API', version='v1')

from routers import auth as auth_routes, customers as customer_routes, finance as finance_routes, org as org_routes  # noqa: E402
from routers import analytics as analytics_routes, assistant as assistant_routes, billing as billing_routes, memberships, reminders as reminder_routes  # noqa: E402
from routers import automations as automation_routes, notifications as notification_routes  # noqa: E402
from routers import pay as pay_routes, payment_settings as payment_settings_routes, reports as report_routes  # noqa: E402
from routers import platform as platform_routes, support as support_routes  # noqa: E402
from routers import admin as admin_routes, admin_auth as admin_auth_routes, admin_support as admin_support_routes  # noqa: E402

for router in (auth_routes.router, org_routes.router, customer_routes.router, finance_routes.router, reminder_routes.router, analytics_routes.router, assistant_routes.router, billing_routes.router, automation_routes.router, notification_routes.router, pay_routes.router, payment_settings_routes.router, report_routes.router, platform_routes.router, support_routes.router, memberships.router):
    api_router.include_router(router, prefix='/v1')
    api_router.include_router(router, include_in_schema=False)  # compatibility aliases; same protection

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=list({public_origin(), *(s.strip() for s in os.environ.get('CORS_ORIGINS', '').split(',') if s.strip() and s.strip() != '*')}),
    allow_methods=["*"],
    allow_headers=["*"],
)

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)


@app.exception_handler(PyMongoError)
async def database_error(request: Request, exc: PyMongoError):
    logger.error('Database operation failed: %s', type(exc).__name__)
    if isinstance(exc, DuplicateKeyError):
        return JSONResponse({'detail': 'This record already exists.'}, status_code=409)
    return JSONResponse({'detail': 'Database temporarily unavailable. Please try again.'}, status_code=503)


app.include_router(api_router)

# Admin console API: its own prefix, never under /api/v1 and never aliased (lib/admin_auth.py).
admin_router = APIRouter(prefix='/api/admin')
for router in (admin_auth_routes.router, admin_support_routes.router, admin_routes.router):
    admin_router.include_router(router)
app.include_router(admin_router)
