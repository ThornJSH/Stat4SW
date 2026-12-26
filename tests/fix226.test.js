/**
 * 2.2.6에서 고친 계산과 화면 글의 시험. 기준값은 R 4.3.3 psych::ICC(lmer = FALSE)의 출력이거나 이 파일에서 정의대로 센 값이다.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const Data = require('../src/Data.js');
const Agr = require('../src/Stats_Agreement.js');
const Surv = require('../src/Stats_Survival.js');
const Mod = require('../src/Stats_Moderation.js');
const Efa = require('../src/Stats_Efa.js');
const Pow = require('../src/Stats_Power.js');
const Km = require('../src/Stats_Kmeans.js');
const Ol = require('../src/Stats_Ologit.js');
const Rel = require('../src/Stats_Relation.js');
const Med = require('../src/Stats_Mediation.js');

const near = (a, e, tol) => typeof a === 'number' && Math.abs(a - e) <= tol * Math.max(1e-300, Math.abs(e));
const table = (res, caption) => res.blocks.find(b => b.type === 'table' && b.caption.startsWith(caption));
const words = res => JSON.stringify(res.blocks) + JSON.stringify(res.warnings);

function ds(cols, scales) {
  const names = Object.keys(cols);
  const rows = [names].concat(cols[names[0]].map((_, i) => names.map(nm => cols[nm][i])));
  return Data.buildDataset(rows, names.map(nm => ({ name: nm, label: '', scale: (scales && scales[nm]) || 'scale', valueLabels: {}, missing: [] })));
}

/** 시드가 있는 표준정규 난수 n개 */
function normals(rnd, n) {
  return Array.from({ length: n }, () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()));
}

/* ---------- 급내상관: 오차가 0일 때 ---------- */

test('ICC: 평가자들이 완전히 일치하면 1이고 F와 구간은 비운다', () => {
  const a = [1, 2, 4, 5, 7, 9];
  Agr.iccCompute([a, a.slice()], 95).rows.forEach(r => {
    assert.equal(r.icc, 1);
    assert.ok(r.F === null && r.p === null && r.lo === null && r.hi === null);
  });
  const w = Agr.runIcc(ds({ p: a, q: a }), { vars: ['p', 'q'], options: {} }).warnings.join(' ');
  assert.ok(/오차가 0입니다/.test(w) && !/ICC 를 계산할 수 없습니다/.test(w));
});

test('ICC: 평가자마다 일정하게만 다르면 psych::ICC 와 같다', () => {
  const a = [1, 2, 4, 5, 7, 9];
  const r = Agr.iccCompute([a, a.map(v => v + 1.1), a.map(v => v - 0.3)], 95).rows;
  const by = {};
  r.forEach(x => { by[x.key] = x; });
  [['icc1', 0.94237568], ['icc2', 0.94346167], ['icc3', 1], ['icc1k', 0.98002451], ['icc2k', 0.98041572], ['icc3k', 1]].forEach(([k, v]) => assert.ok(near(by[k].icc, v, 1e-7), k));
  assert.ok(near(by.icc1.F, 50.06135, 1e-7) && by.icc1.df2 === 12 && near(by.icc1.p, 1.2659096e-07, 1e-6));
  assert.ok(near(by.icc1.lo, 0.79819032, 1e-7) && near(by.icc1.hi, 0.99087113, 1e-7));
  assert.ok(near(by.icc1k.lo, 0.92227269, 1e-7) && near(by.icc1k.hi, 0.99693841, 1e-7));
  assert.ok(by.icc2.F === null && by.icc3.lo === null);
});

test('ICC: 값이 모두 같으면 여전히 계산하지 않는다', () => {
  assert.equal(Agr.iccCompute([[3, 3, 3, 3], [3, 3, 3, 3]], 95).rows[0].icc, null);
});

/* ---------- 생존분석: 사건이 없던 집단 ---------- */

test('시점별 생존율: 사건이 없던 집단도 마지막 관측 뒤는 비운다', () => {
  const res = Surv.runKm(ds({ t: [1, 2, 3, 3, 5, 6, 8, 10], e: [0, 0, 0, 0, 1, 1, 0, 1], g: [0, 0, 0, 0, 1, 1, 1, 1] }, { e: 'nominal', g: 'nominal' }),
    { analysis: 'km', time: ['t'], event: ['e'], group: ['g'], options: { eventValue: '1', times: '2, 3, 6' } });
  const rows = table(res, '시점별 생존율').rows;
  assert.deepEqual(rows.slice(0, 3).map(r => r.s), [1, 1, null]);
  assert.ok(near(rows[5].s, 0.5, 1e-12));
});

/* ---------- 조절효과: Johnson-Neyman 구간의 비율 ---------- */

test('Johnson-Neyman 구간의 비율은 합이 100이다', () => {
  const rnd = Med.mulberry32_(1);
  let seen = 0;
  for (let i = 0; i < 60; i++) {
    const x = normals(rnd, 60), w = normals(rnd, 60).map(v => Math.round((50 + 9 * v) * 10) / 10), e = normals(rnd, 60);
    const y = x.map((v, k) => 0.4 * v + 0.05 * v * (w[k] - 50) + e[k]);
    const b = Mod.runModeration(ds({ x: x, w: w, y: y }), { dependent: ['y'], independent: ['x'], moderator: ['w'], covariates: [], options: { center: true } }).blocks
      .find(t => t.type === 'table' && t.caption.indexOf('Johnson') >= 0);
    const pct = b ? b.rows.map(r => r.pct).filter(v => typeof v === 'number') : [];
    if (!pct.length) continue;
    seen++;
    assert.ok(Math.abs(pct.reduce((s, v) => s + v, 0) - 100) < 1e-9, '자료 ' + i);
  }
  assert.ok(seen > 30);
});

