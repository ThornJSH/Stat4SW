const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Data = require('../src/Data.js');
const C = require('../src/Stats_Cox.js');
const R = require('../src/Render.js');
const Ex = require('../src/Export.js');

const ref = JSON.parse(fs.readFileSync(path.join(__dirname, 'reference', 'cox.json'), 'utf8'));
const table = (res, caption) => res.blocks.find(b => b.type === 'table' && b.caption.startsWith(caption));
const near = (a, e, tol) => Math.abs(a - e) <= tol * Math.max(1, Math.abs(e));

function dsOf(c) {
  const covNames = c.factor ? c.names.filter(nm => !nm.startsWith(c.factor.name + ' = ')) : c.names;
  const header = ['time', 'event'].concat(covNames, c.factor ? [c.factor.name] : []);
  const rows = [header];
  for (let i = 0; i < c.n; i++) {
    const row = [c.time[i], c.event[i]];
    covNames.forEach((nm, j) => row.push(c.cols[c.names.indexOf(nm)][i]));
    if (c.factor) row.push(c.factor.codes[i]);
    rows.push(row);
  }
  return { ds: Data.buildDataset(rows, []), covNames };
}
const run = (c, extra) => {
  const { ds, covNames } = dsOf(c);
  return C.runCox(ds, Object.assign({ time: ['time'], event: ['event'], covariates: covNames, factors: c.factor ? [c.factor.name] : [], options: { eventValue: '1', ties: c.ties } }, extra));
};

test('coxFit: statsmodels PHReg 기준값 — 계수, 표준오차, 부분우도, 영모형 우도, 점수 통계량 (Efron·Breslow, 동점 많은 자료 포함)', () => {
  assert.equal(ref.cases.length, 5);
  ref.cases.forEach(c => {
    const X = c.time.map((_, i) => c.cols.map(col => col[i]));
    const f = C.coxFit(c.time, c.event, X, c.ties);
    assert.ok(f.converged, c.name + ' 수렴');
    c.beta.forEach((b, j) => {
      assert.ok(near(f.beta[j], b, 1e-6), `${c.name} B${j} ${f.beta[j]} vs ${b}`);
      assert.ok(near(f.se[j], c.se[j], 1e-6), `${c.name} SE${j} ${f.se[j]} vs ${c.se[j]}`);
    });
    assert.ok(near(f.ll, c.ll, 1e-9) && near(f.ll0, c.ll0, 1e-9), `${c.name} 우도 ${f.ll} ${f.ll0} vs ${c.ll} ${c.ll0}`);
    assert.ok(near(f.score, c.score, 1e-6), `${c.name} score ${f.score} vs ${c.score}`);
  });
});

test('coxConcordance: lifelines concordance_index 기준값', () => {
  ref.cases.forEach(c => {
    const X = c.time.map((_, i) => c.cols.map(col => col[i]));
    const f = C.coxFit(c.time, c.event, X, c.ties);
    const lp = X.map(r => r.reduce((s, v, j) => s + (v - f.mean[j]) * f.beta[j], 0));
    const k = C.coxConcordance(c.time, c.event, lp);
    assert.ok(near(k.c, c.c, 1e-9), `${c.name} C ${k.c} vs ${c.c}`);
  });
  assert.equal(C.coxConcordance([1, 2], [0, 0], [1, 2]).c, null);
  assert.equal(C.coxConcordance([1, 2, 3], [1, 1, 1], [3, 2, 1]).c, 1);
  assert.equal(C.coxConcordance([1, 2, 3], [1, 1, 1], [1, 2, 3]).c, 0);
});

test('runCox: 결과 표(처리 요약, 전체 모형 검정, 모형 요약, 방정식의 변수)가 기준값과 같다 — 범주형 더미 포함', () => {
  ref.cases.forEach(c => {
    const res = run(c, { options: { eventValue: '1', ties: c.ties, conf: '95', save: true } });
    assert.equal(res.analysis, 'cox');
    const ps = table(res, '처리 요약').rows;
    assert.equal(ps[0].n, c.n);
    assert.equal(ps[1].n, c.events);
    const eq = table(res, '방정식의 변수').rows;
    assert.deepEqual(eq.map(r => r.name), c.names, c.name);
    eq.forEach((r, j) => {
      assert.ok(near(r.b, c.beta[j], 1e-6) && near(r.se, c.se[j], 1e-6), c.name + ' B, SE');
      assert.ok(near(r.hr, c.hr[j], 1e-6) && near(r.lo, c.hr_lo[j], 1e-6) && near(r.hi, c.hr_hi[j], 1e-6), c.name + ' 위험비와 구간');
      assert.ok(near(r.wald, (c.beta[j] / c.se[j]) ** 2, 1e-6), c.name + ' Wald');
    });
    const om = table(res, '전체 모형 검정').rows;
    assert.ok(near(om[0].chi2, c.lr, 1e-6) && near(om[0].p, c.lr_p, 1e-5) && om[0].df === c.p, c.name + ' LR');
    assert.ok(near(om[1].chi2, c.score, 1e-6) && near(om[1].p, c.score_p, 1e-5), c.name + ' score');
    const sm = table(res, '모형 요약').rows;
    assert.ok(near(sm[2].value, c.c, 1e-9), c.name + ' C');
    assert.ok(near(sm[0].value, -2 * c.ll, 1e-9) && near(sm[1].value, -2 * c.ll0, 1e-9), c.name + ' -2LL');
    const sv = res.saveColumns[0];
    assert.equal(sv.name, 'Cox위험점수');
    sv.values.forEach((v, i) => assert.ok(near(v, c.risk[i], 1e-5), c.name + ' 위험점수 ' + i));
  });
  const withFactor = run(ref.cases[3]);
  assert.ok(table(withFactor, '처리 요약').notes.join(' ').includes('기준 범주: 1'));
  const html = R.renderResultHtml(run(ref.cases[0]));
  assert.ok(html.includes('방정식의 변수') && html.includes('위험비'));
  assert.ok(Ex.resultToGrid(run(ref.cases[0])).rows.length > 10);
});

