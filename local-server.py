import json
import os
import posixpath
import sys
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


ROOT = Path(__file__).resolve().parent
MAX_BODY_BYTES = 64 * 1024


def load_env():
    env_path = ROOT / ".env"
    if not env_path.exists():
        return

    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue

        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def clean_text(value, max_length):
    if not isinstance(value, str):
        return None

    cleaned = " ".join(value.split())
    return cleaned[:max_length] if cleaned else None


def clean_date(value):
    return clean_text(value, 80)


def object_or_none(value):
    return value if isinstance(value, dict) else None


def clean_number(value, minimum, maximum):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None

    if number < minimum or number > maximum:
        return None

    return number


def research_log_record(payload, user_agent):
    event_type = clean_text(payload.get("type"), 80)
    if not event_type:
        raise ValueError("Missing event type")

    precise_location = object_or_none(payload.get("preciseLocation"))
    details = object_or_none(payload.get("details")) or {}
    search = object_or_none(details.get("search")) or {}

    return {
        "event_type": event_type,
        "client_created_at": clean_date(payload.get("createdAt")),
        "session_id": clean_text(payload.get("sessionId"), 120),
        "consent": clean_text(payload.get("consent"), 40),
        "precise_location": precise_location,
        "user_latitude": clean_number(precise_location.get("lat") if precise_location else None, -90, 90),
        "user_longitude": clean_number(precise_location.get("lon") if precise_location else None, -180, 180),
        "location_accuracy_meters": clean_number(precise_location.get("accuracyMeters") if precise_location else None, 0, 100000),
        "user_address": clean_text(precise_location.get("address") if precise_location else None, 2000),
        "search_term": clean_text(search.get("term"), 500),
        "details": details,
        "user_agent": clean_text(user_agent, 512),
    }


def supabase_config():
    url = (
        os.getenv("SUPABASE_URL")
        or os.getenv("SUPABASE_PROJECT_URL")
        or ""
    ).strip().rstrip("/")
    project_ref = os.getenv("SUPABASE_PROJECT_REF", "").strip()
    if not url and project_ref:
        url = f"https://{project_ref}.supabase.co"

    key = (
        os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        or os.getenv("SUPABASE_SECRET_KEY")
        or os.getenv("SUPABASE_API")
        or os.getenv("SUPABASE_ANON_KEY")
        or ""
    ).strip()

    return url, key


def save_to_supabase(record):
    url, key = supabase_config()
    if not url or not key:
        raise RuntimeError("SUPABASE_URL and SUPABASE_API/SUPABASE_SERVICE_ROLE_KEY are required")

    request = urllib.request.Request(
        f"{url}/rest/v1/research_logs",
        data=json.dumps(record).encode("utf-8"),
        method="POST",
        headers={
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "Prefer": "return=minimal",
            "User-Agent": "TrailScopeLocalServer/1.0",
        },
    )

    with urllib.request.urlopen(request, timeout=30) as response:
        if response.status < 200 or response.status >= 300:
            raise RuntimeError(f"Supabase returned {response.status}")


class TrailScopeHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_OPTIONS(self):
        if self.path.startswith("/api/research-log"):
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()
            return

        self.send_error(404)

    def do_POST(self):
        parsed_path = urllib.parse.urlparse(self.path)
        if posixpath.normpath(parsed_path.path) != "/api/research-log":
            self.send_error(404)
            return

        try:
            length = int(self.headers.get("Content-Length") or "0")
            if length > MAX_BODY_BYTES:
                self.send_error(413, "Payload too large")
                return

            body = self.rfile.read(length).decode("utf-8")
            payload = json.loads(body or "{}")
            if not isinstance(payload, dict):
                raise ValueError("Payload must be an object")

            record = research_log_record(payload, self.headers.get("User-Agent", ""))
            save_to_supabase(record)

            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")
            print(f"Supabase error {error.code}: {detail}", file=sys.stderr)
            self.send_error(502, "Could not save research log")
        except Exception as error:
            print(f"Research log error: {error}", file=sys.stderr)
            self.send_error(400, "Invalid research log payload")


def main():
    load_env()
    port = int(os.getenv("PORT", "8000"))
    server = ThreadingHTTPServer(("127.0.0.1", port), TrailScopeHandler)
    print(f"TrailScope local server running at http://127.0.0.1:{port}/")
    server.serve_forever()


if __name__ == "__main__":
    main()
