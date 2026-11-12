"""Tenant context is resolved once from a revocable session and live membership."""
from fastapi import Depends, HTTPException
from lib.security import get_current_user


def require_roles(*roles: str):
    async def dependency(user: dict = Depends(get_current_user)):
        if user['role'] not in roles:
            raise HTTPException(403, 'Your role does not allow this action.')
        return user
    return dependency


manage_business = require_roles('owner', 'admin')
manage_customers = require_roles('owner', 'admin', 'staff')
manage_finance = require_roles('owner', 'admin', 'accountant')
read_customers = require_roles('owner', 'admin', 'staff', 'accountant')
manage_billing = require_roles('owner')