"""Append-only audit log, scoped by org_id. Never store passwords, tokens or full request bodies."""

import uuid
from datetime import datetime, timezone

from lib.db import db


async def audit(org_id: str, user_id: str | None, action: str, detail: str = "", *, session=None) -> None:
    await db.audit_logs.insert_one({
        "id": str(uuid.uuid4()), "org_id": org_id, "user_id": user_id, "action": action,
        "detail": detail[:200], "at": datetime.now(timezone.utc).isoformat(),
    }, session=session)
