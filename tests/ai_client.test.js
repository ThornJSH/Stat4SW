const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../src/AiModels.js');
const C = require('../src/AiClient.js');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const KEY = 'AIzaSyTESTKEY_abcdefghijklmnopqrstuv12345';   // 시험용 가짜 키

/** 사용자 속성과 UrlFetchApp 을 흉내 낸다. fetch 는 요청을 기록하고 정해 둔 응답을 차례로 돌려준다 */
function withMocks(fn, replies) {
  const store = {};
  const calls = [];
  const queue = (replies || []).slice();
  const prevP = global.PropertiesService, prevU = global.UrlFetchApp;
  global.PropertiesService = { getUserProperties: () => ({
    getProperty: k => (k in store ? store[k] : null),
    setProperty: (k, v) => { store[k] = String(v); },
    deleteProperty: k => { delete store[k]; }
  }) };
  global.UrlFetchApp = { fetch: (url, options) => {
    calls.push({ url, options });
    const r = queue.length ? queue.shift() : { code: 200, body: okBody('기본 답') };
    if (r.throws) throw new Error(r.throws);
    return { getResponseCode: () => r.code, getContentText: () => r.body };
  } };
  try { return fn({ store, calls }); } finally { global.PropertiesService = prevP; global.UrlFetchApp = prevU; }
}
const okBody = (text, extra) => JSON.stringify(Object.assign({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }, extra || {}));
const errBody = (code, status, message, details) => JSON.stringify({ error: { code, status, message, details } });
const listBody = (models, next) => JSON.stringify({ models, nextPageToken: next });
const mdl = (name, methods, displayName) => ({ name: 'models/' + name, displayName: displayName || name, supportedGenerationMethods: methods || ['generateContent', 'countTokens'] });

/* ---------- 모델 이름과 추천 목록 ---------- */

test('모델 이름 검사: 모양이 맞는 이름만 받고 앞의 models/ 는 떼며 / ? # 공백 대문자 한글 빈 값은 거부한다', () => {
  const ok = [['gemini-3.1-flash-lite', 'gemini-3.1-flash-lite'], ['  gemini-3.5-flash-lite  ', 'gemini-3.5-flash-lite'], ['models/gemini-3.8-flash', 'gemini-3.8-flash'],
    ['gemini-9.9-future-model', 'gemini-9.9-future-model'], ['a', 'a'], ['0x', '0x'], ['g' + 'x'.repeat(59), 'g' + 'x'.repeat(59)]];
  ok.forEach(([input, id]) => assert.equal(M.aiNormalizeModel_(input), id, input));
  const bad = ['', '   ', 'Gemini-3.1', 'gemini 3.1', 'gemini/3.1', 'models/a/b', 'gemini-3.1?x=1', 'gemini#3', 'gemini:generateContent', '../evil', '-gemini', '.gemini', 'gemini_3',
    '제미나이', 'g' + 'x'.repeat(60), 'models/', null, undefined, 42, {}];
  bad.forEach(x => assert.equal(M.aiNormalizeModel_(x), null, String(x)));
});

test('추천 목록과 기본값: 사용자가 정한 7개, 기본은 3.1 Flash-Lite, 모두 이름 검사를 통과한다 (목록은 추천일 뿐 입력을 제한하지 않는다)', () => {
  assert.deepEqual(M.AI_MODELS_.map(m => m.id), [
    'gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash']);
  assert.equal(M.AI_DEFAULT_MODEL_, 'gemini-3.1-flash-lite');
  assert.ok(M.AI_MODELS_.find(m => m.id === M.AI_DEFAULT_MODEL_).label.includes('기본'));
  M.AI_MODELS_.forEach(m => assert.ok(m.label && M.aiNormalizeModel_(m.id) === m.id, m.id));
  assert.match(M.AI_MODELS_[0].note, /새 API 키로는 거부될 수 있습니다/);       // 2.5 는 새 키에서 거부될 수 있다는 안내
});

/* ---------- 요청과 응답 (순수 함수) ---------- */

test('aiKeyLooksValid_: 영문·숫자·_-. 20~256자만', () => {
  assert.ok(C.aiKeyLooksValid_(KEY));
  ['', 'short', 'a b'.repeat(10), KEY + ' ', 'AIza' + '가'.repeat(30), 'x'.repeat(257), null, 123].forEach(k => assert.equal(C.aiKeyLooksValid_(k), false, String(k)));
  assert.ok(C.aiKeyLooksValid_('x'.repeat(256)));
});

