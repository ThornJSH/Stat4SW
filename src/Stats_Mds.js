/**
 * 다차원 척도법(MDS, 고전적/계량형 Torgerson). 순수 함수: (dataset, request) → 결과 객체.
 *
 * - 변수(표준화는 기본 z점수)에서 사례 간 거리 D(유클리드, 맨해튼, 체비쇼프)를 구하고, 이중 중심화 B = −½·J·D²·J (J = I − 11ᵀ/n)의
 *   고유분해로 좌표 = (양의 고유값의 제곱근) × 고유벡터를 만든다. R 의 cmdscale 과 같은 정의이다.
 * - 유클리드 거리이면 B 는 반양정치라 음수 고유값이 없고 결과는 주성분 점수와 같다. 다른 거리는 음수 고유값이 생길 수 있다.
 * - 적합도: GOF = 선택한 차원의 고유값 합 / (양의 고유값 합) (cmdscale 의 GOF[2]), 스트레스-1 = √(Σ(δ − d)² / Σ d²)
 *   (δ = 원래 거리, d = 배치도 위 거리, 쌍은 i < j). 분모가 배치도 거리인 것은 Kruskal(1964, Psychometrika 29(1), 1–27)의 정의이다.
 *   2.2.1 까지는 분모에 원래 거리 Σ δ² 를 써서 값이 대개 더 작게(더 좋게) 나왔다.
 * - 고유분해는 Householder 삼중대각화 + 암묵적 QL(EISPACK tred2·tql2, JAMA)이다. 사례 한도 MDS_MAX_N_ (O(n³)).
 */

/** 이름은 파일마다 고유해야 한다 (GAS는 모든 파일이 한 전역 범위). */
function mdsDeps_() {
  if (typeof module !== 'undefined') {
    var data = require('./Data.js');
    var dd = require('./Stats_Distance.js');
    return { getVars: data.getVars, standardizeColumns: dd.standardizeColumns, proximityMatrix: dd.proximityMatrix, configChartBlock: require('./Charts.js').configChartBlock };
  }
  return { getVars: getVars, standardizeColumns: standardizeColumns, proximityMatrix: proximityMatrix, configChartBlock: configChartBlock };
}

var MDS_MAX_N_ = 500;
var MDS_MAX_DIMS_ = 5;
var MDS_SHOW_COORDS_ = 30;
var MDS_EIG_SHOW_ = 10;
var MDS_MEASURES_ = { euclid: '유클리드 거리', cityblock: '맨해튼(블록) 거리', chebyshev: '체비쇼프 거리' };

function mdsName_(v) { return v.label ? v.label : v.name; }

/**
 * 대칭 행렬 A (n×n 배열의 배열)의 고유분해. 반환: { values (오름차순), vectors (n×n, 열 j 가 j번째 고유벡터) }. A 는 바뀌지 않는다.
 */
