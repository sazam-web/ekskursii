"""Сердечки для экскурсий — шаг 1 голосования (решение владельца 08.12.2026).

Без входа: телефон получает случайный номер (device), до 9 сердечек, одно на место. 12 мест с наибольшим числом
сердечек потом идут в опрос в чате класса в MAX (шаг 2). Хранит только device, место и время — ни имён, ни IP.
Слушает 127.0.0.1; nginx отдаёт его как https://memogo.top/golos/api/.

  GET  .../state?device=D  → {"counts": {место: n}, "voters": N, "mine": [места], "limit": 9}
  POST .../heart  {"device": D, "place": P, "on": true|false}  → то же; 409 — уже 9, 429 — слишком часто

Запуск: python3 -I hearts.py --db /srv/ekskursii/votes/hearts.db --places /srv/ekskursii/current/data/excursions.json
Итоги для опроса: python3 -I hearts.py --db … --places … --top 12
"""
import argparse
import json
import os
import re
import sqlite3
import threading
import time
from collections import defaultdict, deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

LIMIT = 9
DEVICE = re.compile(r"^[A-Za-z0-9-]{16,64}$")
RATE = {"ip": (120, 600), "device": (60, 600)}  # не больше N записей за T секунд


class Votes:
    def __init__(self, db, places):
        self.lock = threading.Lock()
        self.db = sqlite3.connect(db, check_same_thread=False, isolation_level=None, timeout=10)
        self.db.execute("pragma journal_mode=wal")
        self.db.execute("create table if not exists hearts (device text not null, place text not null, "
                        "ts integer not null, primary key (device, place))")
        self.places_path, self._places, self._loaded = places, {}, 0.0
        self.hits = defaultdict(deque)

    def places(self):
        if time.time() - self._loaded > 60:  # после выкладки список мест подхватится сам
            try:
                self._places = {e["id"]: e["title"] for e in json.load(open(self.places_path))}
            except (OSError, ValueError, KeyError):
                pass
            self._loaded = time.time()
        return self._places

    def allowed(self, key):
        kind = key.split(":", 1)[0]
        n, window = RATE[kind]
        q, now = self.hits[key], time.time()
        while q and q[0] < now - window:
            q.popleft()
        if len(q) >= n:
            return False
        q.append(now)
        return True

    def state(self, device=None):
        valid = self.places()
        with self.lock:
            rows = self.db.execute("select place, count(*) from hearts group by place").fetchall()
            voters = len({d for d, p in self.db.execute("select device, place from hearts") if p in valid})
            mine = [p for (p,) in self.db.execute("select place from hearts where device=?", (device,))] if device else []
        return {"counts": {p: n for p, n in rows if p in valid}, "voters": voters,
                "mine": [p for p in mine if p in valid], "limit": LIMIT}

    def toggle(self, device, place, on):
        valid = self.places()  # места, убранные с сайта, лимит не съедают (их отметки остаются в базе)
        with self.lock:
            if on:
                n = sum(p in valid for (p,) in self.db.execute("select place from hearts where device=?", (device,)))
                have = self.db.execute("select 1 from hearts where device=? and place=?", (device, place)).fetchone()
                if not have and n >= LIMIT:
                    return False
                self.db.execute("insert or ignore into hearts values (?, ?, ?)", (device, place, int(time.time())))
            else:
                self.db.execute("delete from hearts where device=? and place=?", (device, place))
        return True


def handler(votes):
    class H(BaseHTTPRequestHandler):
        server_version = "hearts"
        sys_version = ""

        def send(self, code, body):
            data = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            u = urlsplit(self.path)
            if not u.path.endswith("/state"):
                return self.send(404, {"error": "not found"})
            device = (parse_qs(u.query).get("device") or [""])[0]
            self.send(200, votes.state(device if DEVICE.match(device) else None))

        def do_POST(self):
            if not urlsplit(self.path).path.endswith("/heart"):
                return self.send(404, {"error": "not found"})
            try:
                length = int(self.headers.get("Content-Length") or 0)
                if not 0 < length <= 1024:
                    raise ValueError
                body = json.loads(self.rfile.read(length))
                device, place, on = body["device"], body["place"], body["on"]
                if not (isinstance(device, str) and DEVICE.match(device) and isinstance(on, bool) and place in votes.places()):
                    raise ValueError
            except (ValueError, KeyError, TypeError):
                return self.send(400, {"error": "bad request"})
            ip = self.headers.get("X-Real-IP") or self.client_address[0]
            if not (votes.allowed(f"ip:{ip}") and votes.allowed(f"device:{device}")):
                return self.send(429, {"error": "too many"})
            if not votes.toggle(device, place, on):
                return self.send(409, {"error": "limit", **votes.state(device)})
            self.send(200, votes.state(device))

        def log_message(self, *args):  # без журналов запросов: в них были бы IP
            pass

    return H


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", required=True)
    ap.add_argument("--places", required=True)
    ap.add_argument("--port", type=int, default=18781)
    ap.add_argument("--top", type=int, help="напечатать N мест с наибольшим числом сердечек и выйти")
    a = ap.parse_args()
    os.makedirs(os.path.dirname(os.path.abspath(a.db)), exist_ok=True)
    votes = Votes(a.db, a.places)
    if a.top:
        s, titles = votes.state(), votes.places()
        print(f"проголосовало телефонов: {s['voters']}")
        for i, (p, n) in enumerate(sorted(s["counts"].items(), key=lambda x: -x[1])[: a.top], 1):
            print(f"{i:2}. {titles.get(p, p)} — {n}")
        return
    srv = ThreadingHTTPServer(("127.0.0.1", a.port), handler(votes))
    print(f"сердечки: 127.0.0.1:{a.port}, база {a.db}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
