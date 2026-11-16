/**
 * Gemini API 호출 (이 도구에서 외부로 요청을 보내는 유일한 파일: UrlFetchApp 은 여기에만 있다).
 * AI 없는 템플릿을 만들려면 이 파일과 AiModels.js, aisettings.html, 메뉴의 "AI 설정" 줄을 빼면 된다.
 *
 * - 키는 사용자별 속성(UserProperties)에 저장한다: 시트를 복사해도 따라오지 않고, 같은 시트의 다른 사용자는 읽지 못한다.
 * - 키는 서버에서만 쓴다. 화면으로 돌려주지 않고(끝 4자리만), 오류 문구에도 넣지 않는다.
 * - 보내는 내용(문장)은 화면의 미리보기를 사용자가 확인한 것이다. 이 파일은 그 문장을 그대로 전달하고 기록하지 않는다.
 * - 호출 형식(2026-10-28 공식 문서 확인): POST https://generativelanguage.googleapis.com/v1beta/models/{모델}:generateContent,
 *   키는 헤더 x-goog-api-key, 응답은 candidates[0].content.parts[].text (thought 가 true 인 부분은 생각 요약이라 제외).
 */

var AI_KEY_PROP_ = 'stat4sw.aiKey';
var AI_MODEL_PROP_ = 'stat4sw.aiModel';
var AI_ENDPOINT_ = 'https://generativelanguage.googleapis.com/v1beta/models/';
var AI_LIST_URL_ = 'https://generativelanguage.googleapis.com/v1beta/models';
var AI_TEST_PROMPT_ = '연결 시험입니다. "연결 성공"이라고만 답하세요.';
var AI_MODEL_HELP_ = '예시(gemini-3.1-flash-lite)를 참고해 다시 입력하세요. 모델 이름은 Google AI Studio의 모델 목록에서 확인하거나 "내 키로 쓸 수 있는 모델 불러오기"로 볼 수 있습니다.';
var AI_MODEL_FORMAT_ = '모델 이름이 올바르지 않습니다. 영문 소문자, 숫자, 점(.), 하이픈(-)만 쓰고 60자 이내로 입력하세요. 예: gemini-3.1-flash-lite';
var AI_MAX_PROMPT_CHARS_ = 20000;      // 화면의 한도(약 6,000자)보다 넉넉하게: 사용자가 미리보기를 고쳐 쓸 수 있다
var AI_MAX_OUTPUT_TOKENS_ = 8192;      // 생각(thinking) 토큰도 이 한도에 포함된다고 해서 넉넉히 둔다
var AI_SETTINGS_PATH_ = '메뉴 Stat4SW 통계분석 > 설정·관리 > AI 설정';

/** AiModels.js 의 목록과 검사. Apps Script 에서는 전역이고 Node 테스트에서는 require 로 가져온다 */
function aiModelsDeps_() {
  return typeof module !== 'undefined' ? require('./AiModels.js') : { AI_MODELS_: AI_MODELS_, AI_DEFAULT_MODEL_: AI_DEFAULT_MODEL_, aiNormalizeModel_: aiNormalizeModel_ };
}

/* ---------- 순수 함수 (Node 테스트) ---------- */

/** API 키 모양 검사 (영문·숫자·_-. 20~256자). 실제로 유효한지는 연결 시험으로만 알 수 있다 */
function aiKeyLooksValid_(key) {
  return typeof key === 'string' && /^[A-Za-z0-9_.\-]{20,256}$/.test(key);
}

/** 문자열에서 키를 지운다 (오류 문구에 키가 섞여 나가지 않게) */
function aiScrubKey_(text, key) {
  var s = String(text === undefined || text === null ? '' : text);
  if (key && key.length >= 8) s = s.split(key).join('***');
  return s;
}