function mdsEigen_(A) {
  var n = A.length, V = A.map(function (r) { return r.slice(); }), d = new Array(n), e = new Array(n);
  var i, j, k, f, g, h, hh, scale;
  // tred2
  for (j = 0; j < n; j++) d[j] = V[n - 1][j];
  for (i = n - 1; i > 0; i--) {
    scale = 0; h = 0;
    for (k = 0; k < i; k++) scale += Math.abs(d[k]);
    if (scale === 0) {
      e[i] = d[i - 1];
      for (j = 0; j < i; j++) { d[j] = V[i - 1][j]; V[i][j] = 0; V[j][i] = 0; }
    } else {
      for (k = 0; k < i; k++) { d[k] /= scale; h += d[k] * d[k]; }
      f = d[i - 1]; g = Math.sqrt(h);
      if (f > 0) g = -g;
      e[i] = scale * g; h -= f * g; d[i - 1] = f - g;
      for (j = 0; j < i; j++) e[j] = 0;
      for (j = 0; j < i; j++) {
        f = d[j]; V[j][i] = f; g = e[j] + V[j][j] * f;
        for (k = j + 1; k <= i - 1; k++) { g += V[k][j] * d[k]; e[k] += V[k][j] * f; }
        e[j] = g;
      }
      f = 0;
      for (j = 0; j < i; j++) { e[j] /= h; f += e[j] * d[j]; }
      hh = f / (h + h);
      for (j = 0; j < i; j++) e[j] -= hh * d[j];
      for (j = 0; j < i; j++) {
        f = d[j]; g = e[j];
        for (k = j; k <= i - 1; k++) V[k][j] -= (f * e[k] + g * d[k]);
        d[j] = V[i - 1][j]; V[i][j] = 0;
      }
    }
    d[i] = h;
  }
  for (i = 0; i < n - 1; i++) {
    V[n - 1][i] = V[i][i]; V[i][i] = 1; h = d[i + 1];
    if (h !== 0) {
      for (k = 0; k <= i; k++) d[k] = V[k][i + 1] / h;
      for (j = 0; j <= i; j++) {
        g = 0;
        for (k = 0; k <= i; k++) g += V[k][i + 1] * V[k][j];
        for (k = 0; k <= i; k++) V[k][j] -= g * d[k];
      }
    }
    for (k = 0; k <= i; k++) V[k][i + 1] = 0;
  }
  for (j = 0; j < n; j++) { d[j] = V[n - 1][j]; V[n - 1][j] = 0; }
  V[n - 1][n - 1] = 1; e[0] = 0;
  // tql2
  for (i = 1; i < n; i++) e[i - 1] = e[i];
  e[n - 1] = 0;
  var ff = 0, tst1 = 0, eps = Math.pow(2, -52), l, m, iter, p, r, c, c2, c3, el1, s, s2, dl1;
  for (l = 0; l < n; l++) {
    tst1 = Math.max(tst1, Math.abs(d[l]) + Math.abs(e[l]));
    m = l;
    while (m < n) { if (Math.abs(e[m]) <= eps * tst1) break; m++; }
    if (m > l) {
      iter = 0;
      do {
        iter++;
        if (iter > 200) throw new Error('고유값 계산이 수렴하지 않았습니다.');
        g = d[l]; p = (d[l + 1] - g) / (2 * e[l]); r = Math.sqrt(p * p + 1);
        if (p < 0) r = -r;
        d[l] = e[l] / (p + r); d[l + 1] = e[l] * (p + r);
        dl1 = d[l + 1]; h = g - d[l];
        for (i = l + 2; i < n; i++) d[i] -= h;
        ff += h;
        p = d[m]; c = 1; c2 = c; c3 = c; el1 = e[l + 1]; s = 0; s2 = 0;
        for (i = m - 1; i >= l; i--) {
          c3 = c2; c2 = c; s2 = s;
          g = c * e[i]; h = c * p; r = Math.sqrt(p * p + e[i] * e[i]);
          e[i + 1] = s * r; s = e[i] / r; c = p / r; p = c * d[i] - s * g;
          d[i + 1] = h + s * (c * g + s * d[i]);
          for (k = 0; k < n; k++) { h = V[k][i + 1]; V[k][i + 1] = s * V[k][i] + c * h; V[k][i] = c * V[k][i] - s * h; }
        }
        p = -s * s2 * c3 * el1 * e[l] / dl1; e[l] = s * p; d[l] = c * p;
      } while (Math.abs(e[l]) > eps * tst1);
    }
    d[l] = d[l] + ff; e[l] = 0;
  }
  for (i = 0; i < n - 1; i++) {
    k = i; p = d[i];
    for (j = i + 1; j < n; j++) if (d[j] < p) { k = j; p = d[j]; }
    if (k !== i) {
      d[k] = d[i]; d[i] = p;
      for (j = 0; j < n; j++) { p = V[j][i]; V[j][i] = V[j][k]; V[j][k] = p; }
    }
  }
  return { values: d, vectors: V };
}

/**
 * 고전적 MDS. D: n×n 거리 행렬(배열의 배열, 대칭, 대각선 0), dims: 좌표 차원 수 (최대 n−1).
 * 반환: { eig (내림차순 모든 고유값), coords (n × dims), gof (양의 고유값 기준), gofAbs (|고유값| 기준), stress (스트레스-1) }
 * 좌표의 부호는 임의라서, 열마다 절댓값이 가장 큰 값이 양수가 되게 맞춘다.
 */
function mdsClassical(D, dims) {
  return mdsFit_(D).config(dims);
}

