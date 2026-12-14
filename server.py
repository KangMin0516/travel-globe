"""
MY TRAVEL GLOBE - Flask 서버

실행:  python server.py
접속:  http://localhost:5000

리소스 3종을 관리한다.
  trips  (여행)   1 ─ N  places (장소)   1 ─ N  photos (사진)
"""
import json
import math
import os
import re
import sqlite3
import uuid
from datetime import date, datetime

from flask import Flask, Response, g, jsonify, request

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
HOME = {"name": "서울", "lat": 37.5665, "lng": 126.9780}  # 모든 여행의 출발지
ALLOWED_EXT = {"png", "jpg", "jpeg", "gif", "webp"}

# static 폴더를 사이트 루트(/)로 그대로 내보낸다.  예) static/style.css → /style.css
app = Flask(__name__, static_folder="static", static_url_path="")
app.config["DATABASE"] = os.path.join(BASE_DIR, "database.db")
app.config["UPLOAD_DIR"] = os.path.join(BASE_DIR, "static", "uploads")
app.config["MAX_CONTENT_LENGTH"] = 10 * 1024 * 1024  # 업로드 최대 10MB
app.json.ensure_ascii = False  # JSON 응답에서 한글을 그대로 보낸다


# ─────────────────────────────────────────────
# 데이터베이스
# ─────────────────────────────────────────────
SCHEMA = """
CREATE TABLE IF NOT EXISTS trips (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    start_date  TEXT NOT NULL,
    end_date    TEXT NOT NULL,
    color       TEXT NOT NULL DEFAULT '#4cc9f0',
    memo        TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS places (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    trip_id     INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    country     TEXT NOT NULL,
    lat         REAL NOT NULL,
    lng         REAL NOT NULL,
    visit_date  TEXT,
    memo        TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS photos (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    place_id    INTEGER NOT NULL REFERENCES places(id) ON DELETE CASCADE,
    filename    TEXT NOT NULL,
    caption     TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL
);
"""

# 처음 실행할 때 지구본이 비어 있지 않도록 넣는 예시 데이터
SAMPLE_TRIPS = [
    ("도쿄·오사카 미식 여행", "2025-07-12", "2025-07-17", "#ff6b9d", "먹으러 간 여행", [
        ("도쿄", "일본", 35.6762, 139.6503, "2025-07-12", "츠키지 시장 초밥"),
        ("오사카", "일본", 34.6937, 135.5023, "2025-07-15", "도톤보리 야경"),
    ]),
    ("유럽 배낭여행", "2024-01-03", "2024-01-20", "#ffd166", "첫 해외 배낭여행", [
        ("런던", "영국", 51.5072, -0.1276, "2024-01-03", "빅벤, 계속 비가 옴"),
        ("파리", "프랑스", 48.8566, 2.3522, "2024-01-09", "에펠탑 불빛 쇼"),
        ("로마", "이탈리아", 41.9028, 12.4964, "2024-01-15", "콜로세움"),
    ]),
    ("뉴욕 겨울 여행", "2023-12-20", "2023-12-27", "#4cc9f0", "", [
        ("뉴욕", "미국", 40.7128, -74.0060, "2023-12-24", "타임스스퀘어 카운트다운"),
    ]),
]


def now():
    return datetime.now().isoformat(timespec="seconds")


