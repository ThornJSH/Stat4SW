/**
 * 계층적 군집분석(병합형). 순수 함수: (dataset, request) → 결과 객체.
 *
 * - 변수는 선택에 따라 표준화(기본 z점수)한 공간에서 사례 간 거리를 구한다 (유클리드, 제곱 유클리드, 맨해튼, 체비쇼프).
 * - 연결법: Ward(최소 분산, 유클리드 거리 전용), 평균 연결(UPGMA), 최장 연결(완전), 최단 연결(단일).
 *   scipy.cluster.hierarchy.linkage 와 같은 정의이다 (Ward 의 높이 = √(2·오차제곱합 증가분), 거리를 제곱하지 않은 Lance–Williams 갱신).
 * - 알고리즘: 최근접 이웃 사슬(nearest-neighbor chain, O(n²)). 병합을 거리순으로 정렬해 단계 번호를 매긴다 (동점은 계산 순서).
 * - 군집 수 K를 정하면 병합을 n − K 번까지만 한 상태로 사례를 군집에 배정한다 (scipy fcluster 의 maxclust 와 같다).
 * - 동류 상관계수(cophenetic correlation): 원래 거리와 덴드로그램에서 두 사례가 합쳐진 높이의 피어슨 상관.
 * - 사례 한도 HC_MAX_N_ (거리 행렬 n² 칸). 덴드로그램은 사례 40건 이하면 모든 잎을, 그보다 많으면 마지막 30개 군집까지만 보여 준다.
 */

/** 이름은 파일마다 고유해야 한다 (GAS는 모든 파일이 한 전역 범위). */
function hcDeps_() {
  if (typeof module !== 'undefined') {
    var data = require('./Data.js');
    var dd = require('./Stats_Distance.js');
    return { getVars: data.getVars, standardizeColumns: dd.standardizeColumns, proximityMatrix: dd.proximityMatrix, dendrogramBlock: require('./Charts.js').dendrogramBlock };
  }
  return { getVars: getVars, standardizeColumns: standardizeColumns, proximityMatrix: proximityMatrix, dendrogramBlock: dendrogramBlock };
}

var HC_MAX_N_ = 2000;
var HC_SHOW_STAGES_ = 50;       // 병합 일정표에 보이는 마지막 단계 수
var HC_LEAF_MAX_ = 40;          // 덴드로그램에서 모든 잎을 그리는 최대 사례 수
var HC_TRUNC_CLUSTERS_ = 30;    // 그보다 많으면 마지막 몇 개 군집까지만 그린다
var HC_MAX_K_ = 30;
var HC_METHODS_ = { ward: 'Ward (최소 분산)', average: '평균 연결 (UPGMA)', complete: '최장 연결 (완전)', single: '최단 연결 (단일)' };
var HC_MEASURES_ = { euclid: '유클리드 거리', sqeuclid: '제곱 유클리드 거리', cityblock: '맨해튼(블록) 거리', chebyshev: '체비쇼프 거리' };

function hcName_(v) { return v.label ? v.label : v.name; }

/**
 * 연결(linkage). D: n×n 대칭 거리 행렬(Float64Array, 행 우선), n ≥ 2.
 * 반환: 거리순으로 정렬된 병합 목록 [{ a, b, h, size }] (a < b). 번호는 잎 0..n−1, i번째 병합이 만든 군집은 n + i.
 */
