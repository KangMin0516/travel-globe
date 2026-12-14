// 서버와 통신하는 코드는 모두 이 파일에 모은다.
// fetch()로 Flask REST API에 요청을 보내고, JSON 응답을 돌려준다.

async function request(method, url, body) {
  const options = { method, headers: {} };
  if (body instanceof FormData) {
    options.body = body; // 사진 업로드: Content-Type은 브라우저가 알아서 multipart로 붙인다
  } else if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  const res = await fetch(url, options);
  if (res.status === 204) return null; // 삭제 성공: 본문 없음

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // 서버가 보낸 {"error": "...", "field": "..."}를 그대로 오류로 던진다
    const err = new Error(data.error || `요청이 실패했습니다 (${res.status})`);
    err.status = res.status;
    err.field = data.field;
    throw err;
  }
  return data;
}

export const api = {
  getHome: () => request('GET', '/api/home'),

  // 여행
  getTrips: (params) => request('GET', '/api/trips?' + new URLSearchParams(params)),
  getTrip: (id) => request('GET', `/api/trips/${id}`),
  createTrip: (data) => request('POST', '/api/trips', data),
  updateTrip: (id, data) => request('PUT', `/api/trips/${id}`, data),
  deleteTrip: (id) => request('DELETE', `/api/trips/${id}`),

  // 장소
  getPlace: (id) => request('GET', `/api/places/${id}`),
  createPlace: (tripId, data) => request('POST', `/api/trips/${tripId}/places`, data),
  updatePlace: (id, data) => request('PUT', `/api/places/${id}`, data),
  deletePlace: (id) => request('DELETE', `/api/places/${id}`),

  // 사진
  uploadPhoto: (placeId, formData) => request('POST', `/api/places/${placeId}/photos`, formData),
  updatePhoto: (id, data) => request('PUT', `/api/photos/${id}`, data),
  deletePhoto: (id) => request('DELETE', `/api/photos/${id}`),

  // 통계
  getStats: () => request('GET', '/api/stats'),
  getAllPhotos: () => request('GET', '/api/photos'),   // 사진 궤도 갤러리
};
