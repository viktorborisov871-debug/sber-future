import json
import sqlite3
from contextlib import contextmanager
from hashlib import sha256
from os import environ
from pathlib import Path
from secrets import token_urlsafe

from fastapi import HTTPException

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
            CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS orders (
                owner TEXT REFERENCES sessions(id), id TEXT, input TEXT, receipt TEXT,
                PRIMARY KEY (owner, id)
            );
            CREATE TABLE IF NOT EXISTS policies (
                id TEXT PRIMARY KEY, owner TEXT REFERENCES sessions(id),
                remaining INTEGER NOT NULL CHECK (remaining >= 0), data TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS policies_owner ON policies(owner);
            CREATE TABLE IF NOT EXISTS claims (
                policy TEXT REFERENCES policies(id), id TEXT, input TEXT, result TEXT,
                PRIMARY KEY (policy, id)
            );
        """)


def owner_id(token):
    if not token:
        return None
    owner = sha256(token.encode()).hexdigest()
    with database() as connection:
        return owner if connection.execute("SELECT id FROM sessions WHERE id = ?", (owner,)).fetchone() else None


def new_session():
    token = token_urlsafe(32)
    owner = sha256(token.encode()).hexdigest()
    with database(write=True) as connection:
        connection.execute("INSERT INTO sessions VALUES (?)", (owner,))
    return token, owner


def policy_data(row):
    return {**json.loads(row["data"]), "remaining": row["remaining"]}


def cabinet(owner):
    with database() as connection:
        connection.execute("BEGIN")
        policies = connection.execute("SELECT * FROM policies WHERE owner = ? ORDER BY rowid", (owner,))
        claims = connection.execute("""
            SELECT claims.result FROM claims JOIN policies ON policies.id = claims.policy
            WHERE policies.owner = ? ORDER BY claims.rowid
        """, (owner,))
        return {"policies": [policy_data(row) for row in policies],
                "claims": [json.loads(row["result"]) for row in claims]}


def previous_result(row, submitted, column):
    if row["input"] != submitted:
        raise HTTPException(409, detail={"code": "request_id_reused"})
    return json.loads(row[column])


def save_order(owner, order_id, submitted, receipt, policies):
    with database(write=True) as connection:
        existing = connection.execute("SELECT * FROM orders WHERE owner = ? AND id = ?", (owner, order_id)).fetchone()
        if existing:
            return previous_result(existing, submitted, "receipt")
        connection.execute("INSERT INTO orders VALUES (?, ?, ?, ?)", (owner, order_id, submitted, json.dumps(receipt)))
        connection.executemany("INSERT INTO policies VALUES (?, ?, ?, ?)", [
            (policy["id"], owner, policy["remaining"], json.dumps(policy)) for policy in policies
        ])
    return receipt


def owned_policy(connection, owner, policy_id):
    row = connection.execute("SELECT * FROM policies WHERE owner = ? AND id = ?", (owner, policy_id)).fetchone()
    if row is None:
        raise HTTPException(404, detail={"code": "policy_not_found"})
    return row


def existing_claim(connection, policy_id, claim_id, submitted):
    row = connection.execute("SELECT * FROM claims WHERE policy = ? AND id = ?", (policy_id, claim_id)).fetchone()
    return previous_result(row, submitted, "result") if row else None


def claim_context(owner, policy_id, claim_id, submitted):
    with database() as connection:
        policy = policy_data(owned_policy(connection, owner, policy_id))
        existing = existing_claim(connection, policy_id, claim_id, submitted)
        return policy, existing


def save_claim(owner, policy_id, claim_id, submitted, original_limit, result):
    with database(write=True) as connection:
        policy = owned_policy(connection, owner, policy_id)
        existing = existing_claim(connection, policy_id, claim_id, submitted)
        if existing is not None:
            return existing
        if policy["remaining"] != original_limit:
            raise HTTPException(409, detail={"code": "policy_limit_changed"})
        payout = result["payout"] or 0
        connection.execute("UPDATE policies SET remaining = remaining - ? WHERE id = ?", (payout, policy_id))
        connection.execute("INSERT INTO claims VALUES (?, ?, ?, ?)", (policy_id, claim_id, submitted, json.dumps(result)))
    return result