function hclustLinkage(Din, n, method) {
  if (['ward', 'average', 'complete', 'single'].indexOf(method) < 0) throw new Error('알 수 없는 연결법입니다: ' + method);
  var D = Float64Array.from(Din), size = new Array(n).fill(1), chain = [], raw = [], i, step;
  for (step = 0; step < n - 1; step++) {
    var x = -1, y = -1, minD = Infinity;
    if (chain.length === 0) { for (x = 0; size[x] === 0; x++); chain.push(x); }
    for (;;) {
      x = chain[chain.length - 1];
      if (chain.length > 1) { y = chain[chain.length - 2]; minD = D[x * n + y]; } else { y = -1; minD = Infinity; }
      for (i = 0; i < n; i++) {
        if (size[i] === 0 || i === x) continue;
        var dd = D[x * n + i];
        if (dd < minD) { minD = dd; y = i; }
      }
      if (chain.length > 1 && y === chain[chain.length - 2]) break;
      chain.push(y);
    }
    chain.pop(); chain.pop();
    if (x > y) { var tmp = x; x = y; y = tmp; }
    var nx = size[x], ny = size[y];
    raw.push({ x: x, y: y, h: minD, size: nx + ny });
    size[x] = 0; size[y] = nx + ny;
    for (i = 0; i < n; i++) {
      var ni = size[i];
      if (ni === 0 || i === y) continue;
      var dxi = D[x * n + i], dyi = D[y * n + i], nd;
      if (method === 'single') nd = Math.min(dxi, dyi);
      else if (method === 'complete') nd = Math.max(dxi, dyi);
      else if (method === 'average') nd = (nx * dxi + ny * dyi) / (nx + ny);
      else nd = Math.sqrt(Math.max(0, ((nx + ni) * dxi * dxi + (ny + ni) * dyi * dyi - ni * minD * minD) / (nx + ny + ni)));
      D[i * n + y] = nd; D[y * n + i] = nd;
    }
  }
  raw.sort(function (p, q) { return p.h - q.h; });
  var parent = [], total = 2 * n - 1;
  for (i = 0; i < total; i++) parent.push(i);
  var find = function (v) { while (parent[v] !== v) { parent[v] = parent[parent[v]]; v = parent[v]; } return v; };
  return raw.map(function (m, idx) {
    var a = find(m.x), b = find(m.y);
    parent[a] = n + idx; parent[b] = n + idx;
    return { a: Math.min(a, b), b: Math.max(a, b), h: m.h, size: m.size };
  });
}

/** 군집 수가 K일 때 사례의 군집 번호(0부터, 큰 군집이 앞, 같으면 먼저 나온 사례 순) */
function hclustCut(merges, n, K) {
  var parent = [], total = 2 * n - 1, i;
  for (i = 0; i < total; i++) parent.push(i);
  var find = function (v) { while (parent[v] !== v) { parent[v] = parent[parent[v]]; v = parent[v]; } return v; };
  for (i = 0; i < n - K; i++) { parent[find(merges[i].a)] = n + i; parent[find(merges[i].b)] = n + i; }
  var roots = [], sizes = {}, first = {}, rootOf = new Array(n);
  for (i = 0; i < n; i++) {
    var r = find(i); rootOf[i] = r;
    if (!(r in sizes)) { sizes[r] = 0; first[r] = i; roots.push(r); }
    sizes[r]++;
  }
  roots.sort(function (p, q) { return sizes[q] - sizes[p] || first[p] - first[q]; });
  var num = {};
  roots.forEach(function (r, k) { num[r] = k; });
  return rootOf.map(function (r) { return num[r]; });
}

/** 동류(cophenetic) 상관계수: 원래 거리 D(위삼각)와 두 사례가 처음 한 군집이 된 높이의 피어슨 상관. 계산할 수 없으면 null */
function hclustCophenetic(D, n, merges) {
  var members = [], i, j, k;
  for (i = 0; i < n; i++) members.push([i]);
  var sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, cnt = 0;
  var add = function (a, b, h) {
    var d = D[a * n + b];
    cnt++; sx += d; sy += h; sxx += d * d; syy += h * h; sxy += d * h;
  };
  merges.forEach(function (m, idx) {
    var A = members[m.a], B = members[m.b];
    for (j = 0; j < A.length; j++) for (k = 0; k < B.length; k++) add(A[j], B[k], m.h);
    members[n + idx] = A.concat(B);
    members[m.a] = null; members[m.b] = null;
  });
  var vx = sxx - sx * sx / cnt, vy = syy - sy * sy / cnt;
  return vx > 0 && vy > 0 ? (sxy - sx * sy / cnt) / Math.sqrt(vx * vy) : null;
}

/** 마지막 m개 군집만 남기는 축약: 잎은 그 시점의 군집. 반환: { leaves: [{ id, size }], merges: [{ a, b, h }] } (번호는 잎 0..m−1, 병합 i는 m + i) */
function hclustTruncate_(merges, n, m) {
  var done = n - m, i, sizeOf = {};
  var leafIds = [], idMap = {};
  var alive = {};
  for (i = 0; i < n; i++) alive[i] = true;
  for (i = 0; i < done; i++) { alive[merges[i].a] = false; alive[merges[i].b] = false; alive[n + i] = true; }
  var keys = Object.keys(alive).map(Number).filter(function (k) { return alive[k]; }).sort(function (p, q) { return p - q; });
  keys.forEach(function (k, idx) {
    idMap[k] = idx; leafIds.push(k);
    sizeOf[k] = k < n ? 1 : merges[k - n].size;
  });
  var out = [];
  for (i = done; i < n - 1; i++) {
    out.push({ a: idMap[merges[i].a], b: idMap[merges[i].b], h: merges[i].h });
    idMap[n + i] = m + (i - done);
  }
  return { leaves: leafIds.map(function (k) { return { id: k, size: sizeOf[k] }; }), merges: out };
}