/** 고유분해를 한 번만 하고, 차원 수마다 좌표·적합도를 돌려주는 객체 { eig, config(dims) } */
function mdsFit_(D) {
  var n = D.length, i, j, B = [], rowMean = new Array(n).fill(0), grand = 0;
  for (i = 0; i < n; i++) { B.push(new Array(n)); for (j = 0; j < n; j++) { var q = D[i][j] * D[i][j]; B[i][j] = q; rowMean[i] += q / n; } grand += rowMean[i] / n; }
  for (i = 0; i < n; i++) for (j = 0; j < n; j++) B[i][j] = -0.5 * (B[i][j] - rowMean[i] - rowMean[j] + grand);
  var e = mdsEigen_(B);
  var order = e.values.map(function (v, idx) { return idx; }).sort(function (p, q) { return e.values[q] - e.values[p]; });
  var eig = order.map(function (idx) { return e.values[idx]; });
  var pos = 0, abs = 0;
  eig.forEach(function (v) { if (v > 0) pos += v; abs += Math.abs(v); });
  return {
    eig: eig,
    config: function (dims) {
      var coords = [], r;
      for (r = 0; r < n; r++) coords.push(new Array(dims).fill(0));
      for (var t = 0; t < dims; t++) {
        var lam = Math.max(eig[t], 0), vec = order[t], best = 0, sign = 1;
        for (r = 0; r < n; r++) if (Math.abs(e.vectors[r][vec]) > best) { best = Math.abs(e.vectors[r][vec]); sign = e.vectors[r][vec] < 0 ? -1 : 1; }
        for (r = 0; r < n; r++) coords[r][t] = sign * e.vectors[r][vec] * Math.sqrt(lam);
      }
      var top = 0;
      for (var u = 0; u < dims; u++) top += Math.max(eig[u], 0);
      return { eig: eig, coords: coords, gof: pos > 0 ? top / pos : null, gofAbs: abs > 0 ? top / abs : null, stress: mdsStress_(D, coords) };
    }
  };
}

/**
 * 스트레스-1 = √(Σ(δ − d)² / Σ d²), 쌍 i < j. δ = 원래 거리, d = 배치도 거리 (Kruskal 1964).
 * 고전적 척도법은 거리를 변환하지 않으므로 Kruskal 의 d̂ 자리에 원래 거리를 그대로 쓴다. 배치도 거리가 모두 0이면 null
 */
function mdsStress_(D, coords) {
  var n = D.length, num = 0, den = 0, i, j, t;
  for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) {
    var s = 0;
    for (t = 0; t < coords[i].length; t++) s += (coords[i][t] - coords[j][t]) * (coords[i][t] - coords[j][t]);
    var dh = Math.sqrt(s);
    num += (D[i][j] - dh) * (D[i][j] - dh); den += dh * dh;
  }
  return den > 0 ? Math.sqrt(num / den) : null;
}

