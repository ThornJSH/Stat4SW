/**
 * 변수 계산: 역문항 처리, 문항 합계·평균, z점수, 구간 나누기, 값 바꾸기. 결과는 데이터 탭의 새 열로 쓰고 변수정의에도 등록한다.
 * 계산은 순수 함수(reverseCode, rowAggregate, zScores, binCuts, binCode, recodeParse, recodeValues, planCompute_)이고 Node에서 테스트한다.
 * 시트 읽기·쓰기(calcState, calcPlan, calcApply)는 대화상자(compute.html)에서 호출한다.
 *
 * 원칙: 원본 열은 바꾸지 않는다. 새 열 이름이 이미 있으면 거부한다. 결측(빈 칸, 결측값 코드, 계산할 수 없는 값)은 새 열에서 빈 칸이다.
 */

var CALC_MAX_VARS_ = 50;       // 한 번에 만들 수 있는 새 열의 최대 개수
var CALC_NAME_MAX_ = 60;       // 새 변수 이름의 최대 길이
var CALC_MAX_BINS_ = 30;       // 구간 나누기로 만들 수 있는 구간의 최대 개수
var CALC_SCALE_TEXT_ = { nominal: '명목', ordinal: '서열', scale: '연속' };

/* ---------- 순수 함수 ---------- */

/** 숫자(또는 숫자 문자열)면 그 수, 아니면 null */
function calcNum_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    var n = Number(v.trim());
    return isNaN(n) ? null : n;
  }
  return null;
}

/**
 * 역코딩: 새 값 = 최솟값 + 최댓값 − 값 (예: 1~5점 척도에서 1↔5, 2↔4, 3은 그대로).
 * 결측(null)은 결측으로 두고, 척도 범위(min~max) 밖의 값은 뒤집을 수 없어 결측으로 바꾸고 센다.
 * 반환: { values, outOfRange } (outOfRange: 범위 밖이라 결측이 된 건수)
 */
function reverseCode(values, min, max) {
  if (!isFinite(min) || !isFinite(max)) throw new Error('척도의 최솟값과 최댓값을 숫자로 입력하세요.');
  if (!(min < max)) throw new Error('척도의 최솟값은 최댓값보다 작아야 합니다.');
  var out = [], outOfRange = 0;
  values.forEach(function (v) {
    var x = v === null ? null : calcNum_(v);
    if (x === null) { out.push(null); return; }
    if (x < min || x > max) { outOfRange++; out.push(null); return; }
    out.push(min + max - x);
  });
  return { values: out, outOfRange: outOfRange };
}

/**
 * 행별 합계 또는 평균. columns: 같은 길이의 열 배열(결측은 null), kind: 'sum' | 'mean',
 * minValid: 유효한 문항이 이만큼 이상일 때만 계산한다 (모자라면 결측). 반환: { values, computed, missing }
 */
function rowAggregate(columns, kind, minValid) {
  if (kind !== 'sum' && kind !== 'mean') throw new Error('알 수 없는 계산입니다: ' + kind);
  var n = columns.length ? columns[0].length : 0;
  var out = [], computed = 0;
  for (var i = 0; i < n; i++) {
    var s = 0, k = 0;
    for (var j = 0; j < columns.length; j++) {
      var x = columns[j][i] === null ? null : calcNum_(columns[j][i]);
      if (x !== null) { s += x; k++; }
    }
    if (k >= minValid && k > 0) { out.push(kind === 'sum' ? s : s / k); computed++; } else out.push(null);
  }
  return { values: out, computed: computed, missing: n - computed };
}

