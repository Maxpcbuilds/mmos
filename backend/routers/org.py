from fastapi import APIRouter, Depends

from lib.audit import audit
from lib.db import db
from lib.security import get_current_user
from models.auth import Organization, OrgUpdate
from routers.auth import org_out

router = APIRouter(prefix="/organization", tags=["organization"])


@router.get("", response_model=Organization)
async def get_org(user: dict = Depends(get_current_user)):
    org = await db.organizations.find_one({"id": user["org_id"]}, {"_id": 0})
    return org_out(org)


@router.put("", response_model=Organization)
async def update_org(body: OrgUpdate, user: dict = Depends(get_current_user)):
    data = body.model_dump()
    data["name"] = data["name"].strip()
    await db.organizations.update_one({"id": user["org_id"]}, {"$set": data})
    await audit(user["org_id"], user["id"], "organization.updated", "Business profile saved")
    org = await db.organizations.find_one({"id": user["org_id"]}, {"_id": 0})
    return org_out(org)
