const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Data = require('../src/Data.js');
const M = require('../src/Stats_Mds.js');
const Dist = require('../src/Stats_Distance.js');
const Ch = require('../src/Charts.js');
const R = require('../src/Render.js');
const Ex = require('../src/Export.js');

const ref = JSON.parse(fs.readFileSync(path.join(__dirname, 'reference', 'cluster.json'), 'utf8'));
const table = (res, caption) => res.blocks.find(b => b.type === 'table' && b.caption.startsWith(caption));
const near = (a, e, tol) => Math.abs(a - e) <= tol * Math.max(1, Math.abs(e));
const varsOf = c => Array.from({ length: c.values[0].length }, (_, j) => 'x' + (j + 1));
const dsOf = (values, names) => Data.buildDataset([varsOf({ values }).concat(names ? ['이름'] : [])].concat(values.map((v, i) => v.concat(names ? [names[i]] : []))), []);
function cfgDist(coords) {
  const out = [];
  for (let i = 0; i < coords.length; i++) for (let j = i + 1; j < coords.length; j++) out.push(Math.sqrt(coords[i].reduce((s, v, t) => s + (v - coords[j][t]) ** 2, 0)));
  return out;
}
function DOf(c) {
  const Z = Dist.standardizeColumns(varsOf(c).map((_, j) => c.values.map(r => r[j])), 'z', []);
  return Dist.proximityMatrix(c.values.map((_, i) => Z.map(col => col[i])), c.measure, {});
}

test('mdsEigen_: 대칭 행렬의 고유분해 — A·v = λ·v, 직교성, 오름차순 (numpy 없이 성질로 확인)', () => {
  const n = 12, A = [];
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) { A.push(new Array(n).fill(0)); }
  for (let i = 0; i < n; i++) for (let j = i; j < n; j++) { const v = rnd() * 4 - 2; A[i][j] = v; A[j][i] = v; }
  const e = M.mdsEigen_(A);
  for (let k = 1; k < n; k++) assert.ok(e.values[k] >= e.values[k - 1]);
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      let av = 0;
      for (let j = 0; j < n; j++) av += A[i][j] * e.vectors[j][k];
      assert.ok(Math.abs(av - e.values[k] * e.vectors[i][k]) < 1e-10, '고유식 ' + k);
    }
    for (let l = 0; l <= k; l++) {
      let dot = 0;
      for (let i = 0; i < n; i++) dot += e.vectors[i][k] * e.vectors[i][l];
      assert.ok(Math.abs(dot - (k === l ? 1 : 0)) < 1e-10, '직교 ' + k + ',' + l);
    }
  }
  const tr = A.reduce((a, r, i) => a + r[i], 0);
  assert.ok(Math.abs(e.values.reduce((a, v) => a + v, 0) - tr) < 1e-10);
  assert.deepEqual(M.mdsEigen_([[5]]).values, [5]);
});

test('mdsClassical: numpy eigh 기준값 — 고유값, GOF, 스트레스-1, 배치도 거리 (유클리드·맨해튼·체비쇼프, 음수 고유값 포함)', () => {
  assert.equal(ref.mds.length, 4);
  ref.mds.forEach(c => {
    const D = DOf(c);
    const fit = M.mdsClassical(D, c.dims);
    c.eig.forEach((v, i) => assert.ok(near(fit.eig[i], v, 1e-9), `${c.name} 고유값 ${i} ${fit.eig[i]} vs ${v}`));
    assert.ok(near(fit.eig[fit.eig.length - 1], c.eig_min, 1e-9), c.name + ' 최소 고유값');
    assert.ok(near(fit.gof, c.gof, 1e-9) && near(fit.gofAbs, c.gof_abs, 1e-9), c.name + ' GOF');
    assert.ok(near(fit.stress, c.stress, 1e-9), `${c.name} 스트레스 ${fit.stress} vs ${c.stress}`);
    const cd = cfgDist(fit.coords);
    assert.equal(cd.length, c.config_dist.length);
    cd.forEach((v, i) => assert.ok(near(v, c.config_dist[i], 1e-8), c.name + ' 배치도 거리 ' + i));
    for (let t = 1; t <= 5; t++) assert.ok(near(M.mdsClassical(D, t).stress, c.dim_stress[t - 1], 1e-9), c.name + ' 차원 ' + t + ' 스트레스');
  });
});

test('mdsStress_: 분모는 배치도 거리 (Kruskal 1964) — 손계산과 정의대로 다시 계산한 값', () => {
  // 배치도 점 0, 1, 3 (거리 1, 3, 2 → 제곱합 14), 원래 거리는 한 쌍만 1 크다 (1, 4, 2) → √(1/14). 원래 거리로 나누면 √(1/21)
  const D = [[0, 1, 4], [1, 0, 2], [4, 2, 0]];
  assert.ok(Math.abs(M.mdsStress_(D, [[0], [1], [3]]) - Math.sqrt(1 / 14)) < 1e-15);
  assert.equal(M.mdsStress_(D, [[0], [0], [0]]), null);
  ref.mds.forEach(c => {
    const D2 = DOf(c);
    let num = 0, den = 0, k = 0;
    for (let i = 0; i < D2.length; i++) for (let j = i + 1; j < D2.length; j++, k++) { num += (D2[i][j] - c.config_dist[k]) ** 2; den += c.config_dist[k] ** 2; }
    assert.ok(near(M.mdsClassical(D2, c.dims).stress, Math.sqrt(num / den), 1e-8), c.name);
  });
});

