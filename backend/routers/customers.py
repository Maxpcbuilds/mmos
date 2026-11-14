"""Customers — every query is scoped by the signed-in user's org_id (from the DB, never the client)."""

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Response

from lib.audit import audit
from lib import entitlements, notify
from lib.dates import today_iso
from lib.db import LIST_LIMIT, db, transaction
from lib.security import get_current_user
from lib.tenancy import manage_customers, read_customers
from models.customer import CustomerIn, CustomerOut, NoteIn

router = APIRouter(prefix="/customers", tags=["customers"])
PROJ = {"_id": 0, "org_id": 0}


def _payload(body: CustomerIn) -> dict:
    d = body.model_dump()
    d["next_follow_up"] = body.next_follow_up.isoformat() if body.next_follow_up else None
    for k in ("name", "contact_person", "city", "source"):
        d[k] = d[k].strip()
    d["email"] = d["email"].lower()
    if body.whatsapp_ok is None:
        d.pop("whatsapp_ok")  # clients that don't show the WhatsApp choice never change it
    elif body.whatsapp_ok:
        d["whatsapp_opted_out_at"] = None  # the customer agreed again after replying STOP
    return d


async def _get_owned(customer_id: str, org_id: str) -> dict:
    doc = await db.customers.find_one({"id": customer_id, "org_id": org_id}, PROJ)
    if not doc:
        raise HTTPException(status_code=404, detail="Customer not found")
    return doc


@router.get("", response_model=list[CustomerOut])
async def list_customers(user: dict = Depends(read_customers)):
    return await db.customers.find({"org_id": user["org_id"]}, PROJ).sort("created_at", -1).to_list(LIST_LIMIT)


@router.post("", response_model=CustomerOut, status_code=201)
async def create_customer(body: CustomerIn, user: dict = Depends(manage_customers)):
    now = datetime.now(timezone.utc).isoformat()
    doc = {"id": str(uuid.uuid4()), "org_id": user["org_id"], "whatsapp_ok": False, **_payload(body), "notes": [], "created_at": now, "updated_at": now}
    async def create(session):
        await entitlements.ensure_room(user["org_id"], "customers", session=session)
        await db.customers.insert_one(dict(doc), session=session)
        await audit(user["org_id"], user["id"], "customer.created", doc["name"], session=session)
        if doc["whatsapp_ok"]:  # who recorded the customer's WhatsApp agreement, and when
            await audit(user["org_id"], user["id"], "customer.whatsapp_agreed", doc["name"], session=session)
    await transaction(create)
    if doc["segment"] == "lead":
        source = f' · via {doc["source"]}' if doc.get("source") else ''
        await notify.safe_notify_members(user["org_id"], "leads", "New lead", f'{doc["name"]}{source}', f'/app/customers?customer={doc["id"]}', exclude_user_id=user["id"])
    doc.pop("org_id")
    return doc


@router.get("/{customer_id}", response_model=CustomerOut)
async def get_customer(customer_id: str, user: dict = Depends(manage_customers)):
    return await _get_owned(customer_id, user["org_id"])


@router.put("/{customer_id}", response_model=CustomerOut)
async def update_customer(customer_id: str, body: CustomerIn, user: dict = Depends(manage_customers)):
    async def save(session):
        before = await db.customers.find_one({"id": customer_id, "org_id": user["org_id"]}, {"_id": 0, "whatsapp_ok": 1}, session=session) or {}
        result = await db.customers.update_one(
            {"id": customer_id, "org_id": user["org_id"]},
            {"$set": {**_payload(body), "updated_at": datetime.now(timezone.utc).isoformat()}},
            session=session,
        )
        if not result.matched_count:
            raise HTTPException(status_code=404, detail="Customer not found")
        await audit(user["org_id"], user["id"], "customer.updated", body.name, session=session)
        if body.whatsapp_ok is not None and body.whatsapp_ok != bool(before.get("whatsapp_ok")):
            action = "customer.whatsapp_agreed" if body.whatsapp_ok else "customer.whatsapp_off"
            await audit(user["org_id"], user["id"], action, body.name, session=session)
    await transaction(save)
    return await _get_owned(customer_id, user["org_id"])


@router.delete("/{customer_id}", status_code=204)
async def delete_customer(customer_id: str, user: dict = Depends(manage_customers)):
    async def remove(session):
        doc = await db.customers.find_one({"id": customer_id, "org_id": user["org_id"]}, session=session)
        if not doc:
            raise HTTPException(status_code=404, detail="Customer not found")
        await db.customers.delete_one({"id": customer_id, "org_id": user["org_id"]}, session=session)
        await audit(user["org_id"], user["id"], "customer.deleted", doc["name"], session=session)
    await transaction(remove)
    return Response(status_code=204)


@router.post("/{customer_id}/notes", response_model=CustomerOut, status_code=201)
async def add_note(customer_id: str, body: NoteIn, user: dict = Depends(manage_customers)):
    note = {"id": str(uuid.uuid4()), "date": today_iso("Asia/Kolkata"), "type": body.type, "note": body.note.strip()}
    async def append(session):
        result = await db.customers.update_one(
            {"id": customer_id, "org_id": user["org_id"]},
            {"$push": {"notes": {"$each": [note], "$position": 0}}, "$set": {"updated_at": datetime.now(timezone.utc).isoformat()}},
            session=session,
        )
        if not result.matched_count:
            raise HTTPException(status_code=404, detail="Customer not found")
        await audit(user["org_id"], user["id"], "customer.note_added", body.type, session=session)
    await transaction(append)
    return await _get_owned(customer_id, user["org_id"])
