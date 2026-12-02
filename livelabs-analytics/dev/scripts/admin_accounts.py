"""Single shared Admin account authentication helpers."""

import hashlib


ITERATIONS = 600_000
MAIN_ADMIN_ID = 'main-admin'


def initialize_accounts(conn):
    """Disable legacy individual accounts and their sessions."""
    conn.execute('DROP TABLE IF EXISTS moderator_sessions')
    conn.execute('DROP TABLE IF EXISTS moderators')


def password_digest(password, salt):
    return hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), ITERATIONS).hex()


def sign_in_account(conn, username):
    row = conn.execute('SELECT username,salt,digest FROM account WHERE id=1 AND username=?', (username,)).fetchone()
    return dict(row) if row else None


def session_identity(conn):
    row = conn.execute('SELECT username FROM account WHERE id=1').fetchone()
    return {'username': row['username'], 'name': row['username'], 'userId': MAIN_ADMIN_ID, 'role': 'admin'} if row else None


def label(value, field):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= 80 or any(ord(c) < 32 for c in value):
        raise ValueError(f'{field} must contain 1–80 characters.')
    return value.strip()