test('aiBuildRequest_: 추천 목록과 직접 입력한 이름의 주소, 키는 헤더에만, 문장은 본문에, 생성 옵션은 출력 한도만', () => {
  const names = M.AI_MODELS_.map(m => m.id).concat(['gemini-9.9-future-model']);
  names.forEach(id => {
    const r = C.aiBuildRequest_(id, KEY, '문장 "하나"\n둘');
    assert.equal(r.url, 'https://generativelanguage.googleapis.com/v1beta/models/' + id + ':generateContent');
    assert.ok(!r.url.includes(KEY) && !r.url.includes('key='), '키가 주소에 있음');
    assert.equal(r.options.headers['x-goog-api-key'], KEY);
    assert.equal(r.options.method, 'post');
    assert.equal(r.options.contentType, 'application/json');
    assert.equal(r.options.muteHttpExceptions, true);
    assert.ok(!r.options.payload.includes(KEY), '키가 본문에 있음');
    const body = JSON.parse(r.options.payload);
    assert.deepEqual(body.contents, [{ role: 'user', parts: [{ text: '문장 "하나"\n둘' }] }]);
    assert.deepEqual(Object.keys(body.generationConfig), ['maxOutputTokens']);       // temperature 등은 보내지 않는다 (모델 기본값)
    assert.equal(body.generationConfig.maxOutputTokens, 8192);
  });
  assert.equal(C.aiBuildRequest_('models/gemini-3.8-flash', KEY, 'x').url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  ['../evil', 'gemini-3.1?key=1', 'gemini/3', 'Gemini', '', 'gemini 3', null].forEach(x =>
    assert.throws(() => C.aiBuildRequest_(x, KEY, 'x'), /모델 이름이 올바르지 않습니다/, String(x)));
});

test('aiParseResponse_: 답 글만 모으고 생각 요약(thought)은 제외, 끊김은 경고', () => {
  const body = JSON.stringify({ candidates: [{ content: { parts: [{ text: '생각 요약', thought: true }, { text: '첫 문장. ' }, { text: '둘째 문장.' }] }, finishReason: 'STOP' }] });
  assert.deepEqual(C.aiParseResponse_(200, body, KEY), { ok: true, text: '첫 문장. 둘째 문장.', warning: '' });
  const cut = C.aiParseResponse_(200, JSON.stringify({ candidates: [{ content: { parts: [{ text: '앞부분' }] }, finishReason: 'MAX_TOKENS' }] }), KEY);
  assert.equal(cut.ok, true);
  assert.match(cut.warning, /길이 한도에서 끊겼/);
});

test('aiParseResponse_: 답이 없는 경우(생각만 하다 끊김, 안전 차단, 프롬프트 차단, 빈 답, 읽을 수 없는 응답)', () => {
  const only = JSON.stringify({ candidates: [{ content: { parts: [{ text: '생각', thought: true }] }, finishReason: 'MAX_TOKENS' }] });
  assert.equal(C.aiParseResponse_(200, only, KEY).kind, 'truncated');
  assert.equal(C.aiParseResponse_(200, JSON.stringify({ candidates: [{ finishReason: 'SAFETY' }] }), KEY).kind, 'blocked');
  const pb = C.aiParseResponse_(200, JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }), KEY);
  assert.equal(pb.kind, 'blocked');
  assert.match(pb.message, /SAFETY/);
  assert.equal(C.aiParseResponse_(200, JSON.stringify({ candidates: [] }), KEY).kind, 'empty');
  assert.equal(C.aiParseResponse_(200, JSON.stringify({ candidates: [{ content: { parts: [{ text: '   ' }] } }] }), KEY).kind, 'empty');
  assert.equal(C.aiParseResponse_(200, '<html>오류</html>', KEY).kind, 'parse');
  assert.equal(C.aiParseResponse_(200, 'null', KEY).kind, 'parse');
});