/* ---------- 요인분석 ---------- */

test('요인분석: 값이 모두 같은 소수 문항도 걸러낸다', () => {
  const rnd = Med.mulberry32_(2), x = normals(rnd, 80), n1 = normals(rnd, 80), n2 = normals(rnd, 80);
  [0.1, 0.7, 1.2, 3, 4.6].forEach(v => {
    const d = ds({ a: x, b: x.map((q, i) => q + n1[i]), c: x.map((q, i) => q + n2[i]), d: x.map(() => v) });
    assert.throws(() => Efa.runEfa(d, { vars: ['a', 'b', 'c', 'd'], options: {} }), /값이 모두 같/, String(v));
  });
});

/* ---------- 화면 글 ---------- */

test('화면 글이 고른 옵션과 맞는다', () => {
  const rnd = Med.mulberry32_(3), a = normals(rnd, 40), b = normals(rnd, 40);
  const k = std => words(Km.runKmeans(ds({ a: a, b: b }), { vars: ['a', 'b'], options: { k: '2', standardize: std, seed: '1', starts: '5' } }));
  assert.ok(/1은 최댓값/.test(k('range01')) && !/양수는 평균보다/.test(k('range01')) && /양수는 평균보다/.test(k('z')));

  const p = (o) => JSON.stringify(Pow.runPower(null, { options: o }).blocks);
  assert.ok(!/측\)/.test(p({ test: 'anova', solve: 'n', effect: '0.25', k: '3', alpha: '0.05', power: '0.8', tails: 'one' })));
  assert.ok(/\(양측\)/.test(p({ test: 'ttest2', solve: 'n', effect: '0.5', alpha: '0.05', power: '0.8' })));

  const x = normals(rnd, 200), y = x.map(v => { const z = v + normals(rnd, 1)[0]; return z < -1 ? 1 : z < 0 ? 2 : z < 1 ? 3 : 4; });
  assert.ok(/앞 4줄/.test(words(Ol.runOrdinalLogit(ds({ y: y, x: x }, { y: 'ordinal' }), { dependent: ['y'], covariates: ['x'], options: {} }))));

  const c = Rel.runCorrelation(ds({ a: a, b: b }), { vars: ['a', 'b'], options: { pearson: false, spearman: false, kendall: true } });
  assert.ok(!/33 이하인 쌍은/.test(words(c)));
});

/* ---------- 표본 크기, 중요도-만족도, 효과크기 ---------- */

test('검정력: 집단 비와 곱한 수가 딱 정수이면 한 명을 더하지 않는다', () => {
  // 비 1.1, 집단 1이 50명이면 집단 2는 55명 (이진수로는 1.1 × 50 = 55.00000000000001)
  assert.equal(Pow.powerOf('ttest2', 50, 0.5, { alpha: 0.05, tails: 2, ratio: 1.1 }), Pow.powerOf('ttest2', 50, 0.5, { alpha: 0.05, tails: 2, ratio: 55 / 50 - 1e-12 }));
  assert.ok(Pow.powerOf('ttest2', 50, 0.5, { alpha: 0.05, tails: 2, ratio: 1.11 }) > Pow.powerOf('ttest2', 50, 0.5, { alpha: 0.05, tails: 2, ratio: 1.1 }));
});

test('IPA: 소수 자료에서 모든 사람의 차이가 같으면 t를 비운다', () => {
  const Ipa = require('../src/Stats_Ipa.js');
  const imp = [4.1, 3.3, 2.7, 4.6, 3.9, 2.2], perf = imp.map(v => v - 0.3), b = [3.2, 4.1, 2.9, 3.3, 4.4, 2.5];
  const res = Ipa.runIpa(ds({ i1: imp, i2: b, i3: b.map((v, k) => v + k / 10), p1: perf, p2: b.map((v, k) => v - (k % 3) / 7), p3: imp }),
    { importance: ['i1', 'i2', 'i3'], performance: ['p1', 'p2', 'p3'], options: {} });
  const rows = res.blocks.filter(t => t.type === 'table' && t.columns.some(c => c.key === 't')).map(t => t.rows)[0];
  assert.ok(rows[0].t === null || rows[0].t === undefined, JSON.stringify(rows[0]));
  assert.ok(typeof rows[1].t === 'number');
});

test("Cohen's d의 신뢰구간: |t|가 커도 비중심 t로 정확하게 구한다", () => {
  // 기준값: R 4.3.3 에서 비중심 t의 정의를 integrate 로 적분해 uniroot 로 푼 값
  const Eff = require('../src/Stats_Effect.js');
  [[8.45, 40, 39, 6.553783924, 10.339671783], [100, 50, 49, 80.24618366, 119.71444876]].forEach(([d, n, df, lo, hi]) => {
    const c = Eff.effectCI(d, n, df, 95);
    assert.ok(near(c.lo, lo, 1e-9) && near(c.hi, hi, 1e-9) && !c.approx, d + ': ' + c.lo + ' ' + c.hi);
  });
});