test('runCox: 사건값, 결측 제외, 경고(사건 수 부족, 동점 많음, 분리), 입력 검증', () => {
  const c = ref.cases[0];
  const { ds } = dsOf(c);
  const base = { time: ['time'], event: ['event'], covariates: ['x1', 'x2'], options: {} };
  assert.throws(() => C.runCox(ds, Object.assign({}, base, { covariates: [] })), /독립변수/);
  assert.throws(() => C.runCox(ds, Object.assign({}, base, { options: { eventValue: '9' } })), /사건이 한 건도 없습니다/);
  assert.throws(() => C.runCox(ds, Object.assign({}, base, { covariates: ['time'] })), /동시에 쓸 수 없습니다/);
  assert.throws(() => C.runCox(ds, Object.assign({}, base, { event: ['time'] })), /서로 다른 변수/);
  assert.throws(() => C.runCox(ds, Object.assign({}, base, { options: { conf: '120' } })), /신뢰수준/);
  assert.throws(() => C.runCox(Data.buildDataset([['t', 'e', 'x'], [1, 1, 1], [-2, 1, 2], [3, 0, 3], [4, 1, 5]], []), { time: ['t'], event: ['e'], covariates: ['x'], options: {} }), /음수/);
  assert.throws(() => C.runCox(Data.buildDataset([['t', 'e', 'x'], [1, 1, 1], [2, 1, 1], [3, 0, 1], [4, 1, 1]], []), { time: ['t'], event: ['e'], covariates: ['x'], options: {} }), /값이 모두 같아/);
  assert.throws(() => C.runCox(Data.buildDataset([['t', 'e', 'x', 'y'], [1, 1, 1, 2], [2, 1, 2, 1], [3, 0, 3, 5]], []), { time: ['t'], event: ['e'], covariates: ['x', 'y'], options: {} }), /사건 수/);
  const same = Data.buildDataset([['t', 'e', 'x', 'y']].concat([[1, 1, 1, 2], [2, 1, 2, 4], [3, 1, 3, 6], [4, 1, 4, 8], [5, 0, 5, 10], [6, 1, 6, 12]]), []);
  assert.throws(() => C.runCox(same, { time: ['t'], event: ['e'], covariates: ['x', 'y'], options: {} }), /선형결합/);
  const miss = Data.buildDataset([['t', 'e', 'x']].concat(c.time.slice(0, 40).map((t, i) => [t, c.event[i], i === 3 ? '' : c.cols[0][i]])), []);
  const r = C.runCox(miss, { time: ['t'], event: ['e'], covariates: ['x'], options: {} });
  assert.ok(r.warnings.some(w => w.includes('1건을 제외')));
  // 사건 변수에 0/1 이외의 값: 사건값(2)만 사건
  const rows = [['t', 'e', 'x']].concat(c.time.slice(0, 50).map((t, i) => [t, c.event[i] === 1 ? 2 : 1, c.cols[0][i]]));
  const ev2 = C.runCox(Data.buildDataset(rows, []), { time: ['t'], event: ['e'], covariates: ['x'], options: { eventValue: '2' } });
  assert.equal(table(ev2, '처리 요약').rows[1].n, c.event.slice(0, 50).filter(v => v === 1).length);
  // 같은 시점 사건이 많으면 경고, 완전 분리면 경고
  const tied = Data.buildDataset([['t', 'e', 'x']].concat(Array.from({ length: 60 }, (_, i) => [1 + (i % 4), 1, (i * 7) % 11])), []);
  assert.ok(C.runCox(tied, { time: ['t'], event: ['e'], covariates: ['x'], options: {} }).warnings.some(w => w.includes('같은 시점에 사건이 난 사례가 많습니다')));
  const sep = Data.buildDataset([['t', 'e', 'x']].concat(Array.from({ length: 40 }, (_, i) => [i + 1, 1, 100 - i * 2 - 0.5 * (i % 2)])), []);
  let spMsg = '';
  try { spMsg = C.runCox(sep, { time: ['t'], event: ['e'], covariates: ['x'], options: {} }).warnings.join(' '); } catch (e) { spMsg = e.message; }
  assert.ok(/분리|수렴하지|선형결합|매우 큽니다/.test(spMsg), '완전 분리는 경고나 오류로 알린다: ' + spMsg);
});