function runMds(dataset, request) {
  var d = mdsDeps_();
  var vars = d.getVars(dataset, request.vars, { numeric: true });
  if (vars.length < 2) throw new Error('변수를 2개 이상 선택하세요.');
  var opt = request.options || {};
  var measure = opt.measure || 'euclid';
  if (!MDS_MEASURES_[measure]) throw new Error('알 수 없는 거리 측도입니다: ' + measure);
  var std = opt.standardize === 'none' || opt.standardize === 'range01' ? opt.standardize : 'z';
  var dims = opt.dims === undefined || opt.dims === null || opt.dims === '' ? 2 : Number(opt.dims);
  if (!isFinite(dims) || dims !== Math.floor(dims) || dims < 1 || dims > MDS_MAX_DIMS_) throw new Error('차원 수는 1~' + MDS_MAX_DIMS_ + '의 정수여야 합니다.');
  var labelVars = request.labels && request.labels.length ? d.getVars(dataset, request.labels, { numeric: false }) : [];
  if (labelVars.length > 1) throw new Error('사례 이름 변수는 하나만 고르세요.');

  var rowsOk = [], i, a;
  for (i = 0; i < dataset.n; i++) {
    var ok = true;
    for (a = 0; a < vars.length; a++) if (dataset.data[vars[a].name][i] === null) { ok = false; break; }
    if (ok) rowsOk.push(i);
  }
  var n = rowsOk.length, warnings = [];
  if (dataset.n > n) warnings.push('목록별 결측 제거로 ' + (dataset.n - n) + '건을 제외했습니다 (사용한 사례 ' + n + '건).');
  if (n < 4) throw new Error('사례가 4건 이상 있어야 합니다 (현재 ' + n + '건).');
  if (n > MDS_MAX_N_) throw new Error('사례가 ' + n + '건으로 너무 많습니다 (최대 ' + MDS_MAX_N_ + '건). 다차원 척도법은 사례 수의 세제곱에 비례해 오래 걸립니다. 표본을 줄이거나 주성분(요인분석)을 쓰세요.');
  if (dims > n - 1) throw new Error('차원 수(' + dims + ')는 사례 수 − 1(' + (n - 1) + ') 이하여야 합니다.');
  var names = vars.map(mdsName_);
  var cols = vars.map(function (v) { return rowsOk.map(function (r) { return dataset.data[v.name][r]; }); });
  var work = d.standardizeColumns(cols, std, names);
  var X = rowsOk.map(function (r, idx) { return work.map(function (c) { return c[idx]; }); });
  if (std === 'none') {
    var sds = cols.map(function (c) { var m = 0, s = 0, t; for (t = 0; t < n; t++) m += c[t]; m /= n; for (t = 0; t < n; t++) s += (c[t] - m) * (c[t] - m); return Math.sqrt(s / (n - 1)); });
    var pos2 = sds.filter(function (s) { return s > 0; });
    if (pos2.length >= 2 && Math.max.apply(null, pos2) / Math.min.apply(null, pos2) > 10) {
      warnings.push('변수의 표준편차가 크게 다릅니다 (최대/최소 ' + (Math.max.apply(null, pos2) / Math.min.apply(null, pos2)).toFixed(1) + '배). 표준화하지 않으면 단위가 큰 변수가 배치를 좌우합니다.');
    }
  }
  var D = d.proximityMatrix(X, measure, {});
  var mfit = mdsFit_(D), fit = mfit.config(dims);
  var maxEig = fit.eig[0], minEig = fit.eig[fit.eig.length - 1];
  var hasNeg = minEig < -1e-8 * Math.max(1, Math.abs(maxEig));
  if (hasNeg) warnings.push('음수 고유값이 있습니다(최소 ' + Number(minEig.toPrecision(3)) + '). 거리가 유클리드 공간에 정확히 놓이지 않아 일부 정보가 배치도에 담기지 않습니다. 설명 비율은 양의 고유값 합 기준입니다.');
  if (fit.stress !== null && fit.stress > 0.2) warnings.push('스트레스-1이 ' + fit.stress.toFixed(3) + '로 큽니다. 이 차원 수로는 원래 거리를 잘 나타내지 못합니다 (차원 수를 늘려 보세요).');
  var caseLabel = function (idx) {
    if (labelVars.length) { var v = dataset.data[labelVars[0].name][rowsOk[idx]]; if (v !== null && v !== undefined && String(v) !== '') return String(v); }
    return '사례 ' + (idx + 1);
  };

  var F3 = { type: 'fixed', digits: 3 };
  var blocks = [];
  blocks.push({
    type: 'table', caption: '처리 요약',
    columns: [{ key: 'label', label: '' }, { key: 'n', label: 'N', format: { type: 'int' } }],
    rows: [{ label: '분석에 포함', n: n }, { label: '결측으로 제외', n: dataset.n - n }, { _kind: 'total', label: '합계', n: dataset.n }],
    notes: ['목록별 결측 제거: 선택한 모든 변수가 유효한 사례만 썼다. 표준화: ' + (std === 'z' ? 'z점수' : std === 'range01' ? '범위 0~1' : '하지 않음') + ' (변수별). 거리: ' + MDS_MEASURES_[measure] + '. 고전적(계량형) 다차원 척도법.']
  });
  blocks.push({
    type: 'table', caption: '적합도 요약',
    columns: [{ key: 'label', label: '' }, { key: 'value', label: '값', format: F3 }],
    rows: [
      { label: '차원 수', value: String(dims) },
      { label: '설명 비율 (GOF, 양의 고유값 기준)', value: fit.gof },
      { label: '설명 비율 (GOF, |고유값| 기준)', value: fit.gofAbs },
      { label: '스트레스-1', value: fit.stress }
    ],
    notes: ['설명 비율은 선택한 차원의 고유값 합을 전체(양의 고유값)로 나눈 값으로 1에 가까울수록 좋다. 스트레스-1은 원래 거리와 배치도 위 거리의 차이를 배치도 거리의 크기로 나눈 값(Kruskal 1964)이며 작을수록 좋다. Kruskal(1964)은 경험에 따른 어림값으로 0.05는 좋음, 0.1은 보통, 0.2는 나쁨이라고 했다. 비계량 척도법에서 나온 기준이고 사례가 많을수록 스트레스가 커지므로(Mair 외 2022) 참고로만 본다.']
  });
  var posCount = fit.eig.filter(function (v) { return v > 1e-10 * Math.max(1, Math.abs(maxEig)); }).length;
  var posSum = 0;
  fit.eig.forEach(function (v) { if (v > 0) posSum += v; });
  var eRows = [], cum = 0, showN = Math.min(Math.max(posCount, dims), MDS_EIG_SHOW_);
  for (i = 0; i < showN; i++) {
    cum += Math.max(fit.eig[i], 0);
    eRows.push({ dim: i + 1, eig: fit.eig[i], pct: posSum > 0 ? 100 * Math.max(fit.eig[i], 0) / posSum : null, cum: posSum > 0 ? 100 * cum / posSum : null, _bold: i < dims });
  }
  blocks.push({
    type: 'table', caption: '고유값 (처음 ' + showN + '개)',
    columns: [{ key: 'dim', label: '차원', format: { type: 'int' } }, { key: 'eig', label: '고유값', format: F3 }, { key: 'pct', label: '설명 비율(%)', format: { type: 'fixed', digits: 1 } }, { key: 'cum', label: '누적(%)', format: { type: 'fixed', digits: 1 } }],
    rows: eRows,
    notes: ['굵은 줄이 선택한 차원이다. 고유값이 급격히 줄어드는 곳(꺾이는 곳)까지를 차원 수로 삼는 것이 보통이다.']
  });
  var maxD = Math.min(MDS_MAX_DIMS_, n - 1), dRows = [];
  for (i = 1; i <= maxD; i++) {
    var sub = mfit.config(i);
    dRows.push({ dims: i, gof: sub.gof, stress: sub.stress, _bold: i === dims });
  }
  blocks.push({
    type: 'table', caption: '차원 수별 적합도',
    columns: [{ key: 'dims', label: '차원 수', format: { type: 'int' } }, { key: 'gof', label: '설명 비율(GOF)', format: F3 }, { key: 'stress', label: '스트레스-1', format: F3 }],
    rows: dRows,
    notes: ['차원이 늘수록 스트레스는 대개 줄어든다 (유클리드가 아닌 거리에서는 다시 늘 수도 있다). 스트레스가 더 줄지 않는 곳, 또는 해석할 수 있는 가장 작은 차원 수를 고른다.']
  });
  var cCols = [{ key: 'label', label: '사례' }];
  for (i = 0; i < dims; i++) cCols.push({ key: 'x' + i, label: '차원 ' + (i + 1), format: F3 });
  var showC = Math.min(n, MDS_SHOW_COORDS_);
  blocks.push({
    type: 'table', caption: '배치도 좌표' + (n > showC ? ' (앞 ' + showC + '건)' : ''), columns: cCols,
    rows: fit.coords.slice(0, showC).map(function (c, idx) { var r = { label: caseLabel(idx) }; c.forEach(function (v, t) { r['x' + t] = v; }); return r; }),
    notes: ['좌표의 방향(부호)과 회전은 임의라서 해석할 수 없고, 점 사이의 거리만 의미가 있다.' + (n > showC ? ' 전체 좌표는 "좌표를 데이터 탭에 저장" 옵션으로 저장할 수 있다.' : '')]
  });
  if (dims >= 2) {
    blocks.push(d.configChartBlock('배치도 (차원 1 × 차원 2)', fit.coords.map(function (c, idx) { return { x: c[0], y: c[1], label: caseLabel(idx) }; }), '차원 1', '차원 2'));
  }

  var result = { analysis: 'mds', title: '다차원 척도법 (MDS)', blocks: blocks, warnings: warnings };
  if (opt.save) {
    result.saveColumns = [];
    for (var t2 = 0; t2 < dims; t2++) {
      var vals = new Array(dataset.n).fill(null);
      rowsOk.forEach(function (r, idx) { vals[r] = fit.coords[idx][t2]; });
      result.saveColumns.push({ name: 'MDS' + (t2 + 1), label: 'MDS 좌표 ' + (t2 + 1), scale: '연속', values: vals, fixed: 4 });
    }
  }
  return result;
}

if (typeof module !== 'undefined') {
  module.exports = { mdsEigen_: mdsEigen_, mdsClassical: mdsClassical, mdsFit_: mdsFit_, mdsStress_: mdsStress_, runMds: runMds, MDS_MAX_N_: MDS_MAX_N_ };
}