/** z점수 = (값 − 평균) / 표준편차 (표본 표준편차, n−1). 유효한 값이 2개 미만이거나 표준편차가 0이면 모두 결측. 반환: { values, mean, sd, n } */
function zScores(values) {
  var nums = [];
  values.forEach(function (v) { var x = v === null ? null : calcNum_(v); if (x !== null) nums.push(x); });
  var n = nums.length;
  var res = { values: values.map(function () { return null; }), mean: null, sd: null, n: n };
  if (n < 2) return res;
  var sum = 0, i;
  for (i = 0; i < n; i++) sum += nums[i];
  var mean = sum / n, ss = 0;
  // 평균의 반올림 오차를 줄이기 위해 편차의 합으로 한 번 보정한다 (두 번째 패스)
  var corr = 0;
  for (i = 0; i < n; i++) corr += nums[i] - mean;
  mean += corr / n;
  for (i = 0; i < n; i++) ss += (nums[i] - mean) * (nums[i] - mean);
  var sd = Math.sqrt(ss / (n - 1));
  res.mean = mean; res.sd = sd;
  if (!(sd > 0)) return res;
  res.values = values.map(function (v) {
    var x = v === null ? null : calcNum_(v);
    return x === null ? null : (x - mean) / sd;
  });
  return res;
}

/* ---------- 구간 나누기 ---------- */

/** 6자리 유효숫자로 줄인 수를 글자로 (구간 이름에 쓴다) */
function calcFmtNum_(x) { return String(Number(Number(x).toPrecision(6))); }

