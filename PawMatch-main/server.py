import json
import hashlib
import hmac
import os
import re
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse


ROOT = Path(__file__).resolve().parent


def load_env_file():
    env_path = ROOT / ".env"
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value


load_env_file()

DB_PATH = Path(os.environ.get("PAWMATCH_DB", "/data/pawmatch.sqlite"))
ADMIN_KEY = os.environ.get("PAWMATCH_ADMIN_KEY", "")
COOKIE_SECURE = os.environ.get("PAWMATCH_COOKIE_SECURE", "false").lower() == "true"
SESSION_COOKIE = "pawmatch_session"

# Admin pages are only served to signed-in admins.
ADMIN_PAGES = {"/admin-dashboard.html", "/admit.html", "/manage-pets.html", "/applications.html", "/reports.html"}
APPLICATION_STATUSES = ("Received", "Under Review", "Approved", "Rejected")
PET_STATUSES = ("Available", "Adopted")
PET_FIELDS = ("name", "species", "breed", "age", "ageLabel", "sex", "size",
              "temperament", "tag", "image", "summary", "story")


def clean_pet(data):
    """Validate pet JSON from the admin pages or the API. Returns (pet, error)."""
    if any(not str(data.get(field, "")).strip() for field in PET_FIELDS):
        return None, "All pet fields are required."
    if data["species"] not in ("Dog", "Cat"):
        return None, "Species must be Dog or Cat."
    try:
        age = float(data["age"])
    except (TypeError, ValueError):
        return None, "Age must be a number."
    if not 0 <= age <= 40:
        return None, "Age must be between 0 and 40 years."
    image = str(data["image"]).strip()
    if not re.fullmatch(r"(https?://|pictures/)[^\s\"'<>]+", image):
        return None, "Image must be an http(s) link or a path inside the pictures folder."
    status = data.get("status", "Available")
    if status not in PET_STATUSES:
        return None, "Status must be Available or Adopted."
    pet = {field: str(data[field]).strip() for field in PET_FIELDS}
    pet["age"] = age
    pet["image"] = image
    pet["status"] = status
    return pet, None


def connect():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def hash_password(password):
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt,
                            n=2**14, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password, encoded):
    try:
        algorithm, salt_hex, digest_hex = encoded.split("$", 2)
        if algorithm != "scrypt":
            return False
        digest = hashlib.scrypt(password.encode("utf-8"), salt=bytes.fromhex(salt_hex),
                                n=2**14, r=8, p=1, dklen=32)
        return hmac.compare_digest(digest.hex(), digest_hex)
    except (ValueError, TypeError):
        return False