/** generateContent 요청. 키는 주소가 아니라 헤더로 보낸다 (주소는 기록에 남을 수 있다). 모델 이름은 주소에 들어가므로 모양을 검사한다 */
function aiBuildRequest_(model, key, prompt) {
  var id = aiModelsDeps_().aiNormalizeModel_(model);
  if (!id) throw new Error(AI_MODEL_FORMAT_);
  return {
    url: AI_ENDPOINT_ + id + ':generateContent',
    options: {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': key },
      payload: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: AI_MAX_OUTPUT_TOKENS_ }
      }),
      muteHttpExceptions: true
    }
  };
}

function aiShort_(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n) + '…' : s;
}

/** HTTP 오류를 사용자용 안내로 바꾼다 → { ok: false, kind, message } */
function aiHttpError_(code, data, key) {
  var err = data && data.error ? data.error : {};
  var raw = aiScrubKey_(err.message || '', key);
  var detail = raw ? ' (구글의 안내: ' + aiShort_(raw, 160) + ')' : '';
  var keyBad = /API key not valid|API_KEY_INVALID|API key.*(expired|invalid)|invalid.*API key/i.test(raw) || /API_KEY_INVALID/.test(JSON.stringify(err.details || ''));
  if (code === 401 || (code === 400 && keyBad)) {
    return { ok: false, kind: 'key', message: 'API 키가 올바르지 않거나 만료되었습니다. ' + AI_SETTINGS_PATH_ + '에서 키를 다시 입력하세요.' };
  }
  if (code === 403 && /leaked|유출/i.test(raw)) {
    return { ok: false, kind: 'key', message: '이 API 키는 유출된 것으로 신고되어 막혔습니다. 새 키를 만들어 ' + AI_SETTINGS_PATH_ + '에서 바꾸세요.' };
  }
  if (code === 403) {
    return { ok: false, kind: 'forbidden', message: '이 키로는 선택한 모델을 쓸 수 없습니다 (403). 새 API 키는 2.5 모델이 거부될 수 있으니 ' + AI_SETTINGS_PATH_ + '에서 3.5 Flash-Lite 같은 다른 모델을 골라 보세요. 결제·무료 사용 설정이나 지역 제한일 수도 있습니다.' + detail };
  }
  if (code === 404) {
    return { ok: false, kind: 'model', message: '선택한 모델을 찾을 수 없거나 이 키로는 쓸 수 없습니다 (404). ' + AI_SETTINGS_PATH_ + '에서 다른 모델을 골라 보세요.' + detail };
  }
  if (code === 429) {
    return { ok: false, kind: 'quota', message: '사용 한도에 걸렸습니다 (429). 잠시 뒤에 다시 시도하세요. 계속되면 무료 사용 한도를 넘었을 수 있으니 구글 AI 스튜디오에서 한도와 결제 설정을 확인하거나 다른 모델을 고르세요.' + detail };
  }
  if (code === 400) {
    return { ok: false, kind: 'bad', message: 'AI 서비스가 요청을 받아들이지 않았습니다 (400). 문장이 너무 길거나 모델이 지원하지 않는 형식일 수 있습니다. 다른 모델을 골라 보세요.' + detail };
  }
  if (code === 408 || code >= 500) {
    return { ok: false, kind: 'busy', message: 'AI 서비스가 일시적으로 바쁘거나 응답하지 못했습니다 (' + code + '). 잠시 뒤에 다시 시도하세요.' };
  }
  return { ok: false, kind: 'http', message: 'AI 서비스 오류가 났습니다 (' + code + ').' + detail };
}

/**
 * 응답을 읽는다 → { ok: true, text, warning } 또는 { ok: false, kind, message }.
 * 생각 요약(thought: true)은 제외하고 답 글만 모은다.
 */
