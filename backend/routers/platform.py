"""Public platform status: the announcement banner and whether new sign-ups are open (set in the admin console)."""

from fastapi import APIRouter

from lib import platform_config
from models.admin import PlatformStatusOut

router = APIRouter(prefix='/platform', tags=['platform'])


@router.get('/status', response_model=PlatformStatusOut)
async def status():
    return platform_config.public_status(await platform_config.get())
