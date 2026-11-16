/**
 * AI 해석에 쓸 Gemini 모델: 추천 목록과 기본값, 모델 이름 검사.
 * 모델 이름은 자주 바뀌므로 화면에서는 이름을 직접 입력할 수 있고(이 목록은 추천일 뿐 입력을 제한하지 않는다),
 * 서버는 입력값이 호출 주소에 들어가므로 모양만 검사한다 (aiNormalizeModel_).
 * 이 목록은 이 파일 한 곳에서만 고친다. 공식 모델 목록: https://ai.google.dev/gemini-api/docs/models
 * (2026-10-28 확인: 2.5 모델은 "과거에 써 본 사용자만 접근" 상태라 새 API 키로는 거부될 수 있다.
 *  기본값은 새 키로 쓸 수 있는 모델 중 토큰 단가가 가장 낮은 3.1 Flash-Lite — 사용자 결정.)
 */
var AI_MODELS_ = [
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', note: '예전에 써 본 사용자만 쓸 수 있습니다. 새 API 키로는 거부될 수 있습니다.' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', note: '예전에 써 본 사용자만 쓸 수 있습니다. 새 API 키로는 거부될 수 있습니다.' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash (미리보기)', note: '미리보기 모델이라 예고 없이 바뀌거나 사라질 수 있습니다.' },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite (기본)', note: '새 키로 쓸 수 있는 모델 중 토큰 단가가 가장 낮습니다.' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', note: '' },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', note: '' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', note: '' }
];

/** 처음 쓰는 모델 (사용자 결정, 2026-10-28) */
var AI_DEFAULT_MODEL_ = 'gemini-3.1-flash-lite';

/** 모델 이름 모양: 영문 소문자·숫자·점·하이픈, 60자 이내, 소문자나 숫자로 시작 (주소에 들어가므로 / ? # 공백 등은 받지 않는다) */
var AI_MODEL_RE_ = /^[a-z0-9][a-z0-9.\-]{0,59}$/;

/** 입력한 모델 이름을 검사하고 정리한다 (앞뒤 공백 제거, 앞의 "models/" 제거). 올바르지 않으면 null */
function aiNormalizeModel_(input) {
  if (typeof input !== 'string') return null;
  var s = input.trim();
  if (s.indexOf('models/') === 0) s = s.slice(7);
  return AI_MODEL_RE_.test(s) ? s : null;
}

if (typeof module !== 'undefined') {
  module.exports = { AI_MODELS_: AI_MODELS_, AI_DEFAULT_MODEL_: AI_DEFAULT_MODEL_, AI_MODEL_RE_: AI_MODEL_RE_, aiNormalizeModel_: aiNormalizeModel_ };
}