test('aiParseResponse_: HTTP 오류를 사용자용 안내로 바꾸고 키는 어디에도 넣지 않는다', () => {
  const E = (code, status, message, details) => C.aiParseResponse_(code, errBody(code, status, message, details), KEY);
  const bad = E(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', [{ reason: 'API_KEY_INVALID' }]);
  assert.equal(bad.kind, 'key');
  assert.match(bad.message, /API 키가 올바르지 않거나 만료/);
  assert.match(bad.message, /설정·관리 > AI 설정/);
  assert.equal(E(401, 'UNAUTHENTICATED', 'x').kind, 'key');
  const leaked = E(403, 'PERMISSION_DENIED', 'Your API key was reported as leaked. Please use another API key.');
  assert.equal(leaked.kind, 'key');
  assert.match(leaked.message, /유출/);
  const forbidden = E(403, 'PERMISSION_DENIED', 'Permission denied for model');
  assert.equal(forbidden.kind, 'forbidden');
  assert.match(forbidden.message, /3\.5 Flash-Lite/);
  const nf = E(404, 'NOT_FOUND', 'models/gemini-2.5-flash-lite is not found');
  assert.equal(nf.kind, 'model');
  assert.match(nf.message, /다른 모델/);
  assert.equal(E(429, 'RESOURCE_EXHAUSTED', 'Quota exceeded').kind, 'quota');
  assert.equal(E(400, 'INVALID_ARGUMENT', 'bad json').kind, 'bad');
  [408, 500, 503, 504].forEach(c => assert.equal(E(c, 'UNAVAILABLE', 'try later').kind, 'busy', String(c)));
  assert.equal(E(418, 'X', 'teapot').kind, 'http');
  assert.equal(C.aiParseResponse_(500, '<html>', KEY).kind, 'busy');            // 본문이 JSON 이 아니어도 코드로 판단
  // 구글이 메시지에 키를 되돌려 보내는 경우에도 안내문에는 키가 없다
  const echo = E(403, 'PERMISSION_DENIED', 'The key ' + KEY + ' is blocked');
  assert.ok(!JSON.stringify(echo).includes(KEY), '오류 안내에 키가 있음');
  [bad, leaked, forbidden, nf, echo].forEach(r => assert.equal(r.ok, false));
});

test('aiScrubKey_: 문자열의 키를 지운다 (짧은 값은 건드리지 않음)', () => {
  assert.equal(C.aiScrubKey_('a ' + KEY + ' b ' + KEY, KEY), 'a *** b ***');
  assert.equal(C.aiScrubKey_('abc', 'abc'), 'abc');
  assert.equal(C.aiScrubKey_(null, KEY), '');
});

/* ---------- 모델 목록 (models.list) ---------- */

test('aiBuildListRequest_: GET, 키는 헤더, 한 번에 1000개, 다음 쪽 표시는 주소에 인코딩', () => {
  const r = C.aiBuildListRequest_(KEY, '');
  assert.equal(r.url, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000');
  assert.equal(r.options.method, 'get');
  assert.equal(r.options.headers['x-goog-api-key'], KEY);
  assert.equal(r.options.muteHttpExceptions, true);
  assert.ok(!r.url.includes(KEY));
  assert.equal(C.aiBuildListRequest_(KEY, 'a b/c').url, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&pageToken=a%20b%2Fc');
});

test('aiParseModelList_: 글을 만드는 gemini 모델(generateContent 지원)만 남기고 이미지·음성·임베딩 등과 다른 회사 모델은 뺀다', () => {
  const body = listBody([
    mdl('gemini-3.1-flash-lite', null, 'Gemini 3.1 Flash-Lite'), mdl('gemini-3.5-flash-lite'), mdl('gemini-embedding-001', ['embedContent']),
    mdl('gemini-3.1-flash-image'), mdl('gemini-2.5-flash-preview-tts'), mdl('gemini-3.8-live'), mdl('imagen-4.0-generate'),
    mdl('gemini-3.8-flash', ['countTokens']), { name: 'models/gemini-9.9-nolist', displayName: '목록 필드 없음' }, { displayName: '이름 없음' }, null, mdl('Gemini-Upper')
  ], 'tok2');
  const r = C.aiParseModelList_(200, body, KEY);
  assert.equal(r.ok, true);
  assert.deepEqual(r.models.map(m => m.id), ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-9.9-nolist']);
  assert.equal(r.models[0].label, 'Gemini 3.1 Flash-Lite');
  assert.equal(r.next, 'tok2');
  assert.equal(C.aiParseModelList_(200, listBody([]), KEY).next, '');
  assert.equal(C.aiParseModelList_(200, '<html>', KEY).kind, 'parse');
  assert.equal(C.aiParseModelList_(200, JSON.stringify({ models: 'x' }), KEY).kind, 'parse');
  assert.equal(C.aiParseModelList_(403, errBody(403, 'PERMISSION_DENIED', 'no'), KEY).kind, 'forbidden');
  assert.equal(C.aiParseModelList_(400, errBody(400, 'INVALID_ARGUMENT', 'API key not valid'), KEY).kind, 'key');
});

test('aiListModels: 여러 쪽을 모아 중복을 없애고 이름순으로 돌려주며, 키가 없거나 실패하면 이유를 알려 주고 던지지 않는다', () => withMocks(({ calls }) => {
  let r = C.aiListModels();
  assert.deepEqual({ ok: r.ok, msg: /키가 아직 저장되지 않았습니다/.test(r.message) }, { ok: false, msg: true });
  assert.equal(calls.length, 0);
  C.saveAiKey(KEY);
  r = C.aiListModels();
  assert.equal(r.ok, true);
  assert.deepEqual(r.models.map(m => m.id), ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.8-flash']);   // 정렬, 중복(3.5) 한 번만
  assert.equal(calls.length, 2);
  assert.ok(calls[1].url.endsWith('&pageToken=p2'));
  assert.equal(calls[0].options.headers['x-goog-api-key'], KEY);
  r = C.aiListModels();                       // 403
  assert.deepEqual({ ok: r.ok, msg: /3\.5 Flash-Lite|쓸 수 없습니다/.test(r.message) }, { ok: false, msg: true });
  r = C.aiListModels();                       // 글 모델이 하나도 없음
  assert.equal(r.ok, false);
  assert.match(r.message, /직접 입력/);
  r = C.aiListModels();                       // 네트워크 오류에 키가 섞여도 지운다
  assert.equal(r.ok, false);
  assert.ok(r.message.includes('연결하지 못했습니다') && !r.message.includes(KEY));
}, [
  { code: 200, body: listBody([mdl('gemini-3.8-flash'), mdl('gemini-3.5-flash-lite')], 'p2') },
  { code: 200, body: listBody([mdl('gemini-3.1-flash-lite'), mdl('gemini-3.5-flash-lite'), mdl('gemini-embedding-001', ['embedContent'])]) },
  { code: 403, body: errBody(403, 'PERMISSION_DENIED', 'denied') },
  { code: 200, body: listBody([mdl('gemini-embedding-001', ['embedContent'])]) },
  { throws: 'DNS error with ' + KEY }
]));

/* ---------- 설정 (사용자별 속성) ---------- */

test('설정: 키 저장·삭제, 화면에는 끝 4자리만, 모양이 틀린 키는 거부하고 값을 되풀이하지 않는다', () => withMocks(({ store }) => {
  let info = C.getAiSettings();
  assert.deepEqual({ hasKey: info.hasKey, keyTail: info.keyTail, model: info.model }, { hasKey: false, keyTail: '', model: 'gemini-3.1-flash-lite' });
  assert.equal(info.models.length, 7);
  info = C.saveAiKey('  ' + KEY + '  ');
  assert.equal(info.hasKey, true);
  assert.equal(info.keyTail, KEY.slice(-4));
  assert.equal(store['stat4sw.aiKey'], KEY);                              // 공백은 지우고 저장
  assert.ok(!JSON.stringify(info).includes(KEY), '화면용 설정에 키가 있음');
  assert.ok(!JSON.stringify(C.getAiSettings()).includes(KEY));
  assert.throws(() => C.saveAiKey('bad key with spaces and 한글'), err => /모양이 올바르지 않습니다/.test(err.message) && !err.message.includes('한글'));
  assert.throws(() => C.saveAiKey(''), /모양이 올바르지 않습니다/);
  assert.equal(store['stat4sw.aiKey'], KEY);                              // 거부해도 기존 키는 그대로
  info = C.deleteAiKey();
  assert.equal(info.hasKey, false);
  assert.equal('stat4sw.aiKey' in store, false);
}));

test('모델 저장: 이름 모양을 검사하고(models/ 는 뗌), 키가 없으면 확인 없이 저장하며, 저장된 값이 이상하면 기본값을 쓴다', () => withMocks(({ store, calls }) => {
  let r = C.saveAiModel('gemini-3.5-flash-lite');
  assert.equal(r.saved, true);
  assert.match(r.message, /"gemini-3\.5-flash-lite"\(으\)로 저장했습니다.*키가 아직 없어/);
  assert.equal(r.settings.model, 'gemini-3.5-flash-lite');
  assert.equal(store['stat4sw.aiModel'], 'gemini-3.5-flash-lite');
  r = C.saveAiModel('models/gemini-3.8-flash');
  assert.equal(store['stat4sw.aiModel'], 'gemini-3.8-flash');
  r = C.saveAiModel('  gemini-9.9-my-future-model ');                        // 추천 목록에 없는 이름도 모양이 맞으면 받는다
  assert.equal(r.saved, true);
  assert.equal(C.getAiSettings().model, 'gemini-9.9-my-future-model');
  ['', 'Gemini', 'gemini 3', 'a/b', 'a?b=1', 'a#b', '제미나이', 'x'.repeat(61), null].forEach(x => {
    assert.throws(() => C.saveAiModel(x), /모델 이름이 올바르지 않습니다.*예: gemini-3\.1-flash-lite/, String(x));
  });
  assert.equal(store['stat4sw.aiModel'], 'gemini-9.9-my-future-model');     // 거부해도 기존 값 그대로
  assert.equal(calls.length, 0);                                            // 키가 없으면 호출하지 않는다
  store['stat4sw.aiModel'] = 'Sabotaged/../Model';
  assert.equal(C.getAiSettings().model, 'gemini-3.1-flash-lite');
}));

test('모델 저장: 키가 있으면 저장 전에 짧게 호출해 보고, 없는 모델(404)·접근 불가(403)는 저장하지 않고 그 밖의 실패는 알리고 저장한다', () => withMocks(({ store, calls }) => {
  C.saveAiKey(KEY);
  let r = C.saveAiModel('gemini-3.5-flash-lite');                    // 성공
  assert.equal(r.saved, true);
  assert.match(r.message, /연결을 확인했습니다/);
  assert.equal(store['stat4sw.aiModel'], 'gemini-3.5-flash-lite');
  assert.ok(calls[0].url.includes('/models/gemini-3.5-flash-lite:generateContent'));   // 저장하려는 이름으로 호출
  r = C.saveAiModel('gemini-typo-model');                            // 404
  assert.equal(r.saved, false);
  assert.match(r.message, /이 이름의 모델을 찾을 수 없습니다.*gemini-3\.1-flash-lite.*불러오기/);
  assert.equal(store['stat4sw.aiModel'], 'gemini-3.5-flash-lite');   // 저장하지 않음
  assert.equal(r.settings.model, 'gemini-3.5-flash-lite');
  r = C.saveAiModel('gemini-2.5-flash-lite');                        // 403
  assert.equal(r.saved, false);
  assert.match(r.message, /쓸 수 없습니다 \(403\)/);
  assert.equal(store['stat4sw.aiModel'], 'gemini-3.5-flash-lite');
  r = C.saveAiModel('gemini-3.6-flash');                             // 429: 모델 탓이 아니므로 저장하고 알림
  assert.equal(r.saved, true);
  assert.match(r.message, /확인하지 못했지만 저장했습니다.*429/);
  assert.equal(store['stat4sw.aiModel'], 'gemini-3.6-flash');
  r = C.saveAiModel('gemini-3.8-flash');                             // 키 문제
  assert.equal(r.saved, true);
  assert.match(r.message, /API 키가 올바르지 않거나/);
  assert.ok(!JSON.stringify(r).includes(KEY));
}, [
  { code: 200, body: okBody('연결 성공') },
  { code: 404, body: errBody(404, 'NOT_FOUND', 'models/gemini-typo-model is not found') },
  { code: 403, body: errBody(403, 'PERMISSION_DENIED', 'denied') },
  { code: 429, body: errBody(429, 'RESOURCE_EXHAUSTED', 'quota') },
  { code: 400, body: errBody(400, 'INVALID_ARGUMENT', 'API key not valid.', [{ reason: 'API_KEY_INVALID' }]) }
]));

/* ---------- 호출 (UrlFetchApp 흉내) ---------- */

test('aiAsk: 저장된 키와 모델로 요청하고, 미리보기 문장을 그대로 보내며 답을 돌려준다', () => withMocks(({ calls }) => {
  C.saveAiModel('gemini-3.8-flash');
  C.saveAiKey(KEY);
  const r = C.aiAsk('결과를 쉽게 설명해 주세요.\n[분석] t검정');
  assert.deepEqual(r, { text: '정상 답변', warning: '', model: 'gemini-3.8-flash' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  assert.equal(calls[0].options.headers['x-goog-api-key'], KEY);
  assert.equal(JSON.parse(calls[0].options.payload).contents[0].parts[0].text, '결과를 쉽게 설명해 주세요.\n[분석] t검정');
}, [{ code: 200, body: okBody('정상 답변') }]));

test('aiAsk: 모델을 고르지 않았으면 기본 모델(3.1 Flash-Lite)로 호출한다', () => withMocks(({ calls }) => {
  C.saveAiKey(KEY);
  const r = C.aiAsk('안녕');
  assert.equal(r.model, 'gemini-3.1-flash-lite');
  assert.ok(calls[0].url.includes('/models/gemini-3.1-flash-lite:generateContent'));
}));

test('aiAsk: 입력 검증(빈 문장, 너무 긴 문장, 키 없음)은 호출 전에 막고 호출하지 않는다', () => withMocks(({ calls }) => {
  assert.throws(() => C.aiAsk(''), /비어 있습니다/);
  assert.throws(() => C.aiAsk('   '), /비어 있습니다/);
  assert.throws(() => C.aiAsk(null), /비어 있습니다/);
  assert.throws(() => C.aiAsk({ a: 1 }), /비어 있습니다/);
  assert.throws(() => C.aiAsk('안녕'), /AI 키가 설정되지 않았습니다.*AI 설정.*문장 복사/);
  C.saveAiKey(KEY);
  assert.throws(() => C.aiAsk('가'.repeat(C.AI_MAX_PROMPT_CHARS_ + 1)), /너무 깁니다/);
  assert.equal(calls.length, 0);
}));

test('aiAsk: 호출 실패는 사용자용 문구로 던지고 키가 새지 않는다', () => withMocks(({ calls }) => {
  C.saveAiKey(KEY);
  assert.throws(() => C.aiAsk('x'), err => /API 키가 올바르지 않거나 만료/.test(err.message));
  assert.throws(() => C.aiAsk('x'), err => /429|한도/.test(err.message));
  assert.throws(() => C.aiAsk('x'), err => /연결하지 못했습니다/.test(err.message) && !err.message.includes(KEY));
  assert.throws(() => C.aiAsk('x'), err => /빈 답/.test(err.message));
  assert.equal(calls.length, 4);
}, [
  { code: 400, body: errBody(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.') },
  { code: 429, body: errBody(429, 'RESOURCE_EXHAUSTED', 'quota') },
  { throws: 'DNS error for host with ' + KEY },
  { code: 200, body: JSON.stringify({ candidates: [] }) }
]));

test('aiTestConnection: 키가 없으면 안내, 저장된 모델 또는 입력한 이름으로 시험(저장하지 않음), 잘못된 이름은 호출하지 않고 안내, 실패해도 던지지 않는다', () => withMocks(({ store, calls }) => {
  let r = C.aiTestConnection();
  assert.equal(r.ok, false);
  assert.match(r.message, /키가 아직 저장되지 않았습니다/);
  assert.equal(calls.length, 0);
  C.saveAiKey(KEY);
  r = C.aiTestConnection();
  assert.deepEqual({ ok: r.ok, model: r.model }, { ok: true, model: 'gemini-3.1-flash-lite' });
  assert.match(r.message, /연결되었습니다. 응답: 연결 성공/);
  r = C.aiTestConnection('models/gemini-3.5-flash-lite');             // 입력한 이름으로 시험
  assert.deepEqual({ ok: r.ok, model: r.model }, { ok: true, model: 'gemini-3.5-flash-lite' });
  assert.ok(calls[1].url.includes('/models/gemini-3.5-flash-lite:generateContent'));
  assert.equal('stat4sw.aiModel' in store, false);                    // 시험만 하고 저장하지 않는다
  r = C.aiTestConnection('gemini-nope');
  assert.equal(r.ok, false);
  assert.match(r.message, /찾을 수 없거나/);
  const before = calls.length;
  r = C.aiTestConnection('Bad Name/1');
  assert.equal(r.ok, false);
  assert.match(r.message, /모델 이름이 올바르지 않습니다/);
  assert.equal(calls.length, before);                                 // 모양이 틀리면 호출하지 않는다
  assert.equal(JSON.parse(calls[0].options.payload).contents[0].parts[0].text.includes('연결 성공'), true);
  assert.ok(!JSON.stringify(calls.map(c => c.options.payload)).includes(KEY));
}, [{ code: 200, body: okBody('연결 성공') }, { code: 200, body: okBody('연결 성공') }, { code: 404, body: errBody(404, 'NOT_FOUND', 'model not found') }]));

/* ---------- 화면·메뉴 연결과 안전 점검 ---------- */

test('연결: 메뉴 AI 설정, 설정 창이 부르는 서버 함수, 분석 창이 부르는 서버 함수가 모두 있다', () => {
  const menu = read('src/Menu.js');
  assert.ok(menu.includes(".addItem('AI 설정 (키, 모델)', 'openAiSettings')") && menu.includes('function openAiSettings()'));
  assert.ok(menu.includes("createHtmlOutputFromFile('aisettings')"));
  const server = fs.readdirSync(path.join(__dirname, '..', 'src')).filter(f => f.endsWith('.js')).map(f => read('src/' + f)).join('\n');
  const html = read('src/aisettings.html');
  const used = new Set(), re = /\.(getAiSettings|saveAiKey|deleteAiKey|saveAiModel|aiTestConnection|aiListModels|aiAsk|openAiSettings)\(/g;
  for (const src of [html, read('src/client.html')]) { let m; while ((m = re.exec(src))) used.add(m[1]); }
  assert.deepEqual([...used].sort(), ['aiAsk', 'aiListModels', 'aiTestConnection', 'deleteAiKey', 'getAiSettings', 'openAiSettings', 'saveAiKey', 'saveAiModel']);
  used.forEach(fn => assert.ok(new RegExp('function ' + fn + '\\(').test(server), fn + ' 서버 함수가 없음'));
  assert.ok(html.includes('type="password"') && html.includes('autocomplete="off"'));
  // 모델은 직접 입력 + 추천 목록(datalist), 저장·시험·불러오기 단추, 기본값과 입력 예시
  ['id="model" type="text" list="modelList"', '<datalist id="modelList">', 'id="saveModel"', 'id="test"', 'id="load"', '내 키로 쓸 수 있는 모델 불러오기', 'gemini-3.1-flash-lite', 'Google AI Studio'].forEach(x => assert.ok(html.includes(x), x));
  assert.ok(!/<select/.test(html), '모델은 고정 드롭다운이 아니라 입력란이어야 함');
});

test('안전: 외부 호출은 AiClient.js 에만 있고, 키·문장을 기록하지 않으며, 화면 코드는 직접 외부로 요청하지 않는다', () => {
  const dir = path.join(__dirname, '..', 'src');
  const files = fs.readdirSync(dir).filter(f => /\.(js|html)$/.test(f));
  files.forEach(f => {
    const src = read('src/' + f);
    if (f === 'AiClient.js') assert.ok(/UrlFetchApp\.fetch\(/.test(src));
    else assert.ok(!/UrlFetchApp/.test(src), f + ' 에 UrlFetchApp');
    if (f.endsWith('.html')) assert.ok(!/XMLHttpRequest|\bfetch\(|navigator\.sendBeacon|new WebSocket/.test(src), f + ' 가 직접 요청함');
  });
  const ai = read('src/AiClient.js');
  assert.ok(!/console\.|Logger\./.test(ai), 'AiClient.js 가 기록을 남김');
  assert.ok(!/getScriptProperties/.test(ai), '키를 스크립트 속성에 저장하면 안 됨 (사용자별 속성만)');
  assert.ok(!/\?key=|&key=/.test(ai), '키를 주소에 넣으면 안 됨');
  assert.ok(!/key:\s*aiGetKey_/.test(ai));
});
