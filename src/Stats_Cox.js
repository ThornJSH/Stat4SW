/**
 * Cox 비례위험모형(생존분석). 순수 함수: (dataset, request) → 결과 객체.
 *
 * - 부분우도를 뉴턴-랩슨으로 최대화한다 (공변량은 평균으로 중심화해 계산한다. 부분우도는 이동에 불변이라 계수·우도는 같다).
 *   단계마다 우도가 줄면 보폭을 절반으로 줄인다. 표준오차는 정보행렬(−헤시안)의 역행렬의 대각선 제곱근이다.
 * - 동점 처리: Efron(기본), Breslow. 같은 시점의 사건이 여러 개일 때 위험집단에서 그 사건들을 얼마나 빼는지의 차이이다.
 *   (statsmodels PHReg, lifelines, R coxph(ties="efron") 와 같다)
 * - 전체 모형 검정: 우도비(−2LL의 차이, 자유도 = 공변량 수)와 점수(score, 계수 0에서의 기울기와 정보행렬) 검정.
 * - 일치도 C(Harrell): 비교할 수 있는 쌍(먼저 사건이 난 사례 i와 그 뒤까지 관찰된 j)에서 i의 위험이 높으면 일치, 같으면 0.5. 사례 5,000건 이하.
 * - 범주형 변수는 더미로 바꾼다 (기준 범주는 첫 범주, 옵션으로 마지막). 사건 변수는 사건값과 같으면 사건, 나머지는 중도절단.
 */

/** 이름은 파일마다 고유해야 한다 (GAS는 모든 파일이 한 전역 범위). */
function coxDeps_() {
  if (typeof module !== 'undefined') {
    var data = require('./Data.js');
    var dist = require('./Distributions.js');
    return { getVars: data.getVars, compareValues_: data.compareValues_, pchisq: dist.pchisq, qnorm: dist.qnorm };
  }
  return { getVars: getVars, compareValues_: compareValues_, pchisq: pchisq, qnorm: qnorm };
}

var COX_MAX_ITER_ = 50;
var COX_CONC_MAX_N_ = 5000;
var COX_MAX_CATEGORIES_ = 10;
var COX_DIVERGE_ = 15;            // |B| 가 이보다 크면 완전 분리 등으로 발산한 것으로 본다
function coxName_(v) { return v.label ? v.label : v.name; }

