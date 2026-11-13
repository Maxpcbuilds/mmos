"""Restore (or just verify) a MAXIMUMOS backup. Run from the repository root with the backend's environment:

    python ops/restore_backup.py --list                       # backups in storage, newest last
    python ops/restore_backup.py --latest --verify-only       # restore drill: download, decrypt, count
    python ops/restore_backup.py --latest                     # restore into a NEW database <DB_NAME>_restore_<date>
    python ops/restore_backup.py --file backup.jsonl.gz.enc --target-db maximumos_restore
    python ops/restore_backup.py --key 2026/11/maximumos-20261114-210000Z.jsonl.gz.enc --target-db <live name> --replace

Needs BACKUP_KEY plus BACKUP_S3_* (or BACKUP_DIR), and MONGO_URL for a real restore (from backend/.env or
the shell). Never writes into a database that already has data unless --replace is given, and --replace
drops each restored collection first. Indexes are re-created by the app on its next start
(lib/db.py ensure_indexes). Sessions are not in backups: everyone signs in again after a restore.
"""

import argparse
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent / 'backend'
sys.path.insert(0, str(BACKEND))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(BACKEND / '.env')
MONGO_URL = os.environ.get('MONGO_URL')
# lib.db builds a (lazy, unused) client at import; verifying a backup needs no database at all.
os.environ.setdefault('MONGO_URL', 'mongodb://localhost:27017')
os.environ.setdefault('DB_NAME', 'maximumos')

from lib import backups  # noqa: E402

BATCH = 500


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--list', action='store_true', help='list backups in storage')
    source.add_argument('--latest', action='store_true', help='use the newest backup in storage')
    source.add_argument('--key', help='a backup key as shown by --list')
    source.add_argument('--file', help='a downloaded backup file')
    parser.add_argument('--verify-only', action='store_true', help='decrypt and count only; no database writes')
    parser.add_argument('--target-db', help='database to restore into (default: a new <DB_NAME>_restore_<date>)')
    parser.add_argument('--replace', action='store_true', help='allow a database that already has data (drops each restored collection)')
    args = parser.parse_args()

    if args.list:
        for key in backups.store().keys():
            print(key)
        return 0

    if args.file:
        sealed = Path(args.file).read_bytes()
        label = args.file
    else:
        target = backups.store()
        keys = target.keys()
        if not keys:
            print('No backups found in storage.')
            return 1
        label = args.key or max(keys, key=lambda k: backups.key_time(k) or datetime.min.replace(tzinfo=timezone.utc))
        print(f'Downloading {label} …')
        sealed = target.get(label)

    archive = backups.open_archive(sealed)
    counted = backups.verify(archive)
    print(f'OK: {label} decrypts and matches its manifest — {counted["documents"]} records in {len(counted["collections"])} collections.')
    for name, count in sorted(counted['collections'].items()):
        print(f'  {name:32} {count}')
    if args.verify_only:
        return 0

    if not MONGO_URL:
        print('Set MONGO_URL (the database to restore into) to restore; --verify-only needs no database.')
        return 2
    from pymongo import MongoClient

    client = MongoClient(MONGO_URL)
    db_name = args.target_db or f'{os.environ.get("DB_NAME", "maximumos")}_restore_{datetime.now(timezone.utc):%Y%m%d_%H%M%S}'
    database = client[db_name]
    existing = [n for n in database.list_collection_names() if n in counted['collections'] and database[n].estimated_document_count()]
    if existing and not args.replace:
        print(f'Refusing: {db_name} already has data in {", ".join(existing)}. Use another --target-db, or --replace if you really mean it.')
        return 2
    if args.replace:
        for name in counted['collections']:
            database[name].drop()
    batch: dict[str, list] = {}
    for name, doc in backups.read_archive(archive):
        batch.setdefault(name, []).append(doc)
        if len(batch[name]) >= BATCH:
            database[name].insert_many(batch.pop(name), ordered=False)
    for name, docs in batch.items():
        if docs:
            database[name].insert_many(docs, ordered=False)
    restored = {name: database[name].count_documents({}) for name in counted['collections']}
    if restored != counted['collections']:
        print('WARNING: restored counts differ from the backup:', {k: (counted['collections'][k], restored.get(k)) for k in counted['collections'] if restored.get(k) != counted['collections'][k]})
        return 3
    print(f'Restored into database "{db_name}". Point DB_NAME at it (or copy collections across) and restart the backend.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