def initialize():
    with connect() as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS pets (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                species TEXT NOT NULL CHECK (species IN ('Dog', 'Cat')),
                breed TEXT NOT NULL,
                age REAL NOT NULL,
                ageLabel TEXT NOT NULL,
                sex TEXT NOT NULL,
                size TEXT NOT NULL,
                temperament TEXT NOT NULL,
                tag TEXT NOT NULL,
                image TEXT NOT NULL,
                summary TEXT NOT NULL,
                story TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'Available'
                    CHECK (status IN ('Available', 'Adopted')),
                createdAt TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL COLLATE NOCASE UNIQUE,
                displayName TEXT NOT NULL,
                email TEXT NOT NULL COLLATE NOCASE UNIQUE,
                passwordHash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'user'
                    CHECK (role IN ('user', 'admin')),
                createdAt TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                tokenHash TEXT PRIMARY KEY,
                userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expiresAt TEXT NOT NULL,
                createdAt TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS sessions_userId_idx ON sessions(userId);
            CREATE INDEX IF NOT EXISTS sessions_expiresAt_idx ON sessions(expiresAt);
            CREATE TABLE IF NOT EXISTS favorites (
                userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                petId TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
                createdAt TEXT NOT NULL,
                PRIMARY KEY (userId, petId)
            );
            CREATE TABLE IF NOT EXISTS applications (
                reference TEXT PRIMARY KEY,
                petId TEXT NOT NULL REFERENCES pets(id),
                userId TEXT REFERENCES users(id) ON DELETE SET NULL,
                name TEXT NOT NULL,
                email TEXT NOT NULL,
                phone TEXT NOT NULL DEFAULT '',
                home TEXT NOT NULL DEFAULT '',
                note TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'Received',
                createdAt TEXT NOT NULL
            );
        """)
        user_table = db.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'"
        ).fetchone()
        user_columns = {row["name"] for row in db.execute("PRAGMA table_info(users)")}
        old_user_sql = user_table["sql"] if user_table else ""
        if user_table and ("'adopter'" in old_user_sql or "username" not in user_columns):
            username_source = (
                "username" if "username" in user_columns else
                "lower(substr(email, 1, instr(email, '@') - 1)) || '_' || substr(id, 1, 6)"
            )
            role_source = (
                "CASE role WHEN 'adopter' THEN 'user' ELSE role END"
                if "'adopter'" in old_user_sql else "role"
            )
            db.execute("PRAGMA foreign_keys = OFF")
            try:
                db.execute("BEGIN")
                db.execute("""CREATE TABLE users_new (
                    id TEXT PRIMARY KEY,
                    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
                    displayName TEXT NOT NULL,
                    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
                    passwordHash TEXT NOT NULL,
                    role TEXT NOT NULL DEFAULT 'user'
                        CHECK (role IN ('user', 'admin')),
                    createdAt TEXT NOT NULL
                )""")
                db.execute(f"""INSERT INTO users_new
                    (id, username, displayName, email, passwordHash, role, createdAt)
                    SELECT id, {username_source}, displayName, email, passwordHash,
                        {role_source}, createdAt FROM users""")
                db.execute("DROP TABLE users")
                db.execute("ALTER TABLE users_new RENAME TO users")
                db.commit()
            except Exception:
                db.rollback()
                raise
            finally:
                db.execute("PRAGMA foreign_keys = ON")
        application_columns = {
            row["name"] for row in db.execute("PRAGMA table_info(applications)")
        }
        if "userId" not in application_columns:
            db.execute(
                "ALTER TABLE applications ADD COLUMN userId TEXT "
                "REFERENCES users(id) ON DELETE SET NULL"
            )
        pet_columns = {row["name"] for row in db.execute("PRAGMA table_info(pets)")}
        if "status" not in pet_columns:
            db.execute("ALTER TABLE pets ADD COLUMN status TEXT NOT NULL DEFAULT 'Available'")
        db.execute(
            "CREATE INDEX IF NOT EXISTS applications_userId_idx "
            "ON applications(userId)"
        )
        bootstrap_username = os.environ.get("PAWMATCH_BOOTSTRAP_ADMIN_USERNAME", "admin").strip()
        bootstrap_password = os.environ.get("PAWMATCH_BOOTSTRAP_ADMIN_PASSWORD", "")
        if bootstrap_username and bootstrap_password:
            existing_admin = db.execute(
                "SELECT 1 FROM users WHERE username = ?", (bootstrap_username,)
            ).fetchone()
            if not existing_admin:
                db.execute("""INSERT INTO users
                    (id, username, displayName, email, passwordHash, role, createdAt)
                    VALUES (?, ?, 'Administrator', 'admin@pawmatch.local', ?, 'admin', ?)""",
                    ("usr_" + secrets.token_hex(12), bootstrap_username,
                     hash_password(bootstrap_password), datetime.now(timezone.utc).isoformat()))


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        if not any(header.lower().startswith(b"cache-control:")
                   for header in self._headers_buffer):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def send_json(self, status, payload, headers=None):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length > 20_000:
            raise ValueError("Request is too large")
        data = json.loads(self.rfile.read(length) or b"{}")
        if not isinstance(data, dict):
            raise ValueError("Expected a JSON object")
        return data

    def session_cookie(self, token, max_age):
        value = f"{SESSION_COOKIE}={token}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax"
        if COOKIE_SECURE:
            value += "; Secure"
        return value

    def current_user(self):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
            token = cookie.get(SESSION_COOKIE)
        except Exception:
            return None
        if not token:
            return None
        token_hash = hashlib.sha256(token.value.encode("utf-8")).hexdigest()
        now = datetime.now(timezone.utc).isoformat()
        with connect() as db:
            row = db.execute("""SELECT u.* FROM sessions s
                JOIN users u ON u.id = s.userId
                WHERE s.tokenHash = ? AND s.expiresAt > ?""", (token_hash, now)).fetchone()
            if not row:
                db.execute("DELETE FROM sessions WHERE tokenHash = ?", (token_hash,))
                return None
        return dict(row)

    def start_session(self, user_id):
        token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        now = datetime.now(timezone.utc)
        expires = now + timedelta(days=7)
        with connect() as db:
            db.execute("INSERT INTO sessions (tokenHash, userId, expiresAt, createdAt) VALUES (?, ?, ?, ?)",
                       (token_hash, user_id, expires.isoformat(), now.isoformat()))
        return self.session_cookie(token, 7 * 24 * 60 * 60)

    def public_user(self, user):
        return {key: user[key] for key in ("id", "username", "displayName", "email", "role")}

    def handle_auth_post(self, path):
        try:
            data = self.read_json()
        except (ValueError, TypeError, json.JSONDecodeError) as error:
            self.send_json(400, {"error": str(error) or "Invalid JSON."})
            return

        if path == "/api/logout":
            cookie = SimpleCookie()
            cookie.load(self.headers.get("Cookie", ""))
            token = cookie.get(SESSION_COOKIE)
            if token:
                token_hash = hashlib.sha256(token.value.encode("utf-8")).hexdigest()
                with connect() as db:
                    db.execute("DELETE FROM sessions WHERE tokenHash = ?", (token_hash,))
            self.send_json(200, {"user": None}, {
                "Set-Cookie": self.session_cookie("", 0)
            })
            return

        username = str(data.get("username", "")).strip()
        password = str(data.get("password", ""))
        if path == "/api/login":
            with connect() as db:
                user = db.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
            if not user or not verify_password(password, user["passwordHash"]):
                self.send_json(401, {"error": "Username or password is incorrect."})
                return
            cookie = self.start_session(user["id"])
            self.send_json(200, {"user": self.public_user(user)}, {"Set-Cookie": cookie})
            return

        display_name = str(data.get("displayName", "")).strip()
        email = str(data.get("email", "")).strip()
        if not re.fullmatch(r"[A-Za-z0-9_.-]{3,32}", username):
            self.send_json(400, {"error": "Use 3–32 letters, numbers, dots, dashes, or underscores for the username."})
            return
        if not display_name or len(display_name) > 80:
            self.send_json(400, {"error": "Enter a name up to 80 characters."})
            return
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) or len(email) > 120:
            self.send_json(400, {"error": "Enter a valid email address."})
            return
        if len(password) < 8 or len(password) > 128:
            self.send_json(400, {"error": "Password must be between 8 and 128 characters."})
            return
        user_id = "usr_" + secrets.token_hex(12)
        now = datetime.now(timezone.utc).isoformat()
        try:
            with connect() as db:
                db.execute("""INSERT INTO users
                    (id, username, displayName, email, passwordHash, role, createdAt)
                    VALUES (?, ?, ?, ?, ?, 'user', ?)""",
                    (user_id, username, display_name, email, hash_password(password), now))
                user = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        except sqlite3.IntegrityError:
            self.send_json(409, {"error": "That username or email is already in use."})
            return
        cookie = self.start_session(user_id)
        self.send_json(201, {"user": self.public_user(user)}, {"Set-Cookie": cookie})

    def authorized(self):
        user = self.current_user()
        if user and user["role"] == "admin":
            return True
        if not ADMIN_KEY:
            self.send_json(503, {"error": "Set PAWMATCH_ADMIN_KEY to enable admin actions."})
            return False
        if not secrets.compare_digest(self.headers.get("X-Admin-Key", ""), ADMIN_KEY):
            self.send_json(401, {"error": "Admin key is missing or incorrect."})
            return False
        return True

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/me":
            user = self.current_user()
            self.send_json(200, {"user": self.public_user(user) if user else None})
            return
        if path == "/api/pets":
            with connect() as db:
                rows = db.execute(
                    "SELECT * FROM pets WHERE status = 'Available' ORDER BY createdAt DESC"
                ).fetchall()
            self.send_json(200, [dict(row) for row in rows])
            return
        if path == "/api/admin/pets":
            if not self.authorized():
                return
            with connect() as db:
                rows = db.execute("SELECT * FROM pets ORDER BY createdAt DESC").fetchall()
            self.send_json(200, [dict(row) for row in rows])
            return
        if path == "/api/admin/applications":
            if not self.authorized():
                return
            with connect() as db:
                rows = db.execute("""SELECT a.*, p.name AS petName FROM applications a
                    JOIN pets p ON p.id = a.petId ORDER BY a.createdAt DESC""").fetchall()
            self.send_json(200, [dict(row) for row in rows])
            return
        if path.startswith("/api/"):
            self.send_json(404, {"error": "API route not found."})
            return
        if path in ADMIN_PAGES:
            user = self.current_user()
            if not user or user["role"] != "admin":
                self.send_response(302)
                self.send_header("Location", "/index.html?auth=login")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
        super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        if path in ("/api/register", "/api/login", "/api/logout"):
            self.handle_auth_post(path)
            return
        if path not in ("/api/pets", "/api/applications"):
            self.send_json(404, {"error": "API route not found."})
            return
        if path == "/api/pets" and not self.authorized():
            return
        try:
            data = self.read_json()
            now = datetime.now(timezone.utc).isoformat()
            with connect() as db:
                if path == "/api/pets":
                    pet, error = clean_pet(data)
                    if error:
                        self.send_json(400, {"error": error})
                        return
                    pet_id = re.sub(r"[^a-z0-9]+", "-", pet["name"].lower()).strip("-")
                    pet_id = f"{pet_id or 'pet'}-{secrets.token_hex(3)}"
                    columns = list(pet)
                    db.execute("INSERT INTO pets (id," + ",".join(columns) + ",createdAt) VALUES (" +
                               ",".join("?" for _ in range(len(columns) + 2)) + ")",
                               [pet_id, *pet.values(), now])
                    self.send_json(201, {"id": pet_id, "message": "Pet added."})
                    return

                pet_id = str(data.get("petId", ""))
                name = str(data.get("name") or "").strip()
                email = str(data.get("email") or "").strip()
                if not name or len(name) > 80:
                    self.send_json(400, {"error": "Enter a name up to 80 characters."})
                    return
                if len(email) > 120 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
                    self.send_json(400, {"error": "Enter a valid email address."})
                    return
                pet = db.execute("SELECT status FROM pets WHERE id = ?", (pet_id,)).fetchone()
                if not pet:
                    self.send_json(404, {"error": "Pet not found."})
                    return
                if pet["status"] != "Available":
                    self.send_json(409, {"error": "This pet is no longer available for adoption."})
                    return
                phone = str(data.get("phone") or "").strip()
                home = str(data.get("home") or "").strip()
                note = str(data.get("note") or "").strip()
                if len(phone) > 25 or len(home) > 100 or len(note) > 700:
                    self.send_json(400, {"error": "Phone, home, or note exceeds the allowed length."})
                    return
                reference = "PM-" + secrets.token_hex(4).upper()
                account = self.current_user()
                user_id = account["id"] if account else None
                db.execute("""INSERT INTO applications
                    (reference, petId, userId, name, email, phone, home, note, status, createdAt)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Received', ?)""",
                    (reference, pet_id, user_id, name, email, phone, home, note, now))
            self.send_json(201, {"reference": reference, "status": "Received", "createdAt": now})
        except (ValueError, TypeError, json.JSONDecodeError) as error:
            self.send_json(400, {"error": str(error) or "Invalid JSON."})
        except sqlite3.IntegrityError:
            self.send_json(409, {"error": "Could not save this record."})

    def do_PUT(self):
        match = re.fullmatch(r"/api/pets/([A-Za-z0-9_-]+)", urlparse(self.path).path)
        if not match:
            self.send_json(404, {"error": "API route not found."})
            return
        if not self.authorized():
            return
        try:
            pet, error = clean_pet(self.read_json())
        except (ValueError, TypeError, json.JSONDecodeError) as exc:
            self.send_json(400, {"error": str(exc) or "Invalid JSON."})
            return
        if error:
            self.send_json(400, {"error": error})
            return
        with connect() as db:
            cursor = db.execute(
                "UPDATE pets SET " + ",".join(f"{column} = ?" for column in pet) + " WHERE id = ?",
                [*pet.values(), match.group(1)])
        if cursor.rowcount == 0:
            self.send_json(404, {"error": "Pet not found."})
            return
        self.send_json(200, {"id": match.group(1), "message": "Pet updated."})

    def do_PATCH(self):
        match = re.fullmatch(r"/api/admin/applications/([A-Za-z0-9-]+)", urlparse(self.path).path)
        if not match:
            self.send_json(404, {"error": "API route not found."})
            return
        if not self.authorized():
            return
        try:
            status = str(self.read_json().get("status", ""))
        except (ValueError, TypeError, json.JSONDecodeError) as exc:
            self.send_json(400, {"error": str(exc) or "Invalid JSON."})
            return
        if status not in APPLICATION_STATUSES:
            self.send_json(400, {"error": "Status must be one of: " + ", ".join(APPLICATION_STATUSES) + "."})
            return
        reference = match.group(1)
        with connect() as db:
            row = db.execute("SELECT petId, status FROM applications WHERE reference = ?",
                             (reference,)).fetchone()
            if not row:
                self.send_json(404, {"error": "Application not found."})
                return
            db.execute("UPDATE applications SET status = ? WHERE reference = ?", (status, reference))
            if status == "Approved":
                db.execute("UPDATE pets SET status = 'Adopted' WHERE id = ?", (row["petId"],))
            elif row["status"] == "Approved":
                other = db.execute(
                    "SELECT 1 FROM applications WHERE petId = ? AND status = 'Approved' AND reference != ?",
                    (row["petId"], reference)).fetchone()
                if not other:
                    db.execute("UPDATE pets SET status = 'Available' WHERE id = ?", (row["petId"],))
        self.send_json(200, {"reference": reference, "status": status})

    def do_DELETE(self):
        match = re.fullmatch(r"/api/pets/([A-Za-z0-9_-]+)", urlparse(self.path).path)
        if not match:
            self.send_json(404, {"error": "API route not found."})
            return
        if not self.authorized():
            return
        with connect() as db:
            if db.execute("SELECT 1 FROM applications WHERE petId = ?", (match.group(1),)).fetchone():
                self.send_json(409, {"error": "This pet has adoption applications, so it can't be deleted. Mark it as Adopted instead."})
                return
            cursor = db.execute("DELETE FROM pets WHERE id = ?", (match.group(1),))
        if cursor.rowcount == 0:
            self.send_json(404, {"error": "Pet not found."})
            return
        self.send_json(200, {"message": "Pet deleted."})

    def log_message(self, fmt, *args):
        print("%s - %s" % (self.address_string(), fmt % args))


if __name__ == "__main__":
    initialize()
    port = int(os.environ.get("PORT", "8080"))
    print(f"PawMatch server listening on port {port}; database: {DB_PATH}")
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
