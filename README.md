# MY TRAVEL GLOBE

다녀온 여행을 3D 지구본 위에 기록하는 여행 사진첩 웹 애플리케이션이다.
여행을 만들고, 들른 도시를 지구본에서 클릭해 등록하고, 그 장소에 사진을 올린다.
모든 데이터는 Flask 서버를 거쳐 SQLite에 저장되므로 서버를 껐다 켜도 남아 있다.

## 설치 및 실행

1. Python 3.10 이상을 설치한다.
2. 이 폴더에서 필요한 패키지를 설치한다.
   ```
   pip install -r requirements.txt
   ```
3. 서버를 실행한다.
   ```
   python server.py
   ```
4. 브라우저에서 http://localhost:5000 에 접속한다.

제출본에는 `database.db`와 `static/uploads/`에 예시 여행 5개, 장소 9곳, 사진 17장이 들어 있다. 사진 출처는 `docs/사진_출처.md`에 적었다.
`database.db`가 없는 상태로 처음 실행하면 사진 없는 예시 여행 3개가 새로 만들어진다.
처음 상태로 되돌리려면 서버를 끄고 `database.db`와 `static/uploads/` 안의 사진을 지운 뒤 다시 실행한다.
지구 표면은 `static/images/earth.jpg`(NASA 블루 마블 위성 사진)를 입힌 것이다. 이 파일이 없으면 격자선 지구본으로 표시된다.

## 주요 기능

| 구분 | 내용 |
|---|---|
| 여행 | 등록 · 조회 · 수정 · 삭제 (제목, 기간, 색상, 메모) |
| 장소 | 여행에 속한 도시 등록 · 조회 · 수정 · 삭제, 지구본 클릭으로 위도·경도 입력 |
| 사진 | 장소별 사진첩, 여러 장 업로드, 끌어다 놓기, 설명 수정, 삭제 |
| 3D 지구본 | 핀, 서울에서 이어지는 경로선 애니메이션, 클릭한 장소로 카메라 이동 |
| 오프닝 | 우주 멀리서 지구로 날아와 대한민국 앞에 멈춘 뒤 화면이 차례로 나타남 (클릭하면 건너뜀) |
| 여행 재생 | 비행기가 서울에서 여행지 순서대로 날아가고 카메라가 따라감, 도착한 도시마다 사진 카드 표시 |
| 핀 미리보기 | 핀에 마우스를 올리면 그 장소의 대표 사진과 사진 수를 보여 줌 |
| 나라 이름 | 지구본 위에 한국어 나라 이름을 띄움. 멀리서는 큰 나라만, 확대할수록 작은 나라까지 보이고 지구 뒤편 이름은 숨김 |
| 사진 궤도 | 모든 사진이 지구에서 떠올라 토성 고리처럼 지구 주위를 돎, 사진을 누르면 그 장소로 이동 |
| 실시간 낮·밤 | 현재 날짜와 시각으로 태양이 머리 위에 있는 지점을 계산해 실제처럼 낮과 밤을 비춤, 항상 밝게 보기로 전환 가능 |
| 검색 · 필터 · 정렬 | 여행 제목·메모·도시·나라 검색, 연도 필터, 최신순·오래된순·이름순 |
| 통계 | 여행·도시·나라·사진 수, 총 이동 거리, 연도별·나라별 막대그래프 |
| 내보내기 | 모든 데이터를 JSON 파일로 내려받기 |
| 입력 검사 | 빈칸, 날짜 순서, 위도·경도 범위, 여행 기간 밖 방문일, 사진 형식·크기를 화면과 서버에서 모두 검사 |

## 폴더 구조

