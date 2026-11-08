from fastapi import APIRouter, Depends

from lib.audit import audit
from lib.db import db, transaction
from lib.tenancy import manage_business
from lib.security import get_current_user
from models.auth import Organization, OrgUpdate
from routers.auth import org_out

router = APIRouter(prefix="/organization", tags=["organization"])


@router.get("", response_model=Organization)
async def get_org(user: dict = Depends(get_current_user)):
    org = await db.organizations.find_one({"id": user["org_id"]}, {"_id": 0})
    return org_out(org)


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
