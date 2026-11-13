import json

from fastapi import APIRouter, Depends, Response

from lib import data_export
from lib.audit import audit
from lib.db import db, transaction
from lib.tenancy import manage_business
from lib.security import get_current_user, rate_limit
from models.auth import Organization, OrgUpdate
from routers.auth import org_out

router = APIRouter(prefix="/organization", tags=["organization"])


@router.get("", response_model=Organization)
async def get_org(user: dict = Depends(get_current_user)):
    org = await db.organizations.find_one({"id": user["org_id"]}, {"_id": 0})
    return org_out(org)


@router.get("/export", include_in_schema=False)
async def export_business(user: dict = Depends(manage_business)):
    """Everything this business keeps in MAXIMUMOS, as one JSON file (owners and admins)."""
    await rate_limit(f'export-business:{user["id"]}', 5, 3600)
    data = await data_export.business_export(user['org_id'], user)
    await audit(user['org_id'], user['id'], 'data.exported', 'Downloaded all business data')
    name = f'maximumos-business-data-{data["created_at"][:10]}.json'
    return Response(json.dumps(data, ensure_ascii=False, default=str, indent=1), media_type='application/json; charset=utf-8',
                    headers={'Content-Disposition': f'attachment; filename="{name}"'})


@router.put("", response_model=Organization)
async def update_org(body: OrgUpdate, user: dict = Depends(manage_business)):
    data = body.model_dump()
    data["name"] = data["name"].strip()
    async def save(session):
        await db.organizations.update_one({'id': user['org_id']}, {'$set': data}, session=session)
        await audit(user['org_id'], user['id'], 'organization.updated', 'Business profile saved', session=session)
    await transaction(save)
    org = await db.organizations.find_one({"id": user["org_id"]}, {"_id": 0})
    return org_out(org)
