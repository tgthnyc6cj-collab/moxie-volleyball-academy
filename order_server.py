import json
import os
import re
import sqlite3
import threading
import time
from contextlib import closing
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import unquote, urlsplit
from urllib.request import Request, urlopen
from uuid import UUID

ROOT = Path(__file__).resolve().parent
DATABASE = Path(os.environ.get("MOXIE_ORDER_DB", "/moxie-orders/orders.sqlite3"))
ORIGIN = "https://moxievba.com"
RECIPIENT = "https://formsubmit.co/ajax/CoachJojo@moxievba.com"
JOJO = "CoachJojo@moxievba.com"
RESEND_KEY = os.environ.get("RESEND_API_KEY", "").strip()
RESEND_FROM = os.environ.get("RESEND_FROM_EMAIL")
PRODUCTS = (("Signature Black Tee", 25), ("Sage Green Tee", 32))
SIZES = {"XS", "S", "M", "L", "XL", "XXL"}
TEAMS = {"15 RISE", "17 LEGACY", "Moxie Supporter"}
wake = threading.Event()


def connect():
    return sqlite3.connect(DATABASE, timeout=10)


def initialize():
    if not DATABASE.parent.is_dir():
        raise RuntimeError("Order storage mount is missing")
    with closing(connect()) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS orders (
            id TEXT PRIMARY KEY, payload TEXT NOT NULL, created INTEGER NOT NULL,
            state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
            next_attempt INTEGER NOT NULL DEFAULT 0)""")
        db.execute("UPDATE orders SET state = 'uncertain' WHERE state = 'sending'")
        db.execute("""CREATE TABLE IF NOT EXISTS order_emails (
            order_id TEXT NOT NULL, audience TEXT NOT NULL, queued INTEGER NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0,
            state TEXT NOT NULL DEFAULT 'pending', provider_id TEXT,
            PRIMARY KEY (order_id, audience))""")
        recovery = os.environ.get("MOXIE_RESEND_ORDER")
        if RESEND_KEY and RESEND_FROM and recovery:
            rows = db.execute("SELECT id FROM orders WHERE upper(substr(id, 1, 8)) = ?",
                              (recovery.upper(),)).fetchall()
            if len(rows) == 1:
                db.execute("""INSERT OR IGNORE INTO order_emails (order_id, audience, queued)
                              VALUES (?, 'recovery', ?)""", (rows[0][0], int(time.time())))
                db.execute("""UPDATE order_emails SET state = 'pending', next_attempt = 0
                    WHERE order_id = ? AND audience = 'recovery' AND state = 'failed'
                    AND attempts IN (1, 2)""", (rows[0][0],))
            else:
                print("Recovery order could not be uniquely identified", flush=True)


def order_payload(data):
    if not isinstance(data, dict):
        raise ValueError
    reference = str(UUID(data.get("id", "")))
    def field(key, maximum):
        value = data.get(key)
        if not isinstance(value, str) or len(value) > maximum:
            raise ValueError
        return value.strip()

    name, email, team, notes = (
        field("name", 120), field("email", 254), field("team", 40), field("notes", 1000)
    )
    if not name or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email) or team not in TEAMS:
        raise ValueError
    items = data.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= 12:
        raise ValueError
    lines, seen, total = [], set(), 0
    for item in items:
        if not isinstance(item, dict):
            raise ValueError
        product, size, quantity = item.get("product"), item.get("size"), item.get("quantity")
        if (type(product) is not int or not 0 <= product < len(PRODUCTS)
                or not isinstance(size, str) or size not in SIZES
                or type(quantity) is not int or not 1 <= quantity <= 99
                or (product, size) in seen):
            raise ValueError
        seen.add((product, size))
        title, price = PRODUCTS[product]
        amount = price * quantity
        total += amount
        lines.append(f"{title}, adult {size} × {quantity} = ${amount:.2f}")
    return reference, {
        "name": name, "email": email, "team": team, "notes": notes,
        "confirmation_number": reference.split("-")[0].upper(),
        "order": "\n".join(lines), "total": f"${total:.2f}",
        "_subject": "Moxie Team Shop order request",
        "_template": "table", "_url": f"{ORIGIN}/#team-shop",
    }


def notify(payload, attempt):
    request = Request(RECIPIENT, data=payload.encode(), method="POST", headers={
        "Accept": "application/json", "Content-Type": "application/json",
        "Origin": ORIGIN, "Referer": f"{ORIGIN}/",
    })
    try:
        with urlopen(request, timeout=30) as response:
            result = json.load(response)
        return "sent" if result.get("success") in (True, "true") else "uncertain"
    except HTTPError as error:
        if error.code == 429 and attempt < 5:
            return "pending"
        return "uncertain"
    except (OSError, ValueError, AttributeError):
        return "uncertain"


def process_notification():
    with closing(connect()) as db, db:
        row = db.execute("""SELECT id, payload, attempts FROM orders
            WHERE state = 'pending' AND next_attempt <= ? ORDER BY created LIMIT 1""",
            (int(time.time()),)).fetchone()
        if row is None:
            return False
        reference, payload, attempts = row
        db.execute("UPDATE orders SET state = 'sending', attempts = attempts + 1 WHERE id = ?", (reference,))
    state = notify(payload, attempts + 1)
    with closing(connect()) as db, db:
        db.execute("UPDATE orders SET state = ?, next_attempt = ? WHERE id = ?",
                   (state, int(time.time()) + 60 * 2 ** attempts, reference))
    if state == "uncertain":
        print(f"Order {reference.split('-')[0].upper()}: check FormSubmit delivery in Coach JoJo’s inbox", flush=True)
    return True


def send_order_email(reference, audience, payload):
    confirmation = payload["confirmation_number"]
    customer = audience == "customer"
    summary = f"{payload['order']}\nTotal: {payload['total']}"
    if customer:
        subject = f"Moxie order confirmation #{confirmation}"
        body = (f"Hi {payload['name']},\n\nWe received your Moxie Team Shop order request.\n\n"
                f"{summary}\n\nCoach JoJo will follow up about your order. No payment was taken online.")
    else:
        prefix = "Recovered order" if audience == "recovery" else "New order request"
        subject = f"Moxie Team Shop: {prefix} #{confirmation}"
        body = (f"Order #{confirmation}\nName: {payload['name']}\nEmail: {payload['email']}\n"
                f"Team: {payload['team']}\n\n{summary}\n\nAdditional requests: {payload['notes']}")
    message = {"from": RESEND_FROM, "to": [payload["email"] if customer else JOJO],
               "reply_to": JOJO if customer else payload["email"], "subject": subject, "text": body}
    request = Request("https://api.resend.com/emails", data=json.dumps(message).encode(),
                      method="POST", headers={
                          "Authorization": f"Bearer {RESEND_KEY}",
                          "Content-Type": "application/json",
                          "User-Agent": "MoxieTeamShop/1.0",
                          "Idempotency-Key": f"moxie-order/{reference}/{audience}",
                      })
    try:
        with urlopen(request, timeout=20) as response:
            result = json.load(response)
        return ("accepted", result["id"]) if result.get("id") else ("retry", None)
    except HTTPError as error:
        print(f"Order {confirmation}: Resend rejected {audience} request (HTTP {error.code})", flush=True)
        return ("retry" if error.code in (408, 429) or error.code >= 500 else "failed", None)
    except (OSError, ValueError, AttributeError):
        return "retry", None


def process_order_email():
    if not RESEND_KEY or not RESEND_FROM:
        return False
    now = int(time.time())
    with closing(connect()) as db, db:
        row = db.execute("""SELECT e.order_id, e.audience, e.queued, e.attempts, o.payload
            FROM order_emails e JOIN orders o ON o.id = e.order_id
            WHERE e.state = 'pending' AND e.next_attempt <= ? ORDER BY e.queued LIMIT 1""",
            (now,)).fetchone()
        if row is None:
            return False
        reference, audience, queued, attempts, encoded = row
        if now - queued >= 23 * 60 * 60 and attempts:
            state, provider_id = "failed", None
        else:
            state, provider_id = send_order_email(reference, audience, json.loads(encoded))
        delay = 60 * 2 ** min(attempts, 5)
        db.execute("""UPDATE order_emails SET state = ?, provider_id = ?, attempts = attempts + 1,
            next_attempt = ? WHERE order_id = ? AND audience = ?""",
            ("pending" if state == "retry" else state, provider_id, now + delay, reference, audience))
    if state != "retry":
        print(f"Order {reference[:8].upper()}: {audience} email {state}", flush=True)
    return True


def notification_worker():
    while True:
        try:
            if process_order_email() or (not (RESEND_KEY and RESEND_FROM) and process_notification()):
                continue
        except sqlite3.Error:
            print("Order notification worker encountered a storage error", flush=True)
        wake.wait(5)
        wake.clear()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def send_head(self):
        path = unquote(urlsplit(self.path).path)
        if any(part.startswith(".") for part in path.split("/") if part) or path.endswith(
            (".py", ".sqlite3", "/Dockerfile")
        ):
            self.send_error(404)
            return None
        return super().send_head()

    def list_directory(self, path):
        self.send_error(404)
        return None

    def reply(self, status, body):
        encoded = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def do_POST(self):
        if self.path != "/api/shop/orders":
            return self.reply(404, {"error": "Route not found"})
        if self.headers.get("Origin") not in {ORIGIN, "https://www.moxievba.com"}:
            return self.reply(403, {"error": "Invalid order origin"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if self.headers.get_content_type() != "application/json" or not 0 < length <= 8192:
                raise ValueError
            data = json.loads(self.rfile.read(length))
            reference, payload = order_payload(data)
        except (ValueError, TypeError, AttributeError):
            return self.reply(400, {"error": "Check the order details and try again."})

        encoded = json.dumps(payload)
        try:
            with closing(connect()) as db, db:
                now = int(time.time())
                use_resend = bool(RESEND_KEY and RESEND_FROM)
                inserted = db.execute("INSERT OR IGNORE INTO orders (id, payload, created, state) VALUES (?, ?, ?, ?)",
                                      (reference, encoded, now, "resend" if use_resend else "pending")).rowcount
                if inserted and use_resend:
                    db.executemany("INSERT INTO order_emails (order_id, audience, queued) VALUES (?, ?, ?)",
                                   [(reference, audience, now) for audience in ("coach", "customer")])
                saved, = db.execute("SELECT payload FROM orders WHERE id = ?", (reference,)).fetchone()
                if saved != encoded:
                    return self.reply(409, {"error": "This request was already used for another order."})
        except sqlite3.Error:
            return self.reply(503, {"error": "Order storage is temporarily unavailable."})
        wake.set()
        return self.reply(200, {"confirmation": payload["confirmation_number"]})


if __name__ == "__main__":
    initialize()
    threading.Thread(target=notification_worker, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()
