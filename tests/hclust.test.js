const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Data = require('../src/Data.js');
const H = require('../src/Stats_Hclust.js');
const Dist = require('../src/Stats_Distance.js');
const Ch = require('../src/Charts.js');
const R = require('../src/Render.js');
const Ex = require('../src/Export.js');

const ref = JSON.parse(fs.readFileSync(path.join(__dirname, 'reference', 'cluster.json'), 'utf8'));
const table = (res, caption) => res.blocks.find(b => b.type === 'table' && b.caption.startsWith(caption));
const near = (a, e, tol) => Math.abs(a - e) <= tol * Math.max(1, Math.abs(e));

function dsOf(values, extraCols) {
  const p = values[0].length;
  const header = Array.from({ length: p }, (_, j) => 'x' + (j + 1)).concat(extraCols ? ['이름'] : []);
  const rows = [header].concat(values.map((v, i) => v.concat(extraCols ? [extraCols[i]] : [])));
  return Data.buildDataset(rows, []);
}
const varsOf = c => Array.from({ length: c.values[0].length }, (_, j) => 'x' + (j + 1));
function zD(c) {
  const Z = Dist.standardizeColumns(varsOf(c).map((_, j) => c.values.map(r => r[j])), 'z', []);
  const X = c.values.map((_, i) => Z.map(col => col[i]));
  const M = Dist.proximityMatrix(X, c.measure, {});
  const n = X.length, D = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) D[i * n + j] = M[i][j];
  return { D, n };
}
/** 번호와 상관없이 같은 묶음이면 같게: 처음 나온 순서대로 다시 번호 */
function normPart(labels) { const m = new Map(); return labels.map(l => { if (!m.has(l)) m.set(l, m.size); return m.get(l); }); }

test('hclustLinkage: scipy linkage 기준값 — 병합 높이·크기, 군집 배정(fcluster maxclust), 동류 상관계수 (연결법 4종, 거리 4종)', () => {
  assert.equal(ref.hclust.length, 7);
  ref.hclust.forEach(c => {
    const { D, n } = zD(c);
    const merges = H.hclustLinkage(D, n, c.method);
    assert.equal(merges.length, n - 1);
    merges.forEach((m, i) => {
      assert.ok(near(m.h, c.heights[i], 1e-9), `${c.name} 단계 ${i + 1} 높이 ${m.h} vs ${c.heights[i]}`);
      assert.equal(m.size, c.sizes[i], `${c.name} 단계 ${i + 1} 크기`);
      assert.ok(m.a < m.b);
    });
    for (let i = 1; i < merges.length; i++) assert.ok(merges[i].h >= merges[i - 1].h - 1e-12, '높이는 줄지 않는다');
    assert.deepEqual(normPart(H.hclustCut(merges, n, c.k)), c.partition, c.name + ' 군집 배정');
    const sizes = new Array(c.k).fill(0);
    H.hclustCut(merges, n, c.k).forEach(l => sizes[l]++);
    assert.deepEqual(sizes, c.cluster_sizes, c.name + ' 군집 크기(큰 순)');
    assert.ok(near(H.hclustCophenetic(D, n, merges), c.coph, 1e-9), c.name + ' 동류 상관 ' + H.hclustCophenetic(D, n, merges) + ' vs ' + c.coph);
  });
});

test('runHclust: 결과 표(병합 일정표, 군집 수 판단 보조, 군집별 사례 수·평균), 덴드로그램, 저장 열이 기준값과 같다', () => {
  const c = ref.hclust[0];
  const ds = dsOf(c.values);
  const res = H.runHclust(ds, { vars: varsOf(c), options: { method: c.method, measure: c.measure, standardize: 'z', k: c.k, save: true } });
  assert.equal(res.analysis, 'hclust');
  const sched = table(res, '병합 일정표');
  assert.equal(sched.rows.length, 39);
  sched.rows.forEach((r, i) => { assert.ok(near(r.h, c.heights[i], 1e-9)); assert.equal(r.size, c.sizes[i]); assert.equal(r.left, 40 - i - 1); });
  assert.ok(table(res, '군집 수 판단 보조').rows.length === 10);
  const sz = table(res, '군집별 사례 수 (3개 군집)').rows;
  assert.deepEqual(sz.slice(0, 3).map(r => r.n), c.cluster_sizes);
  const sav = res.saveColumns[0];
  assert.equal(sav.name, '계층군집번호');
  assert.deepEqual(normPart(sav.values), c.partition);
  assert.equal(sav.valueLabels, '1=군집 1, 2=군집 2, 3=군집 3');
  const dn = res.blocks.find(b => b.type === 'chart' && b.kind === 'dendrogram');
  assert.equal(dn.leaves.length, 40);
  assert.equal(dn.merges.length, 39);
  assert.ok(dn.cutHeight > c.heights[36] && dn.cutHeight < c.heights[37]);       // K=3 → 37번째 병합 뒤 38번째 전 (0부터 n−K−1=36, n−K=37)
  assert.ok(R.renderResultHtml(res).includes('<svg') && R.renderResultHtml(res).includes('덴드로그램'));
  assert.ok(Ex.resultToGrid(res).rows.length > 10);
  const cm = table(res, '군집별 변수 평균');
  assert.equal(cm.rows.length, 3);
});