function aiParseResponse_(code, body, key) {
  var data = null;
  try { data = JSON.parse(body); } catch (e) { data = null; }
  if (code < 200 || code >= 300) return aiHttpError_(code, data, key);
  if (!data || typeof data !== 'object') return { ok: false, kind: 'parse', message: 'AI 서비스의 응답을 읽지 못했습니다. 다시 시도하거나 다른 모델을 골라 보세요.' };
  var block = data.promptFeedback && data.promptFeedback.blockReason;
  if (block) return { ok: false, kind: 'blocked', message: 'AI 서비스가 이 내용에는 답하지 않았습니다 (' + block + '). 변수 이름이나 표의 내용을 줄이거나 변수 이름 가리기를 켜고 다시 시도하세요.' };
  var cand = data.candidates && data.candidates[0];
  var parts = cand && cand.content && cand.content.parts ? cand.content.parts : [];
  var text = parts.filter(function (p) { return p && p.thought !== true && typeof p.text === 'string'; })
    .map(function (p) { return p.text; }).join('').trim();
  var reason = cand && cand.finishReason;
  if (!text) {
    if (reason === 'MAX_TOKENS') return { ok: false, kind: 'truncated', message: 'AI가 생각하는 데 길이 한도를 다 써서 답을 만들지 못했습니다. 다시 시도하거나 다른 모델을 골라 보세요.' };
    if (reason === 'SAFETY' || reason === 'PROHIBITED_CONTENT' || reason === 'BLOCKLIST') return { ok: false, kind: 'blocked', message: 'AI 서비스가 안전 규칙 때문에 답을 만들지 않았습니다 (' + reason + ').' };
    return { ok: false, kind: 'empty', message: 'AI가 빈 답을 돌려주었습니다. 다시 시도하거나 다른 모델을 골라 보세요.' };
  }
  return { ok: true, text: text, warning: reason === 'MAX_TOKENS' ? '답이 길이 한도에서 끊겼을 수 있습니다.' : '' };
}

/** 모델 목록 요청 (models.list): 키는 헤더, 한 번에 최대 1000개 */
function aiBuildListRequest_(key, pageToken) {
  return {
    url: AI_LIST_URL_ + '?pageSize=1000' + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''),
    options: { method: 'get', headers: { 'x-goog-api-key': key }, muteHttpExceptions: true }
  };
}

/** 글을 만드는 모델만 남기기 위해 뺄 이름: 이미지·음성·실시간·임베딩 등 해석 문장에 쓸 수 없는 것 */
var AI_LIST_SKIP_ = /image|tts|live|audio|embedding|robotics|transcribe|computer-use|omni|lyria|imagen|translate|banana|veo|aqa/;

/** 모델 목록 응답을 읽는다 → { ok: true, models: [{ id, label }], next } 또는 { ok: false, kind, message }. generateContent 를 지원하는 글 모델만 */
function aiParseModelList_(code, body, key) {
  var data = null;
  try { data = JSON.parse(body); } catch (e) { data = null; }
  if (code < 200 || code >= 300) return aiHttpError_(code, data, key);
  if (!data || typeof data !== 'object' || !Array.isArray(data.models)) return { ok: false, kind: 'parse', message: '모델 목록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.' };
  var norm = aiModelsDeps_().aiNormalizeModel_;
  var models = [];
  data.models.forEach(function (m) {
    if (!m || typeof m.name !== 'string') return;
    var id = norm(m.name);
    if (!id || id.indexOf('gemini-') !== 0 || AI_LIST_SKIP_.test(id)) return;
    var methods = m.supportedGenerationMethods;
    if (Array.isArray(methods) && methods.indexOf('generateContent') < 0) return;
    models.push({ id: id, label: typeof m.displayName === 'string' && m.displayName ? m.displayName : id });
  });
  return { ok: true, models: models, next: typeof data.nextPageToken === 'string' ? data.nextPageToken : '' };
}

/* ---------- 설정 (사용자별 속성) ---------- */

function aiGetKey_() {
  try { return PropertiesService.getUserProperties().getProperty(AI_KEY_PROP_) || ''; } catch (e) { return ''; }
}

function aiGetModel_() {
  var m = '';
  try { m = PropertiesService.getUserProperties().getProperty(AI_MODEL_PROP_) || ''; } catch (e) { m = ''; }
  var d = aiModelsDeps_();
  return d.aiNormalizeModel_(m) || d.AI_DEFAULT_MODEL_;
}