function runHclust(dataset, request) {
  var d = hcDeps_();
  var vars = d.getVars(dataset, request.vars, { numeric: true });
  if (vars.length < 2) throw new Error('변수를 2개 이상 선택하세요.');
  var opt = request.options || {};
  var method = opt.method || 'ward', measure = opt.measure || 'euclid';
  if (!HC_METHODS_[method]) throw new Error('알 수 없는 연결법입니다: ' + method);
  if (!HC_MEASURES_[measure]) throw new Error('알 수 없는 거리 측도입니다: ' + measure);
  if (method === 'ward' && measure !== 'euclid') throw new Error('Ward 방법은 유클리드 거리에서만 쓸 수 있습니다. 거리를 유클리드로 바꾸거나 다른 연결법을 고르세요.');
  var std = opt.standardize === 'none' || opt.standardize === 'range01' ? opt.standardize : 'z';
  var K = opt.k === undefined || opt.k === null || opt.k === '' ? 3 : Number(opt.k);
  var noCut = K === 0;
  if (!noCut && (!isFinite(K) || K !== Math.floor(K) || K < 2 || K > HC_MAX_K_)) throw new Error('군집 수는 2~' + HC_MAX_K_ + '의 정수여야 합니다 (0이면 나누지 않고 덴드로그램만).');

  var labelVars = request.labels && request.labels.length ? d.getVars(dataset, request.labels, { numeric: false }) : [];
  if (labelVars.length > 1) throw new Error('사례 이름 변수는 하나만 고르세요.');
  var rowsOk = [], i, a;
  for (i = 0; i < dataset.n; i++) {
    var ok = true;
    for (a = 0; a < vars.length; a++) if (dataset.data[vars[a].name][i] === null) { ok = false; break; }
    if (ok) rowsOk.push(i);
  }
  var n = rowsOk.length, k = vars.length, warnings = [];
  if (dataset.n > n) warnings.push('목록별 결측 제거로 ' + (dataset.n - n) + '건을 제외했습니다 (사용한 사례 ' + n + '건).');
  if (n < 3) throw new Error('사례가 3건 이상 있어야 합니다 (현재 ' + n + '건).');
  if (n > HC_MAX_N_) throw new Error('사례가 ' + n + '건으로 너무 많습니다 (최대 ' + HC_MAX_N_ + '건). 계층적 군집분석은 사례 간 거리 행렬(n²)을 만들어야 합니다. k-평균 군집분석을 쓰거나 표본을 줄이세요.');
  if (!noCut && K > n) throw new Error('군집 수(' + K + ')가 사례 수(' + n + ')보다 클 수 없습니다.');
  var names = vars.map(hcName_);
  var cols = vars.map(function (v) { return rowsOk.map(function (r) { return dataset.data[v.name][r]; }); });
  var work = d.standardizeColumns(cols, std, names);
  var X = rowsOk.map(function (r, idx) { return work.map(function (c) { return c[idx]; }); });
  if (std === 'none') {
    var sds = cols.map(function (c) { var m = 0, s = 0, t; for (t = 0; t < n; t++) m += c[t]; m /= n; for (t = 0; t < n; t++) s += (c[t] - m) * (c[t] - m); return Math.sqrt(s / (n - 1)); });
    var pos = sds.filter(function (s) { return s > 0; });
    if (pos.length >= 2 && Math.max.apply(null, pos) / Math.min.apply(null, pos) > 10) {
      warnings.push('변수의 표준편차가 크게 다릅니다 (최대/최소 ' + (Math.max.apply(null, pos) / Math.min.apply(null, pos)).toFixed(1) + '배). 표준화하지 않으면 단위가 큰 변수가 거리를 좌우합니다. 표준화(z점수)를 고려하세요.');
    }
  }

  var M = d.proximityMatrix(X, measure, {});
  var D = new Float64Array(n * n), j;
  for (i = 0; i < n; i++) for (j = 0; j < n; j++) D[i * n + j] = M[i][j];
  var merges = hclustLinkage(D, n, method);
  var caseLabel = function (idx) {
    if (labelVars.length) { var v = dataset.data[labelVars[0].name][rowsOk[idx]]; if (v !== null && v !== undefined && String(v) !== '') return String(v); }
    return '사례 ' + (idx + 1);
  };
  var nodeLabel = function (id) { return id < n ? caseLabel(id) : '단계 ' + (id - n + 1) + '의 군집'; };

  var F3 = { type: 'fixed', digits: 3 };
  var blocks = [];
  blocks.push({
    type: 'table', caption: '처리 요약',
    columns: [{ key: 'label', label: '' }, { key: 'n', label: 'N', format: { type: 'int' } }],
    rows: [{ label: '분석에 포함', n: n }, { label: '결측으로 제외', n: dataset.n - n }, { _kind: 'total', label: '합계', n: dataset.n }],
    notes: ['목록별 결측 제거: 선택한 모든 변수가 유효한 사례만 썼다. 표준화: ' + (std === 'z' ? 'z점수' : std === 'range01' ? '범위 0~1' : '하지 않음') + ' (변수별). 연결법: ' + HC_METHODS_[method] + ', 거리: ' + HC_MEASURES_[measure] + '.']
  });

  var coph = hclustCophenetic(D, n, merges);
  var cophText = coph === null ? '계산할 수 없음' : coph.toFixed(3);
  var lastN = Math.min(10, merges.length);
  var jumpRows = [], bestJump = null;
  for (i = merges.length - lastN; i < merges.length; i++) {
    var gap = i > 0 ? merges[i].h - merges[i - 1].h : null;
    jumpRows.push({ clusters: n - i - 1, h: merges[i].h, gap: gap });
    if (gap !== null && (bestJump === null || gap > bestJump.gap)) bestJump = { clustersBefore: n - i, gap: gap };
  }
  blocks.push({
    type: 'table', caption: '군집 구조 요약',
    columns: [{ key: 'label', label: '' }, { key: 'value', label: '값' }],
    rows: [
      { label: '병합 횟수', value: String(merges.length) },
      { label: '마지막 병합의 거리(전체 높이)', value: Number(merges[merges.length - 1].h.toPrecision(5)).toString() },
      { label: '동류 상관계수 (cophenetic)', value: cophText }
    ],
    notes: ['동류 상관계수는 원래 사례 간 거리와 덴드로그램이 말하는 거리(두 사례가 한 군집이 된 높이)의 상관으로, 1에 가까울수록 계층 구조가 원래 거리를 잘 보존한다 (관행적으로 0.75 이상이면 쓸 만하다고 본다).']
  });

  // 병합 일정표 (마지막 HC_SHOW_STAGES_ 단계)
  var from = Math.max(0, merges.length - HC_SHOW_STAGES_);
  blocks.push({
    type: 'table', caption: '병합 일정표' + (from > 0 ? ' (마지막 ' + HC_SHOW_STAGES_ + '단계)' : ''),
    columns: [{ key: 'stage', label: '단계', format: { type: 'int' } }, { key: 'a', label: '합쳐진 군집 1' }, { key: 'b', label: '합쳐진 군집 2' },
      { key: 'h', label: '병합 거리', format: { type: 'fixed', digits: 4 } }, { key: 'size', label: '새 군집 크기', format: { type: 'int' } }, { key: 'left', label: '남은 군집 수', format: { type: 'int' } }],
    rows: merges.slice(from).map(function (m, idx) { return { stage: from + idx + 1, a: nodeLabel(m.a), b: nodeLabel(m.b), h: m.h, size: m.size, left: n - (from + idx) - 1 }; }),
    notes: ['각 단계에서 가장 가까운 두 군집을 합친다. 병합 거리가 갑자기 커지기 직전이 나눌 만한 군집 수의 후보이다.' +
      (from > 0 ? ' 사례가 많아 앞쪽 ' + from + '단계(작은 군집끼리의 병합)는 생략했다.' : '')]
  });

  blocks.push({
    type: 'table', caption: '군집 수 판단 보조 (마지막 ' + lastN + '번의 병합)',
    columns: [{ key: 'clusters', label: '병합 후 군집 수', format: { type: 'int' } }, { key: 'h', label: '병합 거리', format: { type: 'fixed', digits: 4 } }, { key: 'gap', label: '직전 병합보다 늘어난 거리', format: { type: 'fixed', digits: 4 } }],
    rows: jumpRows,
    notes: [bestJump ? '이 구간에서 거리가 가장 크게 늘어난 곳은 군집이 ' + bestJump.clustersBefore + '개에서 ' + (bestJump.clustersBefore - 1) + '개로 합쳐질 때이다. 그 직전인 ' + bestJump.clustersBefore + '개 군집이 후보이다 (참고일 뿐 정답은 아니며 해석 가능성도 함께 본다).' : '비교할 병합이 부족합니다.']
  });

  var labels = null;
  if (!noCut) {
    labels = hclustCut(merges, n, K);
    var sizes = new Array(K).fill(0), means = [];
    labels.forEach(function (l) { sizes[l]++; });
    for (var g = 0; g < K; g++) means.push(new Array(k).fill(0));
    labels.forEach(function (l, idx) { for (var t = 0; t < k; t++) means[l][t] += cols[t][idx] / sizes[l]; });
    var minShare = Math.min.apply(null, sizes) / n;
    if (sizes.indexOf(1) >= 0) warnings.push('사례가 1건뿐인 군집이 있습니다. 이상치 한 개가 따로 묶였을 수 있습니다 (최단·최장 연결법에서 흔합니다).');
    else if (minShare < 0.05) warnings.push('가장 작은 군집이 전체의 ' + (minShare * 100).toFixed(1) + '%(' + Math.min.apply(null, sizes) + '건)뿐입니다.');
    blocks.push({
      type: 'table', caption: '군집별 사례 수 (' + K + '개 군집)',
      columns: [{ key: 'label', label: '군집' }, { key: 'n', label: 'N', format: { type: 'int' } }, { key: 'pct', label: '%', format: { type: 'fixed', digits: 1 } }],
      rows: sizes.map(function (s, g2) { return { label: '군집 ' + (g2 + 1), n: s, pct: s / n * 100 }; }).concat([{ _kind: 'total', label: '합계', n: n, pct: 100 }]),
      notes: ['군집 번호는 큰 군집부터 매겼다.']
    });
    var cenCols = [{ key: 'label', label: '군집' }];
    names.forEach(function (nm, jj) { cenCols.push({ key: 'v' + jj, label: nm, format: F3 }); });
    blocks.push({
      type: 'table', caption: '군집별 변수 평균 (원래 단위)', columns: cenCols,
      rows: means.map(function (mv, g3) { var r = { label: '군집 ' + (g3 + 1) }; mv.forEach(function (v, jj) { r['v' + jj] = v; }); return r; })
    });
  }

  if (opt.dendrogram !== false) {
    var m2 = Math.min(n, n <= HC_LEAF_MAX_ ? n : HC_TRUNC_CLUSTERS_);
    var tr = hclustTruncate_(merges, n, m2);
    var truncated = m2 < n;
    var leaves = tr.leaves.map(function (lf) {
      var cl = null;
      if (labels) {
        // 이 잎(군집)에 속한 사례의 군집 (축약했으면 모두 같다)
        cl = lf.id < n ? labels[lf.id] : null;
      }
      return { label: lf.id < n ? caseLabel(lf.id) : '(' + lf.size + '건)', size: lf.size, cluster: cl };
    });
    if (labels && truncated) {
      // 축약한 잎(군집)에 속한 사례의 군집 번호: 모두 같으면 그 번호, 아니면 null
      var node;
      var members = function (id) { var out = [], st = [id]; while (st.length) { node = st.pop(); if (node < n) out.push(node); else { st.push(merges[node - n].a); st.push(merges[node - n].b); } } return out; };
      tr.leaves.forEach(function (lf, idx) {
        if (lf.id >= n) { var mem = members(lf.id); var cls = {}; mem.forEach(function (c) { cls[labels[c]] = true; }); var keys = Object.keys(cls); leaves[idx].cluster = keys.length === 1 ? Number(keys[0]) : null; }
      });
    }
    var cutH = null;
    if (!noCut && K < n && K <= m2) cutH = (merges[n - K - 1].h + merges[n - K].h) / 2;
    blocks.push(d.dendrogramBlock('덴드로그램 (' + HC_METHODS_[method] + ', ' + HC_MEASURES_[measure] + ')', leaves, tr.merges, cutH, '병합 거리', truncated, n));
  }

  var result = { analysis: 'hclust', title: '계층적 군집분석', blocks: blocks, warnings: warnings };
  if (opt.save && labels) {
    var lab = new Array(dataset.n).fill(null);
    rowsOk.forEach(function (r, idx) { lab[r] = labels[idx] + 1; });
    var vl = [];
    for (var g4 = 1; g4 <= K; g4++) vl.push(g4 + '=군집 ' + g4);
    result.saveColumns = [{ name: '계층군집번호', label: '군집 번호 (계층적, ' + HC_METHODS_[method].split(' ')[0] + ', K=' + K + ')', scale: '명목', values: lab, valueLabels: vl.join(', ') }];
  }
  return result;
}

if (typeof module !== 'undefined') {
  module.exports = { hclustLinkage: hclustLinkage, hclustCut: hclustCut, hclustCophenetic: hclustCophenetic, hclustTruncate_: hclustTruncate_, runHclust: runHclust, HC_MAX_N_: HC_MAX_N_ };
}