test('runMds: 스트레스-1이 0.2를 넘으면 경고 (체비쇼프 2차원, 원래 거리로 나누면 0.198이라 놓치던 예)', () => {
  const c = ref.mds[2], warned = dims => M.runMds(dsOf(c.values), { vars: varsOf(c), options: { measure: c.measure, dims } }).warnings.some(w => w.startsWith('스트레스-1이 0.217로 큽니다'));
  assert.ok(warned(2) && !warned(3));
});

test('runMds: 결과 표·배치도·저장 열이 기준값과 같다', () => {
  const c = ref.mds[0];
  const res = M.runMds(dsOf(c.values), { vars: varsOf(c), options: { measure: c.measure, standardize: 'z', dims: c.dims, save: true } });
  assert.equal(res.analysis, 'mds');
  const fitT = table(res, '적합도 요약').rows;
  assert.ok(near(fitT[1].value, c.gof, 1e-9) && near(fitT[3].value, c.stress, 1e-9));
  const eg = table(res, '고유값').rows;
  assert.ok(near(eg[0].eig, c.eig[0], 1e-9) && eg[0]._bold && eg[1]._bold && !eg[2]._bold);
  assert.ok(Math.abs(eg[eg.length - 1].cum - 100) < 1e-9 || eg[eg.length - 1].cum <= 100);
  const dr = table(res, '차원 수별 적합도').rows;
  assert.equal(dr.length, 5);
  dr.forEach((r, i) => assert.ok(near(r.stress, c.dim_stress[i], 1e-9)));
  assert.equal(table(res, '배치도 좌표').rows.length, 25);
  const ch = res.blocks.find(b => b.kind === 'config');
  assert.equal(ch.points.length, 25);
  assert.equal(res.saveColumns.length, 2);
  assert.deepEqual(res.saveColumns.map(s => s.name), ['MDS1', 'MDS2']);
  const cd = cfgDist(res.saveColumns[0].values.map((v, i) => [v, res.saveColumns[1].values[i]]));
  cd.forEach((v, i) => assert.ok(near(v, c.config_dist[i], 1e-8)));
  assert.ok(R.renderResultHtml(res).includes('<svg') && Ex.resultToGrid(res).rows.length > 10);
});

test('runMds: 음수 고유값·스트레스 경고, 사례 이름 변수, 입력 검증', () => {
  const nonEuc = ref.mds[1];
  const names = nonEuc.values.map((_, i) => '지역' + (i + 1));
  const res = M.runMds(dsOf(nonEuc.values, names), { vars: varsOf(nonEuc), labels: ['이름'], options: { measure: 'cityblock', dims: 2 } });
  assert.ok(res.warnings.some(w => w.includes('음수 고유값')));
  assert.equal(table(res, '배치도 좌표').rows[0].label, '지역1');
  assert.equal(res.blocks.find(b => b.kind === 'config').points[0].label, '지역1');
  const c = ref.mds[0], ds = dsOf(c.values), v = varsOf(c);
  assert.throws(() => M.runMds(ds, { vars: [v[0]], options: {} }), /2개 이상/);
  assert.throws(() => M.runMds(ds, { vars: v, options: { dims: 0 } }), /1~5/);
  assert.throws(() => M.runMds(ds, { vars: v, options: { dims: 6 } }), /1~5/);
  assert.throws(() => M.runMds(ds, { vars: v, options: { measure: 'x' } }), /알 수 없는 거리/);
  assert.throws(() => M.runMds(Data.buildDataset([['a', 'b'], [1, 2], [2, 3], [4, 9]], []), { vars: ['a', 'b'], options: {} }), /4건 이상/);
  const big = Data.buildDataset([['a', 'b']].concat(Array.from({ length: M.MDS_MAX_N_ + 1 }, (_, i) => [i, (i * 7) % 11])), []);
  assert.throws(() => M.runMds(big, { vars: ['a', 'b'], options: {} }), /너무 많습니다/);
  const one = M.runMds(ds, { vars: v, options: { dims: 1 } });
  assert.ok(!one.blocks.some(b => b.kind === 'config'));
});

test('배치도 차트: 점 이름, 같은 축 단위, 집단 색', () => {
  const pts = [{ x: 0, y: 0, label: '가' }, { x: 2, y: 1, label: '나' }, { x: -1, y: -1, label: '다', g: 1 }];
  const html = Ch.renderChartHtml(Ch.configChartBlock('배치도', pts, '차원 1', '차원 2'));
  assert.ok(html.includes('<svg') && html.includes('>가<') && html.includes('두 축의 단위는 같다'));
  assert.ok(Ch.renderChartHtml(Ch.configChartBlock('x', [], '', '')).includes('그릴 데이터가 없습니다'));
  const many = Array.from({ length: 60 }, (_, i) => ({ x: i, y: i % 5, label: 'p' + i }));
  assert.ok(!Ch.renderChartHtml(Ch.configChartBlock('많음', many, '', '')).includes('>p3<'));
});