/** 화면에 보여 줄 설정: 키는 있는지와 끝 4자리만 (키 자체는 절대 돌려주지 않는다) */
function aiSettingsInfo_() {
  var key = aiGetKey_();
  return {
    hasKey: !!key,
    keyTail: key ? key.slice(-4) : '',
    model: aiGetModel_(),
    models: aiModelsDeps_().AI_MODELS_.map(function (m) { return { id: m.id, label: m.label, note: m.note }; })
  };
}

function getAiSettings() { return aiSettingsInfo_(); }

function saveAiKey(key) {
  var k = String(key === undefined || key === null ? '' : key).trim();
  if (!aiKeyLooksValid_(k)) throw new Error('API 키 모양이 올바르지 않습니다. 구글 AI 스튜디오에서 만든 키를 그대로 붙여 넣으세요 (영문·숫자·_-. 20자 이상, 공백 없음).');
  PropertiesService.getUserProperties().setProperty(AI_KEY_PROP_, k);
  return aiSettingsInfo_();
}

function deleteAiKey() {
  PropertiesService.getUserProperties().deleteProperty(AI_KEY_PROP_);
  return aiSettingsInfo_();
}

/**
 * 설정 창의 "모델 저장": 이름 모양을 검사하고, 키가 있으면 저장 전에 짧게 호출해 본다.
 * 없는 모델(404)이나 접근 불가(403)는 저장하지 않고 이유를 알려 준다. 키 문제·한도·네트워크처럼 모델 탓이 아닌 실패는
 * 확인하지 못했다는 안내와 함께 저장한다. 돌려주는 값: { saved, message, settings }
 */
function saveAiModel(input) {
  var id = aiModelsDeps_().aiNormalizeModel_(input);
  if (!id) throw new Error(AI_MODEL_FORMAT_);
  var key = aiGetKey_();
  var note;
  if (!key) {
    note = '키가 아직 없어 연결은 확인하지 못했습니다.';
  } else {
    var r = aiCallGemini_(AI_TEST_PROMPT_, id, key);
    if (!r.ok && r.kind === 'model') return { saved: false, message: '이 이름의 모델을 찾을 수 없습니다. ' + AI_MODEL_HELP_, settings: aiSettingsInfo_() };
    if (!r.ok && r.kind === 'forbidden') return { saved: false, message: r.message, settings: aiSettingsInfo_() };
    note = r.ok ? '연결을 확인했습니다.' : '지금은 연결을 확인하지 못했지만 저장했습니다 (' + aiShort_(r.message, 120) + ')';
  }
  PropertiesService.getUserProperties().setProperty(AI_MODEL_PROP_, id);
  return { saved: true, message: '모델을 "' + id + '"(으)로 저장했습니다. ' + note, settings: aiSettingsInfo_() };
}

/* ---------- 호출 ---------- */

/** 실제 호출 (UrlFetchApp). 실패는 던지지 않고 { ok: false, kind, message } 로 돌려준다 */
function aiCallGemini_(prompt, model, key) {
  var req = aiBuildRequest_(model, key, prompt);
  var resp;
  try {
    resp = UrlFetchApp.fetch(req.url, req.options);
  } catch (e) {
    return { ok: false, kind: 'network', message: 'AI 서비스에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요. (' + aiShort_(aiScrubKey_(e && e.message ? e.message : e, key), 120) + ')' };
  }
  return aiParseResponse_(resp.getResponseCode(), resp.getContentText(), key);
}

/**
 * 분석 창에서 호출: 미리보기에 있던 문장을 AI 에게 보내고 답을 돌려준다.
 * 키가 없거나 호출이 실패하면 사용자용 문구로 오류를 던진다 (화면에 그대로 보인다).
 */
