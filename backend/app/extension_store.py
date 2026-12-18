import json
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi import HTTPException

from .policy_store import database

INSPECTION_SECONDS = 15
INSPECTION_WINDOW = 15 * 60
DEMO_TZ = timezone(timedelta(hours=3))


def initialize():
    with database() as connection:
        connection.executescript("""
            CREATE TABLE IF NOT EXISTS extension_events (
                store TEXT NOT NULL, signal TEXT NOT NULL, count INTEGER NOT NULL,
                PRIMARY KEY (store, signal)
            );
            CREATE TABLE IF NOT EXISTS extension_inspections (
                id TEXT PRIMARY KEY, checkout_id TEXT NOT NULL, started REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS extension_policies (
                checkout_id TEXT PRIMARY KEY, input TEXT NOT NULL, policy TEXT NOT NULL
            );
        """)


def count_signals(store, *signals, connection=None):
    if connection is None:
        with database(write=True) as connection:
            count_signals(store, *signals, connection=connection)
        return
    connection.executemany("""
        INSERT INTO extension_events VALUES (?, ?, 1)
        ON CONFLICT(store, signal) DO UPDATE SET count = count + 1
    """, [(store, signal) for signal in signals])


def statistics():
    with database() as connection:
        rows = connection.execute("SELECT store, signal, count FROM extension_events ORDER BY store, signal")
        return [dict(row) for row in rows]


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
        if data.store:
            count_signals(data.store, "issued", "instant" if data.instant_activation else "standard",
                          *(f"purchased_{risk}" for risk in data.selected_risks), connection=connection)
        return policy
