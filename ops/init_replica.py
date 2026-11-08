"""Idempotent local-only replica-set initialization; does not delete data."""
import sys
import time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from lib.db import mongo_url
from pymongo import MongoClient
from pymongo.errors import OperationFailure, PyMongoError

c = MongoClient(mongo_url, directConnection=True, serverSelectionTimeoutMS=3000)
for _ in range(30):
    try:
        c.admin.command('ping')
        break
    except PyMongoError:
        time.sleep(1)
try:
    c.admin.command('replSetGetStatus')
except OperationFailure as exc:
    if exc.code != 94:
        raise
    host, port = c.address
    c.admin.command('replSetInitiate', {'_id': 'maximumos-dev', 'members': [{'_id': 0, 'host': f'{host}:{port}'}]})
for _ in range(40):
    if c.admin.command('hello').get('isWritablePrimary'):
        print('Replica set writable; existing data retained.')
        break
    time.sleep(1)
else:
    raise RuntimeError('Replica set did not elect a primary')