```
final-project/
├── server.py          Flask 서버 (REST API, DB, 입력 검사)
├── requirements.txt   필요한 Python 패키지
├── README.md          설치 및 실행 방법
├── database.db        SQLite 데이터 (실행하면 생김)
├── docs/
│   ├── AI_활용기록.md
│   └── 사진_출처.md
└── static/
    ├── index.html     화면 구조
    ├── style.css      디자인
    ├── app.js         화면 동작 (버튼 처리, 패널 그리기, 입력 검사)
    ├── api.js         fetch()로 서버와 통신하는 함수 모음
    ├── globe.js       three.js 3D 지구본
    ├── countries.js   지구본에 띄울 나라 이름과 위치
    ├── orbit.js       마우스로 지구본 돌리기·확대
    ├── lib/three.module.js   three.js 라이브러리 (인터넷 없이 실행되도록 포함)
    ├── images/earth.jpg   지구 지도 사진 (NASA 블루 마블)
    └── uploads/       업로드한 사진이 저장되는 곳
```

## 데이터 구조

```
trips (여행) 1 ── N places (장소) 1 ── N photos (사진)
```

| 테이블 | 열 |
|---|---|
| trips | id, title, start_date, end_date, color, memo, created_at |
| places | id, trip_id → trips.id, name, country, lat, lng, visit_date, memo, created_at |
| photos | id, place_id → places.id, filename, caption, created_at |

여행을 지우면 그 여행의 장소와 사진이 함께 지워진다. 외래 키에 `ON DELETE CASCADE`를 걸었고, 실제 사진 파일도 서버가 함께 지운다.

## REST API 명세

모든 응답은 JSON이다. 삭제 성공은 본문 없이 `204`를 돌려준다.
오류는 `{"error": "안내 메시지", "field": "틀린 입력칸"}` 형식이다.

| 메서드 | URI | 기능 | 성공 | 주요 오류 |
|---|---|---|---|---|
| GET | /api/trips?q=&year=&sort= | 여행 목록 (검색·연도·정렬, 장소 포함) | 200 | 400 |
| GET | /api/trips/{id} | 여행 하나와 장소 목록 | 200 | 404 |
| POST | /api/trips | 여행 등록 | 201 | 400 |
| PUT | /api/trips/{id} | 여행 수정 | 200 | 400, 404 |
| DELETE | /api/trips/{id} | 여행 삭제 (장소·사진 포함) | 204 | 404 |
| GET | /api/trips/{id}/places | 여행의 장소 목록 | 200 | 404 |
| POST | /api/trips/{id}/places | 장소 등록 | 201 | 400, 404 |
| GET | /api/places/{id} | 장소 하나와 사진 목록 | 200 | 404 |
| PUT | /api/places/{id} | 장소 수정 | 200 | 400, 404 |
| DELETE | /api/places/{id} | 장소 삭제 (사진 포함) | 204 | 404 |
| GET | /api/photos | 모든 사진 (장소·여행 정보 포함, 사진 궤도용) | 200 | |
| GET | /api/places/{id}/photos | 장소의 사진 목록 | 200 | 404 |
| POST | /api/places/{id}/photos | 사진 업로드 (multipart/form-data) | 201 | 400, 404, 413 |
| PUT | /api/photos/{id} | 사진 설명 수정 | 200 | 400, 404 |
| DELETE | /api/photos/{id} | 사진 삭제 | 204 | 404 |
| GET | /api/stats | 통계 | 200 | |
| GET | /api/export | 전체 데이터 JSON 파일 내려받기 | 200 | |
| GET | /api/home | 출발지(서울) 좌표 | 200 | |

### 요청 예시

```
POST /api/trips
{ "title": "홍콩 여행", "start_date": "2025-08-01", "end_date": "2025-08-05", "color": "#ff6b9d", "memo": "" }

POST /api/trips/4/places
{ "name": "홍콩", "country": "중국", "lat": 22.3193, "lng": 114.1694, "visit_date": "2025-08-02", "memo": "빅토리아 피크" }
```

## 사용 기술

HTML, CSS, JavaScript(ES 모듈), fetch(), three.js, Python Flask, SQLite
