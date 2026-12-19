import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from os import environ
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException

INSPECTION_SECONDS = 15
INSPECTION_WINDOW = 15 * 60
DEMO_TZ = timezone(timedelta(hours=3))
DATABASE = Path(__file__).resolve().parents[1] / "policies.sqlite3"


@contextmanager
def database(*, write=False):
    connection = sqlite3.connect(environ.get("SBER_POLICY_DB", DATABASE))
    connection.row_factory = sqlite3.Row
    try:
        connection.execute("PRAGMA foreign_keys = ON")
        if write:
            connection.execute("BEGIN IMMEDIATE")
        with connection:
            yield connection
    finally:
        connection.close()


def initialize():
    with database() as connection:
        connection.executescript("""
            CREATE TABLE IF NOT EXISTS extension_inspections (
                id TEXT PRIMARY KEY, checkout_id TEXT NOT NULL, started REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS extension_policies (
                checkout_id TEXT PRIMARY KEY, input TEXT NOT NULL, policy TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS extension_claims (
                fingerprint TEXT PRIMARY KEY,
                checkout_id TEXT NOT NULL REFERENCES extension_policies(checkout_id),
                submitted_at TEXT NOT NULL, application TEXT NOT NULL, result TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS claims_by_checkout ON extension_claims(checkout_id);
        """)


def remaining_limit(db, checkout_id, price):
    # Include existing approvals without migrating or rewriting old receipts.
    rows = db.execute("""
        SELECT json_extract(result, '$.reimbursement') AS amount
        FROM extension_claims WHERE checkout_id = ? AND json_extract(result, '$.status') = 'approved'
    """, (checkout_id,))
    spent = sum(Decimal(str(row["amount"])) for row in rows)
    return max(Decimal(0), Decimal(str(price)) - spent)


def begin_inspection(checkout_id):
    now = datetime.now(DEMO_TZ).timestamp()
    inspection_id = str(uuid4())
    with database(write=True) as connection:
        connection.execute("DELETE FROM extension_inspections WHERE started < ?", (now - INSPECTION_WINDOW,))
        connection.execute("INSERT INTO extension_inspections VALUES (?, ?, ?)",
                           (inspection_id, checkout_id, now))
    return {"inspection_id": inspection_id, "duration_seconds": INSPECTION_SECONDS}


def issue(data):
    now = datetime.now(DEMO_TZ)
    checkout_id = str(data.checkout_id)
    with database(write=True) as connection:
        previous = connection.execute("SELECT input, policy FROM extension_policies WHERE checkout_id = ?",
                                      (checkout_id,)).fetchone()
        submitted = data.model_dump_json()
        if previous:
            if previous["input"] != submitted:
                raise HTTPException(409, "Данные оформления изменились. Откройте окно покупки заново.")
            return json.loads(previous["policy"])
        if data.instant_activation:
            inspection = connection.execute("""
                SELECT started FROM extension_inspections WHERE id = ? AND checkout_id = ?
            """, (str(data.inspection_id), checkout_id)).fetchone()
            elapsed = now.timestamp() - inspection["started"] if inspection else -1
            if not INSPECTION_SECONDS <= elapsed <= INSPECTION_WINDOW:
                raise HTTPException(409, "Завершите 15-секундный демоосмотр или оформите с ожиданием 14 дней.")
            connection.execute("DELETE FROM extension_inspections WHERE checkout_id = ?", (checkout_id,))
        starts = now.date() + timedelta(days=0 if data.instant_activation else 14)
        policy = data.model_dump(mode="json", exclude={"checkout_id", "inspection_id"})
        policy.update(number=f"SBER-DEMO-{uuid4().hex[:12].upper()}", starts=starts.isoformat(),
                      ends=(starts + timedelta(days=365)).isoformat())
        connection.execute("INSERT INTO extension_policies VALUES (?, ?, ?)",
                           (checkout_id, submitted, json.dumps(policy)))
        return policy
