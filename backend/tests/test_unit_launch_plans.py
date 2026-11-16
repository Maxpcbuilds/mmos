"""Unit tests: the launch checklist compares each Razorpay plan's amount with the price shown. No network."""

import asyncio

from lib import launch
from lib.razorpay import GatewayError


class FakeGateway:
    def __init__(self, amounts: dict):
        self.amounts = amounts
        self.plan_ids = {key: f'plan_{key}' for key in ('starter', 'professional', 'business')}

    async def fetch_plan(self, plan_id: str) -> dict:
        amount = self.amounts[plan_id.removeprefix('plan_')]
        if amount is None:
            raise GatewayError('The id provided does not exist')
        return {'id': plan_id, 'item': {'amount': amount, 'currency': 'INR'}}


def run(amounts: dict, env: dict) -> dict:
    return asyncio.run(launch.plan_amounts(FakeGateway(amounts), env))


def test_plans_without_gst_match_when_there_is_no_gstin():
    item = run({'starter': 29900, 'professional': 59900, 'business': 119900}, {})
    assert item['status'] == 'done'


def test_old_plans_with_gst_are_flagged_when_there_is_no_gstin():
    item = run({'starter': 35282, 'professional': 70682, 'business': 141482}, {})
    assert item['status'] == 'todo'
    assert item['detail'].startswith('Starter charges ₹352.82 but the price is ₹299.00')
    assert '₹299.00, ₹599.00, ₹1,199.00' in item['fix']


def test_plans_with_gst_match_once_registered():
    item = run({'starter': 35282, 'professional': 70682, 'business': 141482}, {'PLATFORM_GSTIN': '33ABCDE1234F1Z5'})
    assert item['status'] == 'done'


def test_a_plan_razorpay_cannot_find_is_reported_not_crashed():
    item = run({'starter': 29900, 'professional': None, 'business': 119900}, {})
    assert item['status'] == 'recommended' and 'Professional' in item['detail']
