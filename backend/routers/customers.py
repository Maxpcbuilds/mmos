"""Customers — every query is scoped by the signed-in user's org_id (from the DB, never the client)."""

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Response

from lib.audit import audit
from lib.dates import today_iso
from lib.db import db
from lib.security import get_current_user
from models.customer import CustomerIn, CustomerOut, NoteIn

router = APIRouter(prefix="/customers", tags=["customers"])
PROJ = {"_id": 0, "org_id": 0}


def _payload(body: CustomerIn) -> dict:
    d = body.model_dump()
    d["next_follow_up"] = body.next_follow_up.isoformat() if body.next_follow_up else None
    for k in ("name", "contact_person", "city", "source"):
        d[k] = d[k].strip()
    d["email"] = d["email"].lower()
    return d


async def _get_owned(customer_id: str, org_id: str) -> dict:
    doc = await db.customers.find_one({"id": customer_id, "org_id": org_id}, PROJ)
    if not doc:
        raise HTTPException(status_code=404, detail="Customer not found")
    return doc


@router.get("", response_model=list[CustomerOut])
async def list_customers(user: dict = Depends(get_current_user)):
    return await db.customers.find({"org_id": user["org_id"]}, PROJ).sort("created_at", -1).to_list(2000)


@router.post("", response_model=CustomerOut, status_code=201)
async def create_customer(body: CustomerIn, user: dict = Depends(get_current_user)):
    now = datetime.now(timezone.utc).isoformat()
    doc = {"id": str(uuid.uuid4()), "org_id": user["org_id"], **_payload(body), "notes": [], "created_at": now, "updated_at": now}
    await db.customers.insert_one(dict(doc))
    await audit(user["org_id"], user["id"], "customer.created", doc["name"])
    doc.pop("org_id")
    return doc


@router.get("/{customer_id}", response_model=CustomerOut)
async def get_customer(customer_id: str, user: dict = Depends(get_current_user)):
    return await _get_owned(customer_id, user["org_id"])


@router.put("/{customer_id}", response_model=CustomerOut)
async def update_customer(customer_id: str, body: CustomerIn, user: dict = Depends(get_current_user)):
    await _get_owned(customer_id, user["org_id"])
    await db.customers.update_one(
        {"id": customer_id, "org_id": user["org_id"]},
        {"$set": {**_payload(body), "updated_at": datetime.now(timezone.utc).isoformat()}},
    )
    await audit(user["org_id"], user["id"], "customer.updated", body.name)
    return await _get_owned(customer_id, user["org_id"])


@router.delete("/{customer_id}", status_code=204)
async def delete_customer(customer_id: str, user: dict = Depends(get_current_user)):
    doc = await _get_owned(customer_id, user["org_id"])
    await db.customers.delete_one({"id": customer_id, "org_id": user["org_id"]})
    await audit(user["org_id"], user["id"], "customer.deleted", doc["name"])
    return Response(status_code=204)


@router.post("/{customer_id}/notes", response_model=CustomerOut, status_code=201)
async def add_note(customer_id: str, body: NoteIn, user: dict = Depends(get_current_user)):
    await _get_owned(customer_id, user["org_id"])
    note = {"id": str(uuid.uuid4()), "date": today_iso("Asia/Kolkata"), "type": body.type, "note": body.note.strip()}
    await db.customers.update_one(
        {"id": customer_id, "org_id": user["org_id"]},
        {"$push": {"notes": {"$each": [note], "$position": 0}}, "$set": {"updated_at": datetime.now(timezone.utc).isoformat()}},
    )
    return await _get_owned(customer_id, user["org_id"])
