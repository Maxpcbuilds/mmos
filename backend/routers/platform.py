"""Public platform status: the announcement banner and whether new sign-ups are open (set in the admin console),
and the company details shown on the legal pages."""

from fastapi import APIRouter

from lib import legal, platform_config
from models.admin import LegalOut, PlatformStatusOut

router = APIRouter(prefix='/platform', tags=['platform'])


@router.get('/status', response_model=PlatformStatusOut)
async def status():
    return platform_config.public_status(await platform_config.get())


@router.get('/legal', response_model=LegalOut)
async def legal_details():
    return legal.details()