/** 분위수 (선형 보간, numpy.quantile 기본값과 같다). sorted: 오름차순 숫자 배열, 0 ≤ q ≤ 1 */
function calcQuantile_(sorted, q) {
  var h = (sorted.length - 1) * q, lo = Math.floor(h), hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

/**
 * 구간의 경계값(안쪽 경계만, 오름차순)을 정한다. 경계가 c개면 구간은 c + 1개이고 맨 아래·맨 위 구간은 끝이 열려 있다.
 * spec: { method: 'edges' (직접 경계값) | 'width' (등간격) | 'quantile' (백분위, 사례 수가 비슷하게), k: 구간 수 (width, quantile), edges: "20, 40, 60" 또는 배열 }
 * values: 숫자 또는 null 배열. 반환: { cuts, warnings }
 */
function binCuts(values, spec) {
  var method = spec && spec.method ? spec.method : 'edges', warnings = [], cuts = [], i;
  var nums = [];
  values.forEach(function (v) { var x = v === null ? null : calcNum_(v); if (x !== null) nums.push(x); });
  if (method === 'edges') {
    var raw = Array.isArray(spec.edges) ? spec.edges : String(spec.edges === undefined || spec.edges === null ? '' : spec.edges).split(/[,;\s]+/).filter(function (s) { return s !== ''; });
    raw.forEach(function (s) {
      var x = typeof s === 'number' ? s : Number(s);
      if (!isFinite(x)) throw new Error('경계값은 숫자로 입력하세요 (예: 20, 40, 60). 잘못된 값: "' + s + '"');
      cuts.push(x);
    });
    if (cuts.length === 0) throw new Error('경계값을 하나 이상 입력하세요 (예: 20, 40, 60 → 4개 구간).');
  } else if (method === 'width' || method === 'quantile') {
    var k = Number(spec.k);
    if (!isFinite(k) || Math.floor(k) !== k || k < 2 || k > CALC_MAX_BINS_) throw new Error('구간 수는 2 이상 ' + CALC_MAX_BINS_ + ' 이하의 정수로 입력하세요.');
    if (nums.length < 2) throw new Error('유효한 값이 2개 이상 있어야 구간을 나눌 수 있습니다.');
    var sorted = nums.slice().sort(function (a, b) { return a - b; });
    var lo = sorted[0], hi = sorted[sorted.length - 1];
    if (!(hi > lo)) throw new Error('모든 값이 같아 구간을 나눌 수 없습니다.');
    for (i = 1; i < k; i++) cuts.push(method === 'width' ? lo + (hi - lo) * i / k : calcQuantile_(sorted, i / k));
  } else {
    throw new Error('알 수 없는 구간 나누기 방법입니다: ' + method);
  }
  cuts.sort(function (a, b) { return a - b; });
  var uniq = cuts.filter(function (c, j) { return j === 0 || c !== cuts[j - 1]; });
  if (uniq.length < cuts.length) {
    warnings.push(method === 'quantile'
      ? '같은 값이 많아 백분위 경계가 겹쳐 구간이 ' + (uniq.length + 1) + '개로 줄었습니다 (요청 ' + (cuts.length + 1) + '개).'
      : '겹친 경계값을 하나로 합쳤습니다.');
  }
  if (uniq.length + 1 > CALC_MAX_BINS_) throw new Error('구간은 최대 ' + CALC_MAX_BINS_ + '개까지 만들 수 있습니다 (지금 ' + (uniq.length + 1) + '개).');
  return { cuts: uniq, warnings: warnings };
}

/** 값이 속한 구간 번호(1부터). rightClosed 이면 (a, b] (a 초과 b 이하), 아니면 [a, b) (a 이상 b 미만). 결측·숫자가 아닌 값은 null */
function binCode(v, cuts, rightClosed) {
  var x = v === null ? null : calcNum_(v);
  if (x === null) return null;
  var c = 0;
  while (c < cuts.length && (rightClosed ? x > cuts[c] : x >= cuts[c])) c++;
  return c + 1;
}

/** 새 변수의 값 레이블 "1=29 이하, 2=30~39, …" (정수 자료·정수 경계이고 왼쪽 닫힘이면 30~39 꼴) */
function binLabels(cuts, rightClosed, integerStyle) {
  var n = cuts.length, out = [], i, f = calcFmtNum_;
  var intStyle = !!integerStyle && !rightClosed && cuts.every(function (c) { return Math.floor(c) === c; });
  for (i = 0; i <= n; i++) {
    var text;
    if (i === 0) text = rightClosed ? f(cuts[0]) + ' 이하' : (intStyle ? f(cuts[0] - 1) + ' 이하' : f(cuts[0]) + ' 미만');
    else if (i === n) text = rightClosed ? f(cuts[n - 1]) + ' 초과' : f(cuts[n - 1]) + ' 이상';
    else if (rightClosed) text = f(cuts[i - 1]) + ' 초과 ' + f(cuts[i]) + ' 이하';
    else text = intStyle ? f(cuts[i - 1]) + '~' + f(cuts[i] - 1) : f(cuts[i - 1]) + ' 이상 ' + f(cuts[i]) + ' 미만';
    out.push((i + 1) + '=' + text);
  }
  return out.join(', ');
}

/* ---------- 값 바꾸기 ---------- */

/**
 * 규칙 글자 → 규칙 목록. 한 줄에 규칙 하나: "옛 값들 = 새 값".
 *   옛 값: 값 | 값1~값2 (숫자 범위, 양 끝 포함) | 나머지 (다른 규칙에 걸리지 않은 값 전부; 한 번만, 마지막에 적용)  — 쉼표로 여러 개
 *   새 값: 숫자 | 글자 | 결측 (빈 칸으로)
 * 반환: [{ conds: [{ num } | { lo, hi } | { text } | { rest: true }], to }] (to === null 이면 결측). 잘못되면 몇 번째 줄인지 알려 주는 오류.
 */
function recodeParse(text) {
  var lines = String(text === undefined || text === null ? '' : text).split(/\n|;/);
  var rules = [], restSeen = false;
  lines.forEach(function (line, idx) {
    var s = line.trim();
    if (s === '') return;
    var m = /^(.*?)\s*(?:=|→|->)\s*(.*)$/.exec(s);
    if (!m || m[1].trim() === '') throw new Error('규칙 ' + (idx + 1) + '번째 줄 "' + s + '"을(를) 읽을 수 없습니다. "옛 값 = 새 값" 꼴로 쓰세요 (예: 1, 2 = 1).');
    var right = m[2].trim();
    if (right === '') throw new Error('규칙 "' + s + '"에 새 값이 없습니다. 새 값을 쓰거나 결측으로 두려면 "결측"이라고 쓰세요.');
    var conds = [];
    m[1].split(/[,，、]/).forEach(function (part) {
      var c = part.trim();
      if (c === '') return;
      var r;
      if (c === '나머지') {
        if (restSeen) throw new Error('"나머지"는 한 번만 쓸 수 있습니다.');
        restSeen = true; conds.push({ rest: true });
      } else if ((r = /^(-?\d+(?:\.\d+)?)\s*[~∼]\s*(-?\d+(?:\.\d+)?)$/.exec(c))) {
        var lo = Number(r[1]), hi = Number(r[2]);
        if (lo > hi) throw new Error('범위 "' + c + '"는 작은 값이 앞에 와야 합니다.');
        conds.push({ lo: lo, hi: hi });
      } else if (calcNum_(c) !== null) {
        conds.push({ num: calcNum_(c) });
      } else {
        conds.push({ text: c });
      }
    });
    if (conds.length === 0) throw new Error('규칙 "' + s + '"에 옛 값이 없습니다.');
    rules.push({ conds: conds, to: right === '결측' ? null : (calcNum_(right) !== null ? calcNum_(right) : right) });
  });
  if (rules.length === 0) throw new Error('바꿀 규칙을 한 줄 이상 입력하세요 (예: 1, 2 = 1).');
  return rules;
}

function recodeMatch_(v, cond) {
  if (cond.rest) return false;
  if (cond.text !== undefined) return String(v).trim() === cond.text;
  var x = calcNum_(v);
  if (x === null) return false;
  return cond.num !== undefined ? x === cond.num : x >= cond.lo && x <= cond.hi;
}

/**
 * 규칙으로 값을 바꾼다. 결측(null)은 그대로 결측. 위쪽 규칙이 먼저, "나머지"는 마지막, 아무 규칙에도 안 걸리면 값을 그대로 둔다.
 * 반환: { values, changed (값이 바뀐 건수), kept (규칙에 안 걸려 그대로 둔 건수), keptValues (그대로 둔 값의 목록, 최대 8개) }
 */
function recodeValues(values, rules) {
  var out = [], changed = 0, kept = 0, keptSet = {}, keptList = [];
  var rest = null;
  rules.forEach(function (r) { r.conds.forEach(function (c) { if (c.rest) rest = r; }); });
  values.forEach(function (v) {
    if (v === null) { out.push(null); return; }
    var hit = null, i, j;
    for (i = 0; i < rules.length && !hit; i++) {
      for (j = 0; j < rules[i].conds.length; j++) if (recodeMatch_(v, rules[i].conds[j])) { hit = rules[i]; break; }
    }
    if (!hit) hit = rest;
    if (!hit) {
      kept++; out.push(v);
      var key = String(v);
      if (!keptSet[key] && keptList.length < 8) { keptSet[key] = true; keptList.push(key); }
      return;
    }
    if (hit.to === null || String(hit.to) !== String(v)) changed++;
    out.push(hit.to);
  });
  return { values: out, changed: changed, kept: kept, keptValues: keptList };
}

/** 새 열의 값별 사례 수 설명: "1=12건, 2=30건, …" (숫자 먼저 오름차순, 그다음 글자, 최대 15종) */
function calcFreqNote_(values) {
  var cnt = {}, keys = [];
  values.forEach(function (v) { if (v === null) return; var k = typeof v + ':' + v; if (!(k in cnt)) { cnt[k] = { v: v, n: 0 }; keys.push(k); } cnt[k].n++; });
  var items = keys.map(function (k) { return cnt[k]; }).sort(function (a, b) {
    var an = typeof a.v === 'number', bn = typeof b.v === 'number';
    if (an && bn) return a.v - b.v;
    if (an !== bn) return an ? -1 : 1;
    return String(a.v) < String(b.v) ? -1 : 1;
  });
  var text = items.slice(0, 15).map(function (it) { return it.v + '=' + it.n + '건'; }).join(', ');
  return (items.length > 15 ? text + ' 외 ' + (items.length - 15) + '종' : text);
}

/** 새 변수 이름 검사: 앞뒤 공백을 지운 이름을 돌려준다. taken: 이미 쓰는 이름의 집합 */
function calcCheckName_(name, taken) {
  var s = name === null || name === undefined ? '' : String(name).trim();
  if (s === '') throw new Error('새 변수의 이름을 입력하세요.');
  if (s.length > CALC_NAME_MAX_) throw new Error('새 변수의 이름은 ' + CALC_NAME_MAX_ + '자 이하로 입력하세요: "' + s.slice(0, 20) + '…"');
  if (taken[s]) throw new Error('이미 있는 변수 이름입니다: "' + s + '". 다른 이름이나 접미사를 쓰세요.');
  taken[s] = true;
  return s;
}

function calcVarByName_(ds, name) {
  for (var i = 0; i < ds.vars.length; i++) if (ds.vars[i].name === name) return ds.vars[i];
  throw new Error('변수 "' + name + '"을(를) 찾을 수 없습니다. 데이터 탭 1행을 확인하세요.');
}

/** 변수의 열이 모두 숫자인지 확인하고, 아니면 사용자용 오류 */
function calcRequireNumeric_(ds, v) {
  var bad = 0;
  ds.data[v.name].forEach(function (x) { if (x !== null && calcNum_(x) === null) bad++; });
  if (bad > 0) {
    throw new Error('"' + (v.label || v.name) + '"에 숫자가 아닌 값이 ' + bad + '건 있습니다. 결측을 뜻하는 글자(예: ., NA)는 변수정의의 결측값 코드에 적고, 그 밖의 글자는 고치세요.');
  }
}

function calcSummary_(values) {
  var n = 0, nn = 0, sum = 0, min = null, max = null;
  values.forEach(function (v) {
    if (v === null) return;
    n++;
    if (typeof v !== 'number') return;            // 값 바꾸기로 글자가 생길 수 있다 (평균·최솟값·최댓값은 숫자만)
    nn++; sum += v;
    if (min === null || v < min) min = v;
    if (max === null || v > max) max = v;
  });
  return { valid: n, missing: values.length - n, mean: nn ? sum / nn : null, min: min, max: max };
}

/**
 * 계산 계획: 데이터셋과 요청에서 새 열들을 만든다 (시트는 건드리지 않는다).
 * request: { kind: 'reverse' | 'sum' | 'mean' | 'z' | 'bin' | 'recode', vars: [이름], min, max, suffix, name, minValid,
 *   구간 나누기: method ('edges' | 'width' | 'quantile'), k, edges, closed ('left' | 'right'), valueLabels (선택),
 *   값 바꾸기: rules (글자), scale ('' = 원래대로 | 'nominal' | 'ordinal' | 'scale'), valueLabels (새 값 레이블 "1=낮음, 2=높음", 선택) }
 * 반환: { columns: [{ name, label, scale, values, note?, ...요약 }], warnings }
 */
function planCompute_(ds, request) {
  var kind = request && request.kind;
  if (['reverse', 'sum', 'mean', 'z', 'bin', 'recode'].indexOf(kind) < 0) throw new Error('알 수 없는 계산입니다: ' + kind);
  var names = (request.vars || []).filter(function (n, i, a) { return a.indexOf(n) === i; });
  if (names.length === 0) throw new Error('계산할 변수를 선택하세요.');
  if (names.length > CALC_MAX_VARS_) throw new Error('한 번에 ' + CALC_MAX_VARS_ + '개까지 계산할 수 있습니다.');
  if (ds.n === 0) throw new Error('데이터가 없습니다. 2행부터 데이터를 입력하세요.');
  var vars = names.map(function (n) { return calcVarByName_(ds, n); });
  if (kind !== 'recode') vars.forEach(function (v) { calcRequireNumeric_(ds, v); });

  var taken = {}, warnings = [], columns = [];
  ds.vars.forEach(function (v) { taken[v.name] = true; });

  if (kind === 'bin' || kind === 'recode') {
    var sfx = request.suffix === undefined || request.suffix === null ? '' : String(request.suffix).trim();
    if (sfx === '') throw new Error('새 변수 이름을 만들 접미사를 입력하세요 (예: ' + (kind === 'bin' ? '_구간' : '_new') + ').');
    var rightClosed = request.closed === 'right', rules = null, scaleReq = request.scale === undefined || request.scale === null ? '' : String(request.scale);
    if (kind === 'recode') {
      rules = recodeParse(request.rules);
      if (scaleReq !== '' && !CALC_SCALE_TEXT_[scaleReq]) throw new Error('알 수 없는 척도입니다: ' + scaleReq);
    }
    var newLabels = request.valueLabels === undefined || request.valueLabels === null ? '' : String(request.valueLabels).trim();
    if (newLabels.length > 500) throw new Error('값 레이블이 너무 깁니다 (500자 이하).');
    var shared = null;
    if (kind === 'bin' && (request.method || 'edges') === 'edges') shared = binCuts([], { method: 'edges', edges: request.edges });
    vars.forEach(function (v) {
      var label = v.label || v.name, col = ds.data[v.name], cell;
      if (kind === 'bin') {
        var bc = shared || binCuts(col, { method: request.method, k: request.k });
        bc.warnings.forEach(function (w) { warnings.push('"' + label + '": ' + w); });
        var codes = col.map(function (x) { return binCode(x, bc.cuts, rightClosed); });
        var allInt = col.every(function (x) { var n = x === null ? 0 : calcNum_(x); return n === null || Math.floor(n) === n; });
        cell = {
          name: calcCheckName_(v.name + sfx, taken), label: label + ' (구간)', scale: '서열', values: codes,
          valueLabels: newLabels || binLabels(bc.cuts, rightClosed, allInt)
        };
      } else {
        var rv = recodeValues(col, rules);
        if (rv.kept > 0) warnings.push('"' + label + '": 규칙에 없는 값 ' + rv.keptValues.join(', ') + (rv.keptValues.length >= 8 ? ' 등' : '') + ' (' + rv.kept + '건)은 그대로 두었습니다. 다른 값으로 바꾸거나 결측으로 두려면 "나머지 = 값" 규칙을 더하세요.');
        if (rv.changed === 0) warnings.push('"' + label + '": 바뀐 값이 하나도 없습니다. 규칙의 옛 값이 자료에 있는지 확인하세요.');
        var scaleText = scaleReq !== '' ? CALC_SCALE_TEXT_[scaleReq] : (v.inferred ? '' : (CALC_SCALE_TEXT_[v.scale] || ''));
        cell = { name: calcCheckName_(v.name + sfx, taken), label: label + ' (재코딩)', scale: scaleText, values: rv.values, valueLabels: newLabels };
      }
      cell.note = calcFreqNote_(cell.values);
      columns.push(cell);
    });
  } else if (kind === 'reverse' || kind === 'z') {
    var suffix = request.suffix === undefined || request.suffix === null ? '' : String(request.suffix).trim();
    if (suffix === '') throw new Error('새 변수 이름을 만들 접미사를 입력하세요 (예: ' + (kind === 'reverse' ? '_r' : '_z') + ').');
    var min = Number(request.min), max = Number(request.max);
    vars.forEach(function (v) {
      var label = v.label || v.name, cell;
      var col = ds.data[v.name];
      if (kind === 'reverse') {
        if (v.scale === 'nominal') throw new Error('"' + label + '"은(는) 명목 척도라 역코딩할 수 없습니다. 척도를 서열이나 연속으로 바꾸세요.');
        if (request.min === '' || request.max === '' || request.min === null || request.max === null || request.min === undefined || request.max === undefined) {
          throw new Error('척도의 최솟값과 최댓값을 입력하세요.');
        }
        var r = reverseCode(col, min, max);
        if (r.outOfRange > 0) warnings.push('"' + label + '": 척도 범위(' + min + '~' + max + ') 밖의 값 ' + r.outOfRange + '건은 뒤집을 수 없어 결측으로 두었습니다.');
        cell = { name: calcCheckName_(v.name + suffix, taken), label: label + ' (역)', scale: v.inferred ? '' : (CALC_SCALE_TEXT_[v.scale] || ''), values: r.values };
      } else {
        var z = zScores(col);
        if (z.mean === null) warnings.push('"' + label + '": 유효한 값이 2개 미만이라 z점수를 계산할 수 없습니다.');
        else if (!(z.sd > 0)) warnings.push('"' + label + '": 모든 값이 같아(표준편차 0) z점수를 계산할 수 없습니다.');
        cell = { name: calcCheckName_(v.name + suffix, taken), label: label + ' (z점수)', scale: '연속', values: z.values, fixed: 3 };
      }
      columns.push(cell);
    });
  } else {
    if (vars.length < 2) throw new Error('합계·평균은 변수를 2개 이상 선택하세요.');
    var minValid = request.minValid === undefined || request.minValid === null || request.minValid === '' ? vars.length : Number(request.minValid);
    if (!isFinite(minValid) || minValid < 1 || minValid > vars.length || Math.floor(minValid) !== minValid) {
      throw new Error('"최소 유효 문항 수"는 1 이상 ' + vars.length + ' 이하의 정수여야 합니다.');
    }
    var agg = rowAggregate(names.map(function (n) { return ds.data[n]; }), kind, minValid);
    if (agg.computed === 0) warnings.push('계산된 값이 하나도 없습니다 (유효한 문항이 ' + minValid + '개 이상인 사례가 없습니다).');
    if (kind === 'sum' && minValid < vars.length) warnings.push('결측을 허용한 합계는 응답한 문항 수가 사례마다 달라 비교하기 어렵습니다. 평균을 쓰는 것을 고려하세요.');
    var nm = calcCheckName_(request.name, taken);
    columns.push({
      name: nm,
      label: vars.length + '문항 ' + (kind === 'sum' ? '합계' : '평균'),
      scale: '연속', values: agg.values, fixed: kind === 'mean' ? 3 : null
    });
    if (agg.missing > 0) warnings.push('결측 ' + agg.missing + '건: 유효한 문항이 ' + minValid + '개 미만인 사례는 비워 둡니다.');
  }
  columns.forEach(function (c) {
    var s = calcSummary_(c.values);
    c.valid = s.valid; c.missing = s.missing; c.mean = s.mean; c.min = s.min; c.max = s.max;
  });
  return { columns: columns, warnings: warnings };
}

/** 열 번호(1부터) → A, B, …, AA */
function calcColLetter_(n) {
  var s = '';
  while (n > 0) { var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

/* ---------- 시트 읽기·쓰기 (SpreadsheetApp) ---------- */

/** 대화상자: 변수 목록과 역코딩 범위에 쓸 정보 */
function calcState() {
  try {
    var ds = loadDataset_();
    return {
      n: ds.n,
      vars: ds.vars.map(function (v) {
        var col = ds.data[v.name], numeric = true, valid = 0, min = null, max = null;
        col.forEach(function (x) {
          if (x === null) return;
          var num = calcNum_(x);
          if (num === null) { numeric = false; return; }
          valid++;
          if (min === null || num < min) min = num;
          if (max === null || num > max) max = num;
        });
        var lmin = null, lmax = null;
        Object.keys(v.valueLabels || {}).forEach(function (k) {
          var num = calcNum_(k);
          if (num === null) return;
          if (lmin === null || num < lmin) lmin = num;
          if (lmax === null || num > lmax) lmax = num;
        });
        var tally = {}, order = [];
        col.forEach(function (x) { if (x === null) return; var k = String(x); if (!(k in tally)) { tally[k] = 0; order.push(k); } tally[k]++; });
        var distinct = order.length > 30 ? null : order.map(function (k) { return { value: k, n: tally[k], label: (v.valueLabels || {})[k] || '' }; });
        return { name: v.name, label: v.label, scale: v.scale, inferred: v.inferred, numeric: numeric && valid > 0, valid: valid, dataMin: min, dataMax: max, labelMin: lmin, labelMax: lmax, distinct: distinct, distinctCount: order.length };
      })
    };
  } catch (e) {
    throw asUserError_(e, 'calcState');
  }
}

function calcPlanSummary_(plan, startColumn) {
  return {
    warnings: plan.warnings,
    startColumn: startColumn,
    columns: plan.columns.map(function (c, i) {
      return {
        name: c.name, label: c.label, scale: c.scale, column: calcColLetter_(startColumn + i),
        valid: c.valid, missing: c.missing, mean: c.mean, min: c.min, max: c.max,
        sample: c.values.slice(0, 5), note: c.note || '', valueLabels: c.valueLabels || ''
      };
    })
  };
}

/** 대화상자: 미리보기. 시트는 건드리지 않고 만들 열의 이름, 위치, 요약, 앞의 몇 값을 돌려준다. */
function calcPlan(request) {
  try {
    var ds = loadDataset_();
    var plan = planCompute_(ds, request);
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_DATA);
    var width = sheet.getDataRange().getValues()[0].length;
    return calcPlanSummary_(plan, width + 1);
  } catch (e) {
    throw asUserError_(e, 'calcPlan');
  }
}

/**
 * 새 열들을 데이터 탭 맨 오른쪽에 쓰고 변수정의에 등록한다 (변수 계산과 분석 결과 저장이 함께 쓴다).
 * columns: [{ name, label, scale, values (데이터셋의 사례 순서, 결측은 null), fixed (소수 자릿수, 선택), valueLabels (변수정의에 넣을 "값=레이블, ..." 문자열, 선택) }]
 * 이름 검사는 호출하는 쪽이 한다. 반환: { width (쓰기 전 열 수), rows, firstColumn, lastColumn }
 */
function writeNewColumns_(ds, columns) {
  var s = veSheets_();
  var all = s.data.getDataRange().getValues();
  var width = all[0].length, rowCount = all.length;
  var maxRow = 1;
  ds.rowNumbers.forEach(function (rn) { if (rn > maxRow) maxRow = rn; });
  if (maxRow > rowCount) throw new Error('데이터가 읽는 중에 바뀐 것 같습니다. 다시 시도하세요.');

  var k = columns.length;
  var matrix = [];
  for (var r = 0; r < rowCount - 1; r++) matrix.push(new Array(k).fill(''));
  columns.forEach(function (c, j) {
    c.values.forEach(function (v, i) { matrix[ds.rowNumbers[i] - 2][j] = v === null ? '' : v; });
  });

  if (s.data.getMaxColumns() < width + k) s.data.insertColumnsAfter(s.data.getMaxColumns(), width + k - s.data.getMaxColumns());
  s.data.getRange(1, width + 1, 1, k).setValues([columns.map(function (c) { return c.name; })]).setFontWeight('bold').setBackground('#e8eaed');
  s.data.getRange(2, width + 1, rowCount - 1, k).setValues(matrix);
  columns.forEach(function (c, j) {
    if (c.fixed) s.data.getRange(2, width + 1 + j, rowCount - 1, 1).setNumberFormat('0.' + new Array(c.fixed + 1).join('0'));
  });

  // 변수정의에 등록 (마지막 정의 다음 행부터)
  var varSheet = veEnsureVarSheet_(s);
  var first = findDefRow_(varSheet.getDataRange().getValues(), '\u0000없는이름\u0000').row;
  varSheet.getRange(first, 4, k, 1).setNumberFormat('@');            // "0=불합격" 같은 값 레이블이 수식·숫자로 해석되지 않도록
  varSheet.getRange(first, 1, k, 5).setValues(columns.map(function (c) { return [c.name, c.label, c.scale, c.valueLabels || '', '']; }));
  ensureVarSheetValidation_(varSheet, s.data);
  return { width: width, rows: rowCount - 1, firstColumn: calcColLetter_(width + 1), lastColumn: calcColLetter_(width + k) };
}

/** 이미 있는 이름이면 _2, _3 … 을 붙여 겹치지 않는 이름을 만든다. taken: 이름 → true */
function uniqueNewName_(base, taken) {
  var name = base, i = 2;
  while (taken[name]) { name = base + '_' + i; i++; }
  taken[name] = true;
  return name;
}

/** 대화상자: 데이터 탭 맨 오른쪽에 새 열을 쓰고 변수정의에 등록한다 */
function calcApply(request) {
  try {
    var ds = loadDataset_();
    var plan = planCompute_(ds, request);
    var w = writeNewColumns_(ds, plan.columns);
    var summary = calcPlanSummary_(plan, w.width + 1);
    summary.added = plan.columns.map(function (c) { return c.name; });
    summary.rows = w.rows;
    summary.firstColumn = w.firstColumn;
    summary.lastColumn = w.lastColumn;
    return summary;
  } catch (e) {
    throw asUserError_(e, 'calcApply');
  }
}

if (typeof module !== 'undefined') {
  module.exports = {
    calcNum_: calcNum_,
    reverseCode: reverseCode,
    rowAggregate: rowAggregate,
    zScores: zScores,
    binCuts: binCuts,
    binCode: binCode,
    binLabels: binLabels,
    recodeParse: recodeParse,
    recodeValues: recodeValues,
    calcQuantile_: calcQuantile_,
    planCompute_: planCompute_,
    calcColLetter_: calcColLetter_,
    uniqueNewName_: uniqueNewName_,
    calcCheckName_: calcCheckName_
  };
}
