"""Every business endpoint that takes a record id (blueprint §9.2: each must answer 404 to another business).

test_unit_phase10.py checks this list against the app's real routes, so adding an endpoint without adding it
here (and to the cross-business test) fails the unit tests.
"""

ID_ROUTES = frozenset({
    ('GET', '/billing/bills/{bill_id}'),
    ('GET', '/customers/{customer_id}'),
    ('PUT', '/customers/{customer_id}'),
    ('DELETE', '/customers/{customer_id}'),
    ('POST', '/customers/{customer_id}/notes'),
    ('DELETE', '/finance/expenses/{expense_id}'),
    ('POST', '/finance/invoices/{invoice_id}/payments'),
    ('PATCH', '/finance/invoices/{invoice_id}/reminder-dates'),
    ('POST', '/finance/invoices/{invoice_id}/reminder-draft'),
    ('POST', '/finance/invoices/{invoice_id}/reminders'),
    ('POST', '/finance/invoices/{invoice_id}/reminders/email'),
    ('PATCH', '/finance/invoices/{invoice_id}/status'),
    ('POST', '/finance/payment-claims/{claim_id}/confirm'),
    ('POST', '/finance/payment-claims/{claim_id}/reject'),
    ('POST', '/notifications/{notification_id}/read'),
    ('DELETE', '/organization/invitations/{invitation_id}'),
    ('DELETE', '/organization/members/{member_id}'),
    ('PATCH', '/organization/members/{member_id}'),
    ('GET', '/support/tickets/{ticket_id}'),
    ('POST', '/support/tickets/{ticket_id}/close'),
    ('POST', '/support/tickets/{ticket_id}/reply'),
})
# Path parameters that are not record ids: the same name in every business, or a public capability token.
NOT_RECORD_IDS = frozenset({'key', 'token'})