function aiAsk(prompt) {
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('AI에게 보낼 문장이 비어 있습니다.');
  if (prompt.length > AI_MAX_PROMPT_CHARS_) throw new Error('보낼 문장이 너무 깁니다 (' + prompt.length + '자, 한도 ' + AI_MAX_PROMPT_CHARS_ + '자). 포함할 표를 줄여 주세요.');
  var key = aiGetKey_();
  if (!key) throw new Error('AI 키가 설정되지 않았습니다. ' + AI_SETTINGS_PATH_ + '에서 키를 입력하세요. 키 없이는 "문장 복사"로 다른 AI에 붙여 넣을 수 있습니다.');
  var model = aiGetModel_();
  var r = aiCallGemini_(prompt, model, key);
  if (!r.ok) throw new Error(r.message);
  return { text: r.text, warning: r.warning, model: model };
}

/**
 * 설정 창의 "연결 시험": 짧은 문장으로 키와 모델이 되는지 확인한다 (저장하지 않는다).
 * 입력한 모델 이름을 주면 그 이름으로, 없으면 저장된 모델로 시험한다. 실패해도 던지지 않고 결과를 돌려준다
 */
function aiTestConnection(modelInput) {
  var key = aiGetKey_();
  var model = aiGetModel_();
  if (modelInput !== undefined && modelInput !== null && String(modelInput).trim() !== '') {
    model = aiModelsDeps_().aiNormalizeModel_(String(modelInput));
    if (!model) return { ok: false, model: String(modelInput).slice(0, 60), message: AI_MODEL_FORMAT_ };
  }
  if (!key) return { ok: false, model: model, message: '키가 아직 저장되지 않았습니다.' };
  var r = aiCallGemini_(AI_TEST_PROMPT_, model, key);
  if (!r.ok) return { ok: false, model: model, message: r.message };
  return { ok: true, model: model, message: '연결되었습니다. 응답: ' + aiShort_(r.text, 60) };
}

/**
 * 설정 창의 "내 키로 쓸 수 있는 모델 불러오기": models.list 를 불러 글을 만드는 모델의 이름을 돌려준다 (추천 목록 채우기용).
 * 실패해도 던지지 않고 { ok: false, message } 로 알려 준다
 */
function aiListModels() {
  var key = aiGetKey_();
  if (!key) return { ok: false, message: '키가 아직 저장되지 않았습니다.' };
  var all = [], seen = {}, token = '';
  for (var page = 0; page < 5; page++) {
    var req = aiBuildListRequest_(key, token);
    var resp;
    try {
      resp = UrlFetchApp.fetch(req.url, req.options);
    } catch (e) {
      return { ok: false, message: 'AI 서비스에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요. (' + aiShort_(aiScrubKey_(e && e.message ? e.message : e, key), 120) + ')' };
    }
    var r = aiParseModelList_(resp.getResponseCode(), resp.getContentText(), key);
    if (!r.ok) return { ok: false, message: r.message };
    r.models.forEach(function (m) { if (!seen[m.id]) { seen[m.id] = true; all.push(m); } });
    token = r.next;
    if (!token) break;
  }
  all.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
  if (!all.length) return { ok: false, message: '이 키로 쓸 수 있는 글 모델이 목록에 없습니다. 모델 이름을 직접 입력해 보세요.' };
  return { ok: true, models: all.slice(0, 60) };
}

if (typeof module !== 'undefined') {
  module.exports = {
    aiKeyLooksValid_: aiKeyLooksValid_, aiScrubKey_: aiScrubKey_, aiBuildRequest_: aiBuildRequest_, aiParseResponse_: aiParseResponse_,
    aiHttpError_: aiHttpError_, aiBuildListRequest_: aiBuildListRequest_, aiParseModelList_: aiParseModelList_, aiListModels: aiListModels, aiSettingsInfo_: aiSettingsInfo_, getAiSettings: getAiSettings, saveAiKey: saveAiKey,
    deleteAiKey: deleteAiKey, saveAiModel: saveAiModel, aiAsk: aiAsk, aiTestConnection: aiTestConnection, aiCallGemini_: aiCallGemini_,
    AI_MAX_PROMPT_CHARS_: AI_MAX_PROMPT_CHARS_, AI_ENDPOINT_: AI_ENDPOINT_
  };
}