def get_db():
    """요청 하나 동안 같은 DB 연결을 재사용한다."""
    if "db" not in g:
        g.db = sqlite3.connect(app.config["DATABASE"])
        g.db.row_factory = sqlite3.Row          # 결과를 dict처럼 쓰기 위해
        g.db.execute("PRAGMA foreign_keys = ON")  # ON DELETE CASCADE 동작
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db():
    """테이블을 만들고, 비어 있으면 예시 데이터를 넣는다."""
    os.makedirs(app.config["UPLOAD_DIR"], exist_ok=True)
    db = sqlite3.connect(app.config["DATABASE"])
    db.executescript(SCHEMA)
    if db.execute("SELECT COUNT(*) FROM trips").fetchone()[0] == 0:
        for title, start, end, color, memo, places in SAMPLE_TRIPS:
            cur = db.execute(
                "INSERT INTO trips (title, start_date, end_date, color, memo, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (title, start, end, color, memo, now()))
            for name, country, lat, lng, visit, pmemo in places:
                db.execute(
                    "INSERT INTO places (trip_id, name, country, lat, lng, visit_date, memo, created_at)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (cur.lastrowid, name, country, lat, lng, visit, pmemo, now()))
    db.commit()
    db.close()


# ─────────────────────────────────────────────
# 오류 처리: 모든 오류를 {"error": "..."} JSON으로 돌려준다
# ─────────────────────────────────────────────
class ApiError(Exception):
    def __init__(self, message, status=400, field=None):
        super().__init__(message)
        self.message, self.status, self.field = message, status, field


@app.errorhandler(ApiError)
def handle_api_error(e):
    body = {"error": e.message}
    if e.field:
        body["field"] = e.field  # 화면에서 어느 입력칸이 틀렸는지 표시하는 데 쓴다
    return jsonify(body), e.status


@app.errorhandler(404)
def handle_404(_e):
    return jsonify({"error": "요청한 주소를 찾을 수 없습니다"}), 404


@app.errorhandler(405)
def handle_405(_e):
    return jsonify({"error": "허용되지 않는 HTTP 메서드입니다"}), 405


@app.errorhandler(413)
def handle_413(_e):
    return jsonify({"error": "사진은 10MB 이하만 올릴 수 있습니다", "field": "photo"}), 413


# ─────────────────────────────────────────────
# 입력값 검사
# ─────────────────────────────────────────────
def json_body():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise ApiError("JSON 형식의 요청 본문이 필요합니다")
    return data


def check_text(data, field, label, max_len, required=True):
    value = data.get(field, "")
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ApiError(f"{label}은(는) 문자열이어야 합니다", field=field)
    value = value.strip()
    if required and not value:
        raise ApiError(f"{label}을(를) 입력하세요", field=field)
    if len(value) > max_len:
        raise ApiError(f"{label}은(는) {max_len}자 이하로 입력하세요", field=field)
    return value


def check_date(data, field, label, required=True):
    value = data.get(field)
    if value in (None, ""):
        if required:
            raise ApiError(f"{label}을(를) 입력하세요", field=field)
        return None
    try:
        date.fromisoformat(str(value))
    except ValueError:
        raise ApiError(f"{label} 형식이 올바르지 않습니다. 예: 2025-08-01", field=field)
    return str(value)


def check_number(data, field, label, low, high):
    value = data.get(field)
    if isinstance(value, bool) or value in (None, ""):
        raise ApiError(f"{label}을(를) 입력하세요", field=field)
    try:
        value = float(value)
    except (TypeError, ValueError):
        raise ApiError(f"{label}은(는) 숫자여야 합니다", field=field)
    if not (low <= value <= high):
        raise ApiError(f"{label}은(는) {low} ~ {high} 사이여야 합니다", field=field)
    return value


def validate_trip(data):
    trip = {
        "title": check_text(data, "title", "여행 제목", 40),
        "start_date": check_date(data, "start_date", "시작일"),
        "end_date": check_date(data, "end_date", "종료일"),
        "color": data.get("color") or "#4cc9f0",
        "memo": check_text(data, "memo", "메모", 500, required=False),
    }
    if trip["end_date"] < trip["start_date"]:
        raise ApiError("종료일은 시작일보다 빠를 수 없습니다", field="end_date")
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", str(trip["color"])):
        raise ApiError("색상은 #RRGGBB 형식이어야 합니다", field="color")
    return trip


def validate_place(data, trip):
    place = {
        "name": check_text(data, "name", "장소 이름", 40),
        "country": check_text(data, "country", "나라", 30),
        "lat": check_number(data, "lat", "위도", -90, 90),
        "lng": check_number(data, "lng", "경도", -180, 180),
        "visit_date": check_date(data, "visit_date", "방문일", required=False),
        "memo": check_text(data, "memo", "메모", 500, required=False),
    }
    if place["visit_date"] and not (trip["start_date"] <= place["visit_date"] <= trip["end_date"]):
        raise ApiError(f"방문일은 여행 기간({trip['start_date']} ~ {trip['end_date']}) 안이어야 합니다",
                       field="visit_date")
    return place


# ─────────────────────────────────────────────
# 조회 도우미
# ─────────────────────────────────────────────
def find_or_404(table, item_id, label):
    row = get_db().execute(f"SELECT * FROM {table} WHERE id = ?", (item_id,)).fetchone()
    if row is None:
        raise ApiError(f"{label} 찾을 수 없습니다", 404)
    return dict(row)


def places_of(trip_id):
    rows = get_db().execute(
        """SELECT p.*,
                  (SELECT COUNT(*) FROM photos ph WHERE ph.place_id = p.id) AS photo_count,
                  (SELECT filename FROM photos ph WHERE ph.place_id = p.id ORDER BY ph.id LIMIT 1) AS cover
           FROM places p WHERE p.trip_id = ?
           ORDER BY COALESCE(p.visit_date, '9999-12-31'), p.id""", (trip_id,)).fetchall()
    places = []
    for r in rows:
        d = dict(r)
        cover = d.pop("cover")
        d["cover_url"] = "/uploads/" + cover if cover else None  # 지구본 핀 미리보기에 쓰는 대표 사진
        places.append(d)
    return places


def photo_dict(row):
    d = dict(row)
    d["url"] = "/uploads/" + d["filename"]
    return d


def photos_of(place_id):
    rows = get_db().execute("SELECT * FROM photos WHERE place_id = ? ORDER BY id", (place_id,)).fetchall()
    return [photo_dict(r) for r in rows]


def trip_full(trip_id):
    trip = find_or_404("trips", trip_id, "여행을")
    trip["places"] = places_of(trip_id)
    return trip


def remove_photo_files(filenames):
    """DB에서 지우는 사진의 실제 파일도 함께 지운다."""
    for name in filenames:
        path = os.path.join(app.config["UPLOAD_DIR"], name)
        if os.path.exists(path):
            os.remove(path)


def distance_km(a, b):
    """두 지점 사이의 지구 표면 거리 (하버사인 공식)"""
    rad = math.pi / 180
    d_lat, d_lng = (b["lat"] - a["lat"]) * rad, (b["lng"] - a["lng"]) * rad
    h = math.sin(d_lat / 2) ** 2 + math.cos(a["lat"] * rad) * math.cos(b["lat"] * rad) * math.sin(d_lng / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


# ─────────────────────────────────────────────
# 페이지
# ─────────────────────────────────────────────
@app.get("/")
def index():
    return app.send_static_file("index.html")


@app.get("/api/home")
def get_home():
    return jsonify(HOME)


# ─────────────────────────────────────────────
# 여행 API   /api/trips
# ─────────────────────────────────────────────
SORTS = {
    "recent": "t.start_date DESC, t.id DESC",
    "old": "t.start_date ASC, t.id ASC",
    "title": "t.title COLLATE NOCASE ASC",
}


@app.get("/api/trips")
def list_trips():
    """전체 여행 조회.  ?q=검색어 &year=2025 &sort=recent|old|title"""
    q = request.args.get("q", "").strip()
    year = request.args.get("year", "").strip()
    sort = request.args.get("sort", "recent")
    if sort not in SORTS:
        raise ApiError("sort는 recent, old, title 중 하나여야 합니다", field="sort")
    if year and not re.fullmatch(r"\d{4}", year):
        raise ApiError("year는 4자리 연도여야 합니다", field="year")

    sql = """SELECT t.*,
               (SELECT COUNT(*) FROM photos ph JOIN places p ON ph.place_id = p.id
                 WHERE p.trip_id = t.id) AS photo_count
             FROM trips t WHERE 1 = 1"""
    params = []
    if q:
        like = f"%{q}%"
        sql += """ AND (t.title LIKE ? OR t.memo LIKE ? OR EXISTS (
                     SELECT 1 FROM places p WHERE p.trip_id = t.id AND (p.name LIKE ? OR p.country LIKE ?)))"""
        params += [like, like, like, like]
    if year:
        sql += " AND substr(t.start_date, 1, 4) = ?"
        params.append(year)
    sql += " ORDER BY " + SORTS[sort]

    trips = [dict(r) for r in get_db().execute(sql, params).fetchall()]
    for t in trips:
        t["places"] = places_of(t["id"])  # 지구본에 핀을 그리려면 장소 좌표가 필요하다
    return jsonify(trips)


@app.get("/api/trips/<int:trip_id>")
def get_trip(trip_id):
    return jsonify(trip_full(trip_id))


@app.post("/api/trips")
def create_trip():
    t = validate_trip(json_body())
    db = get_db()
    cur = db.execute(
        "INSERT INTO trips (title, start_date, end_date, color, memo, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        (t["title"], t["start_date"], t["end_date"], t["color"], t["memo"], now()))
    db.commit()
    return jsonify(trip_full(cur.lastrowid)), 201


@app.put("/api/trips/<int:trip_id>")
def update_trip(trip_id):
    find_or_404("trips", trip_id, "여행을")
    t = validate_trip(json_body())
    # 기간을 줄였을 때 이미 등록된 장소의 방문일이 밖으로 나가면 막는다
    for p in places_of(trip_id):
        if p["visit_date"] and not (t["start_date"] <= p["visit_date"] <= t["end_date"]):
            raise ApiError(f"'{p['name']}'의 방문일({p['visit_date']})이 새 여행 기간 밖에 있습니다", field="start_date")
    db = get_db()
    db.execute("UPDATE trips SET title = ?, start_date = ?, end_date = ?, color = ?, memo = ? WHERE id = ?",
               (t["title"], t["start_date"], t["end_date"], t["color"], t["memo"], trip_id))
    db.commit()
    return jsonify(trip_full(trip_id))


@app.delete("/api/trips/<int:trip_id>")
def delete_trip(trip_id):
    find_or_404("trips", trip_id, "여행을")
    db = get_db()
    files = [r["filename"] for r in db.execute(
        "SELECT ph.filename FROM photos ph JOIN places p ON ph.place_id = p.id WHERE p.trip_id = ?", (trip_id,))]
    db.execute("DELETE FROM trips WHERE id = ?", (trip_id,))  # 장소·사진은 CASCADE로 함께 삭제
    db.commit()
    remove_photo_files(files)
    return "", 204


# ─────────────────────────────────────────────
# 장소 API   /api/trips/<id>/places,  /api/places/<id>
# ─────────────────────────────────────────────
@app.get("/api/trips/<int:trip_id>/places")
def list_places(trip_id):
    find_or_404("trips", trip_id, "여행을")
    return jsonify(places_of(trip_id))


@app.post("/api/trips/<int:trip_id>/places")
def create_place(trip_id):
    trip = find_or_404("trips", trip_id, "여행을")
    p = validate_place(json_body(), trip)
    db = get_db()
    cur = db.execute(
        "INSERT INTO places (trip_id, name, country, lat, lng, visit_date, memo, created_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (trip_id, p["name"], p["country"], p["lat"], p["lng"], p["visit_date"], p["memo"], now()))
    db.commit()
    return jsonify(find_or_404("places", cur.lastrowid, "장소를")), 201


@app.get("/api/places/<int:place_id>")
def get_place(place_id):
    place = find_or_404("places", place_id, "장소를")
    place["photos"] = photos_of(place_id)
    return jsonify(place)


@app.put("/api/places/<int:place_id>")
def update_place(place_id):
    place = find_or_404("places", place_id, "장소를")
    trip = find_or_404("trips", place["trip_id"], "여행을")
    p = validate_place(json_body(), trip)
    db = get_db()
    db.execute("UPDATE places SET name = ?, country = ?, lat = ?, lng = ?, visit_date = ?, memo = ? WHERE id = ?",
               (p["name"], p["country"], p["lat"], p["lng"], p["visit_date"], p["memo"], place_id))
    db.commit()
    return jsonify(find_or_404("places", place_id, "장소를"))


@app.delete("/api/places/<int:place_id>")
def delete_place(place_id):
    find_or_404("places", place_id, "장소를")
    db = get_db()
    files = [r["filename"] for r in db.execute("SELECT filename FROM photos WHERE place_id = ?", (place_id,))]
    db.execute("DELETE FROM places WHERE id = ?", (place_id,))
    db.commit()
    remove_photo_files(files)
    return "", 204


# ─────────────────────────────────────────────
# 사진 API   /api/places/<id>/photos,  /api/photos/<id>
# ─────────────────────────────────────────────
@app.get("/api/photos")
def list_all_photos():
    """모든 사진 조회 (사진 궤도 갤러리용). 어느 장소·여행의 사진인지도 함께 준다."""
    rows = get_db().execute(
        """SELECT ph.*, p.name AS place_name, p.country, p.lat, p.lng, p.trip_id,
                  t.title AS trip_title, t.color
           FROM photos ph
           JOIN places p ON ph.place_id = p.id
           JOIN trips t ON p.trip_id = t.id
           ORDER BY t.start_date, COALESCE(p.visit_date, '9999-12-31'), ph.id""").fetchall()
    return jsonify([photo_dict(r) for r in rows])


@app.get("/api/places/<int:place_id>/photos")
def list_photos(place_id):
    find_or_404("places", place_id, "장소를")
    return jsonify(photos_of(place_id))


@app.post("/api/places/<int:place_id>/photos")
def upload_photo(place_id):
    """사진 업로드. JSON이 아니라 multipart/form-data(FormData)로 받는다."""
    find_or_404("places", place_id, "장소를")
    file = request.files.get("photo")
    if file is None or file.filename == "":
        raise ApiError("사진 파일을 선택하세요", field="photo")
    ext = file.filename.rsplit(".", 1)[-1].lower() if "." in file.filename else ""
    if ext not in ALLOWED_EXT or not (file.mimetype or "").startswith("image/"):
        raise ApiError("jpg, png, gif, webp 사진만 올릴 수 있습니다", field="photo")
    caption = check_text(request.form, "caption", "사진 설명", 100, required=False)

    filename = f"{uuid.uuid4().hex}.{ext}"  # 원래 이름 대신 겹치지 않는 이름으로 저장
    file.save(os.path.join(app.config["UPLOAD_DIR"], filename))
    db = get_db()
    cur = db.execute("INSERT INTO photos (place_id, filename, caption, created_at) VALUES (?, ?, ?, ?)",
                     (place_id, filename, caption, now()))
    db.commit()
    return jsonify(photo_dict(find_or_404("photos", cur.lastrowid, "사진을"))), 201


@app.put("/api/photos/<int:photo_id>")
def update_photo(photo_id):
    find_or_404("photos", photo_id, "사진을")
    caption = check_text(json_body(), "caption", "사진 설명", 100, required=False)
    db = get_db()
    db.execute("UPDATE photos SET caption = ? WHERE id = ?", (caption, photo_id))
    db.commit()
    return jsonify(photo_dict(find_or_404("photos", photo_id, "사진을")))


@app.delete("/api/photos/<int:photo_id>")
def delete_photo(photo_id):
    photo = find_or_404("photos", photo_id, "사진을")
    db = get_db()
    db.execute("DELETE FROM photos WHERE id = ?", (photo_id,))
    db.commit()
    remove_photo_files([photo["filename"]])
    return "", 204


# ─────────────────────────────────────────────
# 통계 · 내보내기
# ─────────────────────────────────────────────
@app.get("/api/stats")
def stats():
    db = get_db()
    trips = [dict(r) for r in db.execute("SELECT * FROM trips ORDER BY start_date")]
    total_km = 0
    for t in trips:
        prev = HOME
        for p in places_of(t["id"]):  # 서울 → 첫 장소 → 다음 장소 … 순서로 이동했다고 본다
            total_km += distance_km(prev, p)
            prev = p
    by_year = [dict(r) for r in db.execute(
        """SELECT substr(t.start_date, 1, 4) AS year, COUNT(DISTINCT t.id) AS trips, COUNT(p.id) AS places
           FROM trips t LEFT JOIN places p ON p.trip_id = t.id
           GROUP BY year ORDER BY year""")]
    by_country = [dict(r) for r in db.execute(
        "SELECT country, COUNT(*) AS places FROM places GROUP BY country ORDER BY places DESC, country")]
    return jsonify({
        "trip_count": len(trips),
        "place_count": db.execute("SELECT COUNT(*) FROM places").fetchone()[0],
        "photo_count": db.execute("SELECT COUNT(*) FROM photos").fetchone()[0],
        "country_count": len(by_country),
        "total_km": round(total_km),
        "by_year": by_year,
        "by_country": by_country,
    })


@app.get("/api/export")
def export_data():
    """모든 여행·장소·사진 정보를 JSON 파일로 내려받는다."""
    data = []
    for row in get_db().execute("SELECT id FROM trips ORDER BY start_date"):
        trip = trip_full(row["id"])
        for p in trip["places"]:
            p["photos"] = photos_of(p["id"])
        data.append(trip)
    body = json.dumps({"exported_at": now(), "home": HOME, "trips": data}, ensure_ascii=False, indent=2)
    return Response(body, mimetype="application/json",
                    headers={"Content-Disposition": "attachment; filename=travel-globe-export.json"})


if __name__ == "__main__":
    init_db()
    print("MY TRAVEL GLOBE 실행 중 → http://localhost:5000  (종료: Ctrl+C)")
    app.run(debug=True, port=5000)