test('runHclust: 사례가 많으면 덴드로그램은 마지막 30개 군집까지만, 사례 이름 변수는 잎 이름과 일정표에 쓰인다', () => {
  const c = ref.hclust[6];
  const res = H.runHclust(dsOf(c.values), { vars: varsOf(c), options: { method: 'ward', k: 4 } });
  const dn = res.blocks.find(b => b.kind === 'dendrogram');
  assert.equal(dn.truncated, true);
  assert.equal(dn.leaves.length, 30);
  assert.equal(dn.merges.length, 29);
  assert.equal(dn.leaves.reduce((a, l) => a + l.size, 0), 120);
  assert.ok(dn.leaves.every(l => l.cluster !== null), '군집 수 4 ≤ 30 이므로 모든 잎이 한 군집에 속한다');
  assert.equal(table(res, '병합 일정표').rows.length, 50);
  assert.ok(table(res, '병합 일정표').caption.includes('마지막 50단계'));
  const small = ref.hclust[0];
  const names = small.values.map((_, i) => '도시' + (i + 1));
  const res2 = H.runHclust(dsOf(small.values, names), { vars: varsOf(small), labels: ['이름'], options: { method: 'average', k: 3 } });
  assert.ok(table(res2, '병합 일정표').rows.some(r => /^도시\d+$/.test(r.a)));
  assert.equal(res2.blocks.find(b => b.kind === 'dendrogram').leaves[0].label.startsWith('도시'), true);
});

test('runHclust: 입력 검증과 경고', () => {
  const c = ref.hclust[0];
  const ds = dsOf(c.values);
  const v = varsOf(c);
  assert.throws(() => H.runHclust(ds, { vars: [v[0]], options: {} }), /2개 이상/);
  assert.throws(() => H.runHclust(ds, { vars: v, options: { method: 'ward', measure: 'cityblock' } }), /Ward 방법은 유클리드/);
  assert.throws(() => H.runHclust(ds, { vars: v, options: { k: 1 } }), /2~30/);
  assert.throws(() => H.runHclust(ds, { vars: v, options: { k: 41 } }), /2~30|사례 수/);
  assert.throws(() => H.runHclust(ds, { vars: v, options: { method: 'x' } }), /알 수 없는 연결법/);
  assert.throws(() => H.runHclust(Data.buildDataset([['a', 'b'], [1, 2], [2, 3]], []), { vars: ['a', 'b'], options: {} }), /3건 이상/);
  const big = Data.buildDataset([['a', 'b']].concat(Array.from({ length: H.HC_MAX_N_ + 1 }, (_, i) => [i, i % 7])), []);
  assert.throws(() => H.runHclust(big, { vars: ['a', 'b'], options: {} }), /너무 많습니다/);
  const withMissing = Data.buildDataset([['a', 'b'], [1, 2], [2, ''], [3, 1], [5, 4], [6, 9], [8, 8]], []);
  const r = H.runHclust(withMissing, { vars: ['a', 'b'], options: { k: 2 } });
  assert.ok(r.warnings.some(w => w.includes('1건을 제외')));
  const none = H.runHclust(ds, { vars: v, options: { k: 0, dendrogram: false } });
  assert.ok(!none.blocks.some(b => b.kind === 'dendrogram') && !table(none, '군집별 사례 수') && !none.saveColumns);
  const out = Data.buildDataset([['a', 'b'], [1, 1], [1.1, 1.2], [0.9, 1], [1, 0.9], [50, 50], [1.2, 1.1]], []);
  const o = H.runHclust(out, { vars: ['a', 'b'], options: { method: 'single', k: 2 } });
  assert.ok(o.warnings.some(w => w.includes('1건뿐인 군집')));
});

test('덴드로그램 차트: 잎 이름, 점선, 축약 안내가 SVG에 들어간다', () => {
  const b = Ch.dendrogramBlock('덴드로그램', [{ label: '가', size: 1, cluster: 0 }, { label: '나', size: 1, cluster: 0 }, { label: '다', size: 1, cluster: 1 }], [{ a: 0, b: 1, h: 1 }, { a: 2, b: 3, h: 3 }], 2, '병합 거리', false, 3);
  const html = Ch.renderChartHtml(b);
  assert.ok(html.includes('<svg') && html.includes('>가<') && html.includes('stroke-dasharray'));
  const tr = Ch.dendrogramBlock('덴드로그램', [{ label: '(5건)', size: 5, cluster: null }, { label: '(7건)', size: 7, cluster: null }], [{ a: 0, b: 1, h: 2 }], null, '병합 거리', true, 12);
  assert.ok(Ch.renderChartHtml(tr).includes('마지막 2개 군집만 표시'));
  assert.ok(Ch.renderChartHtml(Ch.dendrogramBlock('x', [], [], null, '', false, 0)).includes('그릴 데이터가 없습니다'));
});