/** 작은 연립방정식 A x = b (부분 피벗 가우스 소거법). 특이하면 null */
function coxSolve_(A, b) {
  var n = b.length, M = A.map(function (r, i) { return r.concat([b[i]]); }), c, r, k;
  for (c = 0; c < n; c++) {
    var p = c;
    for (r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (!(Math.abs(M[p][c]) > 1e-12 * Math.max(1, Math.abs(A[c][c])))) return null;
    var tmp = M[c]; M[c] = M[p]; M[p] = tmp;
    for (r = 0; r < n; r++) {
      if (r === c) continue;
      var f = M[r][c] / M[c][c];
      for (k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map(function (row, i) { return row[n] / row[i]; });
}

function coxInverse_(A) {
  var n = A.length, cols = [], j;
  for (j = 0; j < n; j++) {
    var col = coxSolve_(A, A.map(function (_, i) { return i === j ? 1 : 0; }));
    if (col === null) return null;
    cols.push(col);
  }
  return A.map(function (_, i) { return cols.map(function (c) { return c[i]; }); });
}

/**
 * 부분우도, 기울기, 정보행렬. order: 시간 오름차순 사례 번호, groups: 같은 시점끼리의 [시작, 끝) 구간(order 위치), X: 사례×공변량.
 * 반환: { ll, g, info }
 */
function coxEval_(beta, time, event, X, order, groups, ties) {
  var n = time.length, p = beta.length, a, b, i;
  var w = new Array(n), lpv = new Array(n);
  for (i = 0; i < n; i++) { var s = 0; for (a = 0; a < p; a++) s += X[i][a] * beta[a]; lpv[i] = s; w[i] = Math.exp(s); }
  var S0 = 0, S1 = new Array(p).fill(0), S2 = [], g = new Array(p).fill(0), info = [], ll = 0;
  for (a = 0; a < p; a++) { S2.push(new Array(p).fill(0)); info.push(new Array(p).fill(0)); }
  var gi;
  for (gi = groups.length - 1; gi >= 0; gi--) {                    // 시간이 큰 쪽부터 위험집단에 사례를 더한다
    var from = groups[gi][0], to = groups[gi][1], pos, evs = [];
    for (pos = from; pos < to; pos++) {
      var k = order[pos];
      S0 += w[k];
      for (a = 0; a < p; a++) { S1[a] += w[k] * X[k][a]; for (b = a; b < p; b++) S2[a][b] += w[k] * X[k][a] * X[k][b]; }
      if (event[k] === 1) evs.push(k);
    }
    var d = evs.length;
    if (d === 0) continue;
    var E0 = 0, E1 = new Array(p).fill(0), E2 = [];
    for (a = 0; a < p; a++) E2.push(new Array(p).fill(0));
    evs.forEach(function (k) {
      E0 += w[k]; ll += lpv[k];
      for (a = 0; a < p; a++) { g[a] += X[k][a]; E1[a] += w[k] * X[k][a]; for (b = a; b < p; b++) E2[a][b] += w[k] * X[k][a] * X[k][b]; }
    });
    for (var m = 0; m < d; m++) {
      var c = ties === 'breslow' ? 0 : m / d, D0 = S0 - c * E0, D1 = new Array(p);
      for (a = 0; a < p; a++) D1[a] = S1[a] - c * E1[a];
      ll -= Math.log(D0);
      for (a = 0; a < p; a++) {
        g[a] -= D1[a] / D0;
        for (b = a; b < p; b++) info[a][b] += (S2[a][b] - c * E2[a][b]) / D0 - D1[a] * D1[b] / (D0 * D0);
      }
    }
  }
  for (a = 0; a < p; a++) for (b = 0; b < a; b++) info[a][b] = info[b][a];
  return { ll: ll, g: g, info: info };
}

/**
 * Cox 모형 적합. time, event(1/0), X: 사례×공변량 (결측 없음), ties: 'efron' | 'breslow'.
 * 반환: { beta, se, cov, ll, ll0, score, iterations, converged, singular }  (singular 이면 나머지는 없다)
 */
function coxFit(time, event, X, ties) {
  var n = time.length, p = X[0].length, a, i;
  var mean = new Array(p).fill(0);
  for (i = 0; i < n; i++) for (a = 0; a < p; a++) mean[a] += X[i][a] / n;
  var Xc = X.map(function (r) { return r.map(function (v, j) { return v - mean[j]; }); });
  var order = []; for (i = 0; i < n; i++) order.push(i);
  order.sort(function (x, y) { return time[x] - time[y]; });
  var groups = [], start = 0;
  for (i = 1; i <= n; i++) if (i === n || time[order[i]] !== time[order[start]]) { groups.push([start, i]); start = i; }
  var beta = new Array(p).fill(0), cur = coxEval_(beta, time, event, Xc, order, groups, ties);
  var ll0 = cur.ll, info0 = cur.info, g0 = cur.g.slice(), score = null;
  var sol0 = coxSolve_(info0, g0);
  if (sol0 === null) return { singular: true };
  score = 0;
  for (a = 0; a < p; a++) score += g0[a] * sol0[a];
  var it, converged = false;
  for (it = 1; it <= COX_MAX_ITER_; it++) {
    var step = coxSolve_(cur.info, cur.g);
    if (step === null) return { singular: true };
    var scale = 1, next = null, moved = 0;
    for (var half = 0; half < 30; half++) {
      var nb = beta.map(function (b, j) { return b + scale * step[j]; });
      next = coxEval_(nb, time, event, Xc, order, groups, ties);
      if (next.ll >= cur.ll - 1e-12) { beta = nb; break; }
      scale /= 2;
    }
    if (next.ll < cur.ll - 1e-12) break;
    for (a = 0; a < p; a++) moved = Math.max(moved, Math.abs(scale * step[a]));
    var dl = Math.abs(next.ll - cur.ll);
    cur = next;
    if (moved < 1e-9 && dl < 1e-10) { converged = true; break; }
  }
  var cov = coxInverse_(cur.info);
  if (cov === null) return { singular: true };
  return { beta: beta, se: cov.map(function (r, j) { return Math.sqrt(Math.max(0, r[j])); }), cov: cov, ll: cur.ll, ll0: ll0, score: score, iterations: it, converged: converged, mean: mean };
}

/** Harrell 의 일치도 C. lp: 선형예측값(클수록 위험). 비교할 수 있는 쌍이 없으면 null. 반환: { c, pairs, concordant, tied } */
function coxConcordance(time, event, lp) {
  var n = time.length, conc = 0, tied = 0, pairs = 0, i, j;
  for (i = 0; i < n; i++) {
    if (event[i] !== 1) continue;
    for (j = 0; j < n; j++) {
      if (i === j) continue;
      var comparable = time[j] > time[i] || (time[j] === time[i] && event[j] === 0);
      if (!comparable) continue;
      pairs++;
      if (lp[i] > lp[j]) conc++; else if (lp[i] === lp[j]) tied++;
    }
  }
  return { c: pairs > 0 ? (conc + 0.5 * tied) / pairs : null, pairs: pairs, concordant: conc, tied: tied };
}

function coxIsEvent_(v, ev) {
  var evNum = Number(ev);
  if (typeof v === 'number' && ev !== '' && isFinite(evNum)) return v === evNum;
  return String(v).trim() === String(ev).trim();
}

function runCox(dataset, request) {
  var d = coxDeps_();
  var opt = request.options || {};
  var timeVars = d.getVars(dataset, request.time, { numeric: true });
  var eventVars = d.getVars(dataset, request.event);
  if (timeVars.length !== 1) throw new Error('시간 변수는 하나만 선택하세요.');
  if (eventVars.length !== 1) throw new Error('사건 변수는 하나만 선택하세요.');
  var covs = request.covariates && request.covariates.length ? d.getVars(dataset, request.covariates, { numeric: true }) : [];
  var facs = request.factors && request.factors.length ? d.getVars(dataset, request.factors) : [];
  if (covs.length + facs.length === 0) throw new Error('독립변수(공변량 또는 범주형 독립변수)를 하나 이상 선택하세요.');
  var tv = timeVars[0], ev = eventVars[0];
  var seen = {};
  seen[tv.name] = '시간 변수';
  if (seen[ev.name]) throw new Error('시간 변수와 사건 변수는 서로 다른 변수여야 합니다.');
  seen[ev.name] = '사건 변수';
  covs.concat(facs).forEach(function (v) {
    if (seen[v.name]) throw new Error('변수 "' + v.name + '"를 ' + seen[v.name] + '와(과) 독립변수에 동시에 쓸 수 없습니다.');
    seen[v.name] = '독립변수';
  });
  var evText = opt.eventValue === undefined || opt.eventValue === null || String(opt.eventValue).trim() === '' ? '1' : String(opt.eventValue).trim();
  var ties = opt.ties === 'breslow' ? 'breslow' : 'efron';
  var conf = opt.conf === undefined || opt.conf === null || opt.conf === '' ? 95 : Number(opt.conf);
  if (!isFinite(conf) || conf <= 0 || conf >= 100) throw new Error('"신뢰수준(%)"은(는) 0 초과 100 미만이어야 합니다.');
  var z = d.qnorm(1 - (1 - conf / 100) / 2);

  var all = [tv, ev].concat(covs, facs);
  var rowsOk = [], i, a, neg = 0;
  for (i = 0; i < dataset.n; i++) {
    var ok = true;
    for (a = 0; a < all.length; a++) if (dataset.data[all[a].name][i] === null) { ok = false; break; }
    if (!ok) continue;
    if (dataset.data[tv.name][i] < 0) { neg++; continue; }
    rowsOk.push(i);
  }
  if (neg > 0) throw new Error('시간 변수 "' + coxName_(tv) + '"에 음수가 ' + neg + '건 있습니다. 생존 시간은 0 이상이어야 합니다.');
  var n = rowsOk.length, warnings = [];
  if (dataset.n > n) warnings.push('목록별 결측 제거로 ' + (dataset.n - n) + '건을 제외했습니다 (사용한 사례 ' + n + '건).');
  var pick = function (name) { return rowsOk.map(function (r) { return dataset.data[name][r]; }); };
  var time = pick(tv.name);
  var event = pick(ev.name).map(function (v) { return coxIsEvent_(v, evText) ? 1 : 0; });
  var nEvents = event.reduce(function (s, v) { return s + v; }, 0);
  if (nEvents === 0) throw new Error('사건이 한 건도 없습니다. "사건으로 볼 값"(' + evText + ')이 사건 변수 "' + coxName_(ev) + '"에 있는지 확인하세요.');

  var predictors = covs.map(function (v) { return { name: coxName_(v), values: pick(v.name) }; });
  var refNotes = [];
  facs.forEach(function (v) {
    var vals = pick(v.name), cats = [], seenC = {};
    vals.forEach(function (x) { var key = typeof x + ':' + x; if (!seenC[key]) { seenC[key] = true; cats.push({ value: x }); } });
    cats.sort(d.compareValues_);
    cats.forEach(function (c) { var lab = v.valueLabels[String(c.value)]; c.label = lab !== undefined ? lab : String(c.value); });
    if (cats.length < 2) throw new Error('범주형 독립변수 "' + coxName_(v) + '"의 범주가 ' + cats.length + '개입니다. 2개 이상이어야 합니다.');
    if (cats.length > COX_MAX_CATEGORIES_) throw new Error('범주형 독립변수 "' + coxName_(v) + '"의 범주가 ' + cats.length + '개입니다 (최대 ' + COX_MAX_CATEGORIES_ + '개).');
    var refIdx = opt.lastRef ? cats.length - 1 : 0;
    refNotes.push('"' + coxName_(v) + '"의 기준 범주: ' + cats[refIdx].label);
    cats.forEach(function (c, idx) {
      if (idx === refIdx) return;
      predictors.push({ name: coxName_(v) + ' = ' + c.label, values: vals.map(function (x) { return x === c.value ? 1 : 0; }) });
    });
  });
  var p = predictors.length;
  predictors.forEach(function (pr) {
    var mn = Math.min.apply(null, pr.values), mx = Math.max.apply(null, pr.values);
    if (!(mx > mn)) throw new Error('변수 "' + pr.name + '"의 값이 모두 같아 분석에 쓸 수 없습니다.');
  });
  if (nEvents <= p) throw new Error('사건 수(' + nEvents + ')가 계수의 수(' + p + ')보다 많아야 합니다.');
  var X = rowsOk.map(function (r, idx) { return predictors.map(function (pr) { return pr.values[idx]; }); });
  var fit = coxFit(time, event, X, ties);
  if (fit.singular) throw new Error('독립변수들이 서로 선형결합이거나 한 범주가 사건과 완전히 겹쳐 계수를 계산할 수 없습니다. 같은 정보를 담은 변수를 함께 쓰지 않았는지 확인하세요.');
  if (!fit.converged) warnings.push('최대 반복(' + COX_MAX_ITER_ + '회) 안에 수렴하지 않았습니다. 결과를 믿기 어렵습니다 (변수를 줄이거나 완전 분리를 확인하세요).');
  if (fit.beta.some(function (b) { return Math.abs(b) > COX_DIVERGE_; })) warnings.push('계수가 매우 큽니다(|B| > ' + COX_DIVERGE_ + '). 한 변수가 사건을 완전히 가르는 분리가 있는 것 같아 추정이 불안정합니다.');
  if (nEvents / p < 10) warnings.push('사건 수(' + nEvents + ')가 독립변수(더미 포함 ' + p + '개)의 10배보다 적습니다. 모형이 과적합되어 계수가 불안정할 수 있습니다 (관행적으로 변수 하나당 사건 10건 이상).');
  var tieGroups = {};
  time.forEach(function (t, i2) { if (event[i2] === 1) tieGroups[t] = (tieGroups[t] || 0) + 1; });
  var tiedEvents = 0;
  Object.keys(tieGroups).forEach(function (k) { if (tieGroups[k] > 1) tiedEvents += tieGroups[k]; });
  if (tiedEvents > 0.25 * nEvents) warnings.push('같은 시점에 사건이 난 사례가 많습니다(사건의 ' + Math.round(100 * tiedEvents / nEvents) + '%). 시간이 개월·연 단위로 거칠게 잰 값이면 동점 처리(' + (ties === 'efron' ? 'Efron' : 'Breslow') + ')에 따라 계수가 조금 달라질 수 있습니다.');

  var F3 = { type: 'fixed', digits: 3 };
  var blocks = [];
  blocks.push({
    type: 'table', caption: '처리 요약',
    columns: [{ key: 'label', label: '' }, { key: 'n', label: 'N', format: { type: 'int' } }],
    rows: [{ label: '분석에 포함', n: n }, { label: '  사건', n: nEvents }, { label: '  중도절단', n: n - nEvents }, { label: '결측으로 제외', n: dataset.n - n }, { _kind: 'total', label: '합계', n: dataset.n }],
    notes: ['시간 변수 "' + coxName_(tv) + '", 사건 변수 "' + coxName_(ev) + '"(값 ' + evText + '이 사건, 나머지는 중도절단). 목록별 결측 제거. 동점 처리: ' + (ties === 'efron' ? 'Efron' : 'Breslow') + '.'].concat(refNotes)
  });
  var m2 = -2 * fit.ll, m20 = -2 * fit.ll0, lr = Math.max(0, m20 - m2);
  var lpC = X.map(function (r) { var s = 0; for (var j = 0; j < p; j++) s += (r[j] - fit.mean[j]) * fit.beta[j]; return s; });
  var conc = n <= COX_CONC_MAX_N_ ? coxConcordance(time, event, lpC) : null;
  if (n > COX_CONC_MAX_N_) warnings.push('사례가 ' + n + '건으로 많아(한도 ' + COX_CONC_MAX_N_ + '건) 일치도 C는 계산하지 않았습니다.');
  blocks.push({
    type: 'table', caption: '전체 모형 검정',
    columns: [{ key: 'label', label: '' }, { key: 'chi2', label: '카이제곱', format: F3 }, { key: 'df', label: '자유도', format: { type: 'int' } }, { key: 'p', label: '유의확률', format: { type: 'pvalue' } }],
    rows: [
      { label: '우도비 (−2LL 영모형 − 모형)', chi2: lr, df: p, p: d.pchisq(lr, p, false) },
      { label: '점수 (Score)', chi2: fit.score, df: p, p: d.pchisq(Math.max(0, fit.score), p, false) }
    ],
    notes: ['귀무가설: 모든 계수가 0이다 (공변량이 위험에 영향이 없다). −2LL: 영모형 ' + Number(m20.toFixed(3)) + ', 모형 ' + Number(m2.toFixed(3)) + '. 반복 ' + fit.iterations + '회, ' + (fit.converged ? '수렴' : '수렴하지 않음') + '.']
  });
  blocks.push({
    type: 'table', caption: '모형 요약',
    columns: [{ key: 'label', label: '' }, { key: 'value', label: '값', format: F3 }],
    rows: [
      { label: '−2 로그 부분우도 (모형)', value: m2 },
      { label: '−2 로그 부분우도 (영모형)', value: m20 },
      { label: '일치도 C (Harrell)', value: conc ? conc.c : null },
      { label: '비교한 쌍의 수', value: conc ? conc.pairs : null }
    ],
    notes: ['일치도 C는 위험이 높게 예측된 사례가 실제로 더 일찍 사건이 났는지의 비율이다. 0.5는 무작위, 1은 완벽하며 관행적으로 0.7 이상이면 쓸 만하다.']
  });
  var rows = predictors.map(function (pr, j) {
    var b = fit.beta[j], se = fit.se[j], wald = (b / se) * (b / se);
    return { name: pr.name, b: b, se: se, wald: wald, df: 1, p: d.pchisq(wald, 1, false), hr: Math.exp(b), lo: Math.exp(b - z * se), hi: Math.exp(b + z * se) };
  });
  blocks.push({
    type: 'table', caption: '방정식의 변수',
    columns: [{ key: 'name', label: '변수' }, { key: 'b', label: 'B', format: F3 }, { key: 'se', label: '표준오차', format: F3 }, { key: 'wald', label: 'Wald', format: F3 },
      { key: 'df', label: '자유도', format: { type: 'int' } }, { key: 'p', label: '유의확률', format: { type: 'pvalue' } },
      { key: 'hr', label: '위험비 (Exp(B))', format: F3 }, { key: 'lo', label: '위험비 ' + conf + '% 하한', format: F3 }, { key: 'hi', label: '위험비 ' + conf + '% 상한', format: F3 }],
    rows: rows,
    notes: ['Wald = (B / 표준오차)², 유의확률은 χ²(1). Exp(B)는 위험비(hazard ratio): 독립변수가 1 늘 때(더미 변수는 기준 범주 대비) 사건이 일어날 위험이 몇 배가 되는지이다. 1보다 크면 위험이 높아지고 작으면 낮아진다. 신뢰구간이 1을 포함하면 유의하지 않다.',
      '비례위험 가정: 위험비가 시간이 지나도 일정하다고 가정한다. 이 도구는 가정 검정(Schoenfeld 잔차)을 하지 않으므로, 집단 변수는 Kaplan–Meier 생존곡선이 서로 교차하지 않는지 함께 확인하세요.']
  });
  var result = { analysis: 'cox', title: 'Cox 비례위험모형', blocks: blocks, warnings: warnings };
  if (opt.save) {
    var risk = new Array(dataset.n).fill(null);
    rowsOk.forEach(function (r, idx) { risk[r] = Math.exp(lpC[idx]); });
    result.saveColumns = [{ name: 'Cox위험점수', label: '상대 위험 exp(선형예측값, 평균 공변량 기준) (Cox)', scale: '연속', values: risk, fixed: 4 }];
  }
  return result;
}

if (typeof module !== 'undefined') {
  module.exports = { coxFit: coxFit, coxConcordance: coxConcordance, runCox: runCox };
}
