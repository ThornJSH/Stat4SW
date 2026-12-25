/**
 * 2.2.4에서 고친 계산의 시험. 기준값은 이 도구의 식을 옮기지 않고 구한 것이다:
 * R 4.3.3의 출력(부른 함수를 옆에 적음), tests/gen_reference_fix224.py 가 따로 계산한 값(reference/fix224.json), 또는 이 파일에서 정의대로 센 값.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Data = require('../src/Data.js');
const Rel = require('../src/Stats_Reliability.js');
const Np = require('../src/Stats_Nonparam.js');
const As = require('../src/Stats_Assumptions.js');
const Log = require('../src/Stats_Logistic.js');
const Cart = require('../src/Stats_Cart.js');
const Med = require('../src/Stats_Mediation.js');
const Mod = require('../src/Stats_Moderation.js');
const Cmp = require('../src/Stats_Compare.js');
const An = require('../src/Stats_Anova.js');
const An2 = require('../src/Stats_Anova2.js');
const Rep = require('../src/Stats_RepAnova.js');
const dist = require('../src/Distributions.js');

const ref = JSON.parse(fs.readFileSync(path.join(__dirname, 'reference', 'fix224.json'), 'utf8'));
const near = (a, e, tol) => typeof a === 'number' && Math.abs(a - e) <= tol * Math.max(1e-300, Math.abs(e));
const table = (res, caption) => res.blocks.find(b => b.type === 'table' && b.caption.startsWith(caption));

/** { 열 이름: 값 배열 } → 데이터셋 (scales: { 열: 척도 }) */
function ds(cols, scales) {
  const names = Object.keys(cols);
  const rows = [names].concat(cols[names[0]].map((_, i) => names.map(nm => cols[nm][i])));
  return Data.buildDataset(rows, names.map(nm => ({ name: nm, label: '', scale: (scales && scales[nm]) || 'scale', valueLabels: {}, missing: [] })));
}

/** 시드가 있는 난수 (시험 자료용): 정수 lo~hi */
function ints(seed) {
  const rnd = Med.mulberry32_(seed);
  return (lo, hi, n) => Array.from({ length: n }, () => lo + Math.floor(rnd() * (hi - lo + 1)));
}

/* ---------- 신뢰도: α의 Feldt 신뢰구간 ---------- */

test('cronbachAlpha: 신뢰구간이 R psych alpha.ci 와 같고 ICC(3,k)의 구간과도 같다', () => {
  const items = [
    [4, 3, 3, 1, 5, 4, 3, 4, 4, 1, 2, 4, 2, 3, 4, 2, 3, 2, 1, 2, 4, 5, 5, 5, 1, 2, 3, 1, 3, 1, 5, 2, 3, 4, 3, 3, 3, 2, 3, 2, 2, 2, 2, 1, 2, 2, 4, 3, 3, 4],
    [2, 5, 4, 2, 3, 3, 3, 3, 4, 3, 4, 3, 2, 2, 1, 2, 4, 2, 4, 3, 2, 1, 4, 5, 1, 1, 3, 2, 5, 4, 5, 1, 2, 4, 4, 2, 3, 1, 3, 1, 2, 1, 4, 2, 3, 4, 3, 3, 5, 3],
    [4, 4, 2, 3, 3, 2, 1, 4, 3, 3, 3, 2, 2, 3, 1, 4, 3, 2, 2, 3, 2, 3, 3, 4, 1, 1, 2, 3, 4, 3, 4, 4, 2, 5, 3, 4, 2, 2, 3, 4, 2, 2, 1, 2, 1, 3, 3, 2, 4, 5],
    [3, 2, 2, 1, 5, 3, 1, 4, 3, 2, 4, 5, 3, 2, 3, 3, 3, 3, 2, 3, 2, 1, 4, 3, 1, 2, 5, 1, 1, 4, 5, 1, 2, 4, 3, 2, 1, 1, 1, 3, 1, 3, 2, 3, 5, 1, 4, 1, 4, 5],
    [4, 3, 4, 2, 4, 3, 3, 4, 4, 4, 4, 3, 2, 4, 5, 3, 3, 2, 3, 1, 3, 3, 5, 4, 1, 3, 4, 3, 3, 2, 4, 2, 3, 5, 3, 3, 3, 1, 5, 3, 3, 2, 3, 1, 2, 4, 2, 2, 4, 3]
  ];
  // R 4.3.3, psych 2.4.1: a <- alpha(X)$total$raw_alpha; alpha.ci(a, n.obs = 50, n.var = 5, p.val = .05 또는 .10)
  const r95 = Rel.cronbachAlpha(items, 95), r90 = Rel.cronbachAlpha(items, 90);
  assert.ok(near(r95.alpha, 0.7066964285714286, 1e-12));
  assert.ok(near(r95.ci.lo, 0.5551075675741699, 1e-10) && near(r95.ci.hi, 0.8179576053443599, 1e-10), JSON.stringify(r95.ci));
  assert.ok(near(r90.ci.lo, 0.5837027328944082, 1e-10) && near(r90.ci.hi, 0.8031408755700364, 1e-10), JSON.stringify(r90.ci));
  const names = items.map((_, j) => 'q' + (j + 1));
  const icc = require('../src/Stats_Agreement.js').runIcc(ds(Object.fromEntries(items.map((v, j) => [names[j], v]))), { vars: names, options: {} });
  const row = icc.blocks.flatMap(b => b.rows || []).find(x => x.label === 'ICC(3,k)');
  assert.ok(near(row.icc, r95.alpha, 1e-10) && near(row.lo, r95.ci.lo, 1e-9) && near(row.hi, r95.ci.hi, 1e-9), JSON.stringify(row));
});

/* ---------- Wilcoxon 부호순위: 소수 자료의 동순위 ---------- */

/** 소수 자릿수 digits 의 자료를 정수로 바꿔 순위를 매긴 답 */
function wilcoxonByIntegers(x, y, digits) {
  const f = Math.pow(10, digits), d = x.map((v, i) => Math.round(v * f) - Math.round(y[i] * f)).filter(v => v !== 0);
  const size = d.map(Math.abs);
  const ranks = size.map(v => size.filter(s => s < v).length + (size.filter(s => s === v).length + 1) / 2);
  const plus = ranks.reduce((s, r, i) => s + (d[i] > 0 ? r : 0), 0), all = ranks.reduce((s, r) => s + r, 0);
  return { n: d.length, plus, z: (plus - all / 2) / Math.sqrt(ranks.reduce((s, r) => s + r * r, 0) / 4) };
}

test('Wilcoxon 부호순위: 십진수로 같은 차이는 같은 순위 (대응표본, 미리 계산한 차이 열의 일표본)', () => {
  const before = [62.5, 60.2, 65.2, 58.1, 68.0, 65.9, 44.5, 83.4, 72.9, 62.2], after = [62.9, 60.3, 65.3, 58.0, 68.9, 66.7, 44.4, 84.4, 73.9, 62.3];
  const d = ds({ before, after, change: before.map((v, i) => v - after[i]) });
  const paired = Np.runWilcoxonPaired(d, { first: ['before'], second: ['after'], options: {} });
  const one = Np.runWilcoxonOne(d, { vars: ['change'], options: { testValue: 0 } });
  [paired, one].forEach(res => {
    // R 4.3.3: wilcox.test(before, after, paired = TRUE, exact = FALSE, correct = FALSE, digits.rank = 7) → V = 6, p = 0.02628382773
    const t = res.blocks[2].rows[0];
    assert.equal(res.blocks[1].rows[1].rankSum, 6);
    assert.ok(Math.abs(t.p - 0.02628382773) < 1e-10, String(t.p));
    assert.equal(t.pExact, null);
  });
});

test('signedRank: 소수 자료 여러 벌에서 정수로 바꿔 센 답과 같다 (작은 수, 원 단위, 진짜 끝자리 차이)', () => {
  [[60, 1], [60, 2], [1e6, 1], [1e9, 2], [0.05, 3]].forEach(([scale, digits], q) => {
    const f = Math.pow(10, digits), rnd = ints(100 + q);
    for (let rep = 0; rep < 40; rep++) {
      const base = rnd(-90, 90, 20), step = rnd(-9, 13, 20);
      const x = base.map(v => Math.round(scale * f + v) / f), y = base.map((v, i) => Math.round(scale * f + v + step[i]) / f), mu = Math.round(scale * f) / f;
      [[Np.signedRank(x, y), wilcoxonByIntegers(x, y, digits)], [Np.signedRank(x, mu), wilcoxonByIntegers(x, x.map(() => mu), digits)]].forEach(([r, w]) => {
        assert.equal(r.n, w.n); assert.equal(r.wPlus, w.plus);
        assert.ok(Math.abs(r.z - w.z) < 1e-10, `${scale} ${digits}: ${r.z} vs ${w.z}`);
      });
    }
  });
});

/* ---------- Lilliefors: 표본 크기 사이의 보간 ---------- */

test('lillieforsTest: 150명 자료의 유의확률이 R nortest 와 가깝다', () => {
  const x = [46.3, 59.94, 54.16, 43.82, 56.72, 35.5, 55.93, 44.38, 56.31, 54.39, 42.33, 55.28, 53.42, 43.54, 70.01, 58.02, 38.18, 40.12, 53.17, 53.12,
    42.73, 62.16, 50.97, 41.37, 46.25, 48.21, 34.47, 41.68, 31.9, 47.06, 56.13, 37.14, 53.22, 38.17, 48.36, 44.84, 37.88, 44.51, 37.75, 52.94,
    50.46, 62.0, 35.37, 60.93, 49.21, 54.05, 48.12, 65.47, 63.86, 60.69, 52.59, 26.62, 55.56, 49.67, 48.66, 54.35, 61.93, 52.67, 45.34, 42.22,
    53.7, 60.99, 55.48, 54.58, 45.49, 37.64, 59.46, 56.06, 31.72, 42.83, 60.01, 60.68, 43.59, 72.53, 64.02, 59.55, 48.72, 36.09, 58.11, 67.79,
    59.14, 39.22, 61.39, 43.35, 28.02, 53.2, 22.9, 51.13, 60.12, 60.38, 77.21, 56.7, 40.17, 56.16, 56.79, 44.17, 32.5, 46.26, 43.06, 46.03,
    48.12, 57.54, 55.96, 64.26, 44.75, 59.05, 32.56, 50.26, 34.15, 41.16, 60.44, 40.49, 64.4, 67.17, 55.37, 47.01, 40.18, 41.63, 49.29, 40.08,
    49.09, 42.21, 56.15, 31.67, 54.83, 59.55, 39.96, 64.71, 65.32, 56.9, 35.08, 52.7, 33.9, 45.44, 37.4, 51.57, 42.54, 53.37, 59.21, 42.95,
    55.4, 45.89, 47.78, 46.95, 42.49, 44.3, 59.09, 60.41, 49.62, 58.33];
  const r = As.lillieforsTest(x);
  // R 4.3.3, nortest 1.0.4: lillie.test(x) → D = 0.07378212001148143, p = 0.04449810908827667 (Dallal–Wilkinson 근사라 조금 다르다). 2.2.3까지는 .067
  assert.ok(near(r.d, 0.07378212001148143, 1e-10) && Math.abs(r.p - 0.0445) < 0.002, String(r.p));
});

test('lillieforsP_: 모의실험으로 구한 10·5·1% 임계값에서 유의확률이 .10, .05, .01 이다 (표에 없는 표본 크기)', () => {
  ref.lilliefors.forEach(c => c.critical.forEach((d, i) => {
    const p = As.lillieforsP_(d, c.n);
    assert.ok(near(p, c.alphas[i], 0.05), `n=${c.n} α=${c.alphas[i]}: ${p}`);                  // 2.2.3까지는 1.3~1.8배
  }));
  const lil = JSON.parse(fs.readFileSync(path.join(__dirname, 'reference', 'lilliefors.json'), 'utf8')).cases.filter(c => c.ptype === 'between');
  assert.equal(lil.length, 3);
  lil.forEach(c => {
    const se = Math.sqrt(c.pSim * (1 - c.pSim) / c.simulations);
    // 유의확률 .95~.99 사이는 표의 간격이 넓어 D 에 대한 직선 보간의 오차(.004쯤)가 모의실험 오차보다 크다
    assert.ok(Math.abs(As.lillieforsTest(c.values).p - c.pSim) < (c.pSim > 0.9 ? 0.004 : 4 * se), c.name);
  });
});

/* ---------- Hosmer–Lemeshow: 사례가 0건인 집단 ---------- */

test('Hosmer-Lemeshow: 빈 집단은 빼고 자유도를 센다 (R로 정의대로 계산한 값)', () => {
  const n = { 1: [13, 4], 2: [8, 3], 3: [8, 2], 4: [11, 10], 5: [10, 6] }, x = [], y = [];                  // 점수: [사례, 사건]
  Object.keys(n).forEach(k => { for (let i = 0; i < n[k][0]; i++) { x.push(Number(k)); y.push(i < n[k][1] ? 1 : 0); } });
  const res = Log.runLogistic(ds({ y, x }), { dependent: ['y'], covariates: ['x'], options: { hl: true, roc: false } });
  // R 4.3.3: p <- fitted(glm(y ~ x, binomial)); g <- droplevels(cut(p, unique(quantile(p, 0:10/10)), include.lowest = TRUE)); 자유도 = nlevels(g) − 2
  const t = table(res, 'Hosmer-Lemeshow 검정'), r = t.rows[0];
  assert.equal(r.df, 2);
  assert.ok(near(r.chi2, 6.766357240095059, 1e-7) && near(r.p, 0.03393940263167934, 1e-7), JSON.stringify(r));
  assert.deepEqual(table(res, 'Hosmer-Lemeshow 검정의 분할표').rows.map(q => q.n), [21, 8, 11, 10]);
  assert.ok(t.notes.some(s => s.includes('사례가 없는 집단은 빼고')));

  const up = (c, df) => dist.pchisq(c, df, false);
  const two = Log.hosmerLemeshow([.25, .25, .25, .75, .75, .75, .75, .75], [1, 0, 1, 0, 1, 0, 1, 0], 10, up);     // 경계 .25, .3, .65, .75 → 가운데 집단은 0건
  assert.deepEqual([two.groups.map(g => g.n), two.empty, two.chi2, two.df, two.p], [[3, 5], 1, null, null, null]);
  const many = Log.hosmerLemeshow(Array.from({ length: 100 }, (_, i) => .05 + .9 * i / 99), Array.from({ length: 100 }, (_, i) => (i + 1) % 2), 10, up);
  assert.deepEqual([many.groups.length, many.empty, many.df], [10, 0, 8]);
});

/* ---------- 의사결정나무: 교차검증의 벌점 ---------- */

test('runCart: 교차검증 오차와 표준오차가 같은 폴드의 scikit-learn 가지치기와 같다 (2·5·10겹)', () => {
  ref.cart.forEach(c => {
    const res = Cart.runCart(ds({ y: c.y, a: c.X[0], b: c.X[1], c: c.X[2] }), {
      dependent: ['y'], covariates: ['a', 'b', 'c'], options: { ...c.params, folds: c.folds, seed: c.seed, prune: 'cv1se' }
    });
    const curve = table(res, '가지치기 곡선').rows;
    assert.equal(curve.length, c.xerror.length);
    curve.forEach((r, k) => {
      assert.ok(near(r.cv, c.xerror[k], 1e-9) && near(r.se, c.se[k], 1e-9), `${c.folds}겹 ${k}: ${r.cv} vs ${c.xerror[k]}`);
      if (k) assert.ok(near(r.alpha, c.alphas[k - 1], 1e-9));
    });
  });
});

/* ---------- 매개효과: 단위가 크게 다른 변수의 부트스트랩 ---------- */

test('runMediation: 매개변수가 원 단위여도 부트스트랩 구간이 표본마다 lstsq 로 푼 값과 같다', () => {
  const c = ref.mediation;
  [1, 1e4, 1e9, 1e-9].forEach(unit => {
    const res = Med.runMediation(ds({ x: c.x, m: c.m.map(v => v * unit), y: c.y }), { dependent: ['y'], independent: ['x'], mediators: ['m'], options: { boot: c.B, seed: c.seed } });
    const r = table(res, '효과 분해').rows.find(q => q.effect.startsWith('간접효과'));
    assert.ok(near(r.se, c.se, 1e-9) && near(r.lo, c.lo, 1e-9) && near(r.hi, c.hi, 1e-9), `단위 ${unit}: ${r.lo} ~ ${r.hi}`);
    assert.ok(!res.warnings.some(w => w.includes('공선성')));
  });
});

test('mediationBootstrap: X·공변량·Y의 단위를 바꾸면 단위만큼만 바뀌고, 진짜 공선성(X가 상수인 표본)은 그대로 버린다', () => {
  const c = ref.mediation, cov = ints(5)(10, 50, c.x.length);
  const go = (ux, uc, uy) => Med.mediationBootstrap(c.x.map(v => v * ux), [c.m], [cov.map(v => v * uc)], c.y.map(v => v * uy), 200, 7).ind[0].map(v => v * ux / uy);
  const base = go(1, 1, 1);
  assert.equal(base.length, 200);
  [[1e6, 1, 1], [1, 1e8, 1], [1, 1, 1e8], [1e-6, 1e6, 1e6]].forEach(u => {
    const got = go(...u);
    assert.equal(got.length, 200, u.join());
    got.forEach((v, i) => assert.ok(Math.abs(v - base[i]) < 1e-9 * 0.2, u.join()));
  });
  const x = [1, 1].concat(new Array(18).fill(0)), rnd = Med.mulberry32_(3), noise = ints(9);
  let constant = 0;
  for (let b = 0; b < 400; b++) { const s = new Set(); for (let t = 0; t < 20; t++) s.add(x[Math.floor(rnd() * 20)]); if (s.size === 1) constant++; }
  const r = Med.mediationBootstrap(x, [noise(-900, 900, 20).map(v => v * 1e5)], [], noise(-900, 900, 20).map(v => v / 100), 400, 3);
  assert.ok(constant > 0);
  assert.equal(r.invalid, constant);
});

/* ---------- 조절효과: Johnson-Neyman 경계 ---------- */

test('moderationFit: Johnson-Neyman 경계가 조절변수의 단위와 중심화에 상관없이 유의확률 .05 인 점이다', () => {
  const c = ref.moderation;                                                      // 경계는 R 4.3.3 lm 을 uniroot 로 푼 값(156.1885715, 371.7928879)과도 같다
  assert.ok(near(c.roots[0], 156.18857145097425, 1e-10) && near(c.roots[1], 371.7928878976126, 1e-10));
  [1, 1e4, 1e8, 1e-6].forEach(unit => [true, false].forEach(center => {
    const fit = Mod.moderationFit({ y: c.y, x: c.x, xName: 'x', w: { type: 'continuous', values: c.w.map(v => v * unit), name: 'w' }, covs: [], center: center, conf: 95 });
    const got = fit.jn.roots.map(r => r / unit);
    assert.equal(got.length, 2, `단위 ${unit}`);
    got.forEach((r, i) => assert.ok(near(r, c.roots[i], 1e-8), `단위 ${unit}: ${r}`));
    assert.deepEqual(fit.jn.regions.map(g => g.sig), [false, true, false]);
  }));
});

/* ---------- 변동이 0인 소수 자료: 계산 찌꺼기로 검정이 나오지 않는다 ---------- */

test('대응 t·Levene·이원·반복측정·혼합 분산분석: 0.1 단위로 변동이 정확히 0이면 검정하지 않는다 (40벌)', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const rnd = ints(seed), n = rnd(3, 40, 1)[0], base = rnd(100, 9000, n), sh = [rnd(1, 99, 3), rnd(1, 99, 3)], w = `시드 ${seed}`;
    const p = Cmp.pairedT(base.map(v => (v + sh[0][0]) / 10), base.map(v => v / 10), 95).test;
    assert.ok(p.t === null && p.sd === 0 && near(p.diff, sh[0][0] / 10, 1e-9), w + ' 대응 t ' + p.t);

    const two = rnd(100, 9000, 6).map(v => v / 10), pairs = [two.slice(0, 2), two.slice(2, 4), two.slice(4)];          // 2건씩: 중심에서 떨어진 거리가 서로 같다
    assert.ok(As.leveneTest(pairs).W === null && As.leveneTest(pairs, true).W === null, w + ' Levene');
    assert.equal(Cmp.independentT(pairs[0], pairs[1], 95).levene.W, null, w + ' 독립 t 의 Levene');

    const cell = rnd(100, 9000, 6), y = [], ia = [], ib = [];
    cell.forEach((v, q) => { for (let t = 0; t < n; t++) { y.push(v / 10); ia.push(Math.floor(q / 3)); ib.push(q % 3); } });
    ['III', 'II'].forEach(type => {
      const a = An2.anova2Analyze(y, ia, ib, 2, 3, type);
      assert.ok(a.sse === 0 && a.terms.every(t => t.F === null && t.p === null), w + ' 이원 ' + type);
    });

    const r = Rep.repeatedAnova(sh[0].map(s => base.map(v => (v + s) / 10)), 95);
    assert.ok(r.ssErr === 0 && r.F === null && r.eps === null && r.mauchly === null && r.pairs.every(q => q.t === null && q.p === null), w + ' 반복측정');

    const N = 2 * n + 1, who = rnd(100, 9000, N), g = who.map((_, i) => (i < n ? 0 : 1));
    let m = Rep.mixedAnova([0, 1, 2].map(j => who.map((v, i) => (v + sh[g[i]][j]) / 10)), g, 2);
    assert.ok(m.errw.ss === 0 && m.time.F === null && m.inter.F === null, w + ' 혼합 개체-내');
    const b = who.map((_, i) => who[(i + 1) % N]);                                 // 사람마다 세 측정의 합이 집단 안에서 같다
    m = Rep.mixedAnova([who.map(v => v / 10), b.map(v => v / 10), who.map((v, i) => ([20000, 23000][g[i]] - v - b[i]) / 10)], g, 2);
    assert.ok(m.between.err.ss === 0 && m.between.group.F === null && m.time.F !== null, w + ' 혼합 개체-간');
  }
});

test('변동이 0인 소수 자료: 화면이 검정할 수 없는 까닭을 알린다', () => {
  const b = [4.1, 5.0, 6.3, 7.7, 5.5, 4.9], a = [4.4, 5.3, 6.6, 8.0, 5.8, 5.2], c = [5.2, 6.1, 7.4, 8.8, 6.6, 6.0];
  const has = (res, s) => assert.ok(res.warnings.some(w => w.includes(s)), s + ' / ' + res.warnings.join(' | '));
  let res = Cmp.runTTestPaired(ds({ a, b }), { first: ['a'], second: ['b'], options: { effect: true, assumptions: true } });
  has(res, '검정할 수 없습니다'); has(res, '효과크기를 계산할 수 없습니다');
  res = Rep.runRepeatedAnova(ds({ b, a, c }), { vars: ['b', 'a', 'c'], options: { posthoc: true } });
  has(res, '오차 제곱합이 0');
  res = Rep.runRepeatedAnova(ds({ b, a, c, g: [1, 1, 1, 2, 2, 2] }, { g: 'nominal' }), { vars: ['b', 'a', 'c'], factor: ['g'], options: { posthoc: true } });
  has(res, '오차 제곱합이 0');
  res = Cmp.runTTestIndependent(ds({ y: [5.1, 5.4, 6.2, 7.9], g: [1, 1, 2, 2] }, { g: 'nominal' }), { dependent: ['y'], factor: ['g'], options: {} });
  has(res, 'Levene 검정을 할 수 없어');
});

test('유효숫자 12자리째에서만 다른 진짜 변동은 0으로 만들지 않는다', () => {
  [[1, 1e-11], [100, 1e-10], [1e6, 1e-6], [1e9, 1e-3], [1e12, 1]].forEach(([size, step]) => {
    const k = [0, 1, 3, 4, 2, 9, 5, 6], n = 8, w = `크기 ${size}`;
    const base = k.map((_, i) => size * (100 + 7 * i) / 200), x = base.map((v, i) => v + size / 4 + step * k[i]), top = k.map(v => size + step * v);
    const mean = k.reduce((s, v) => s + v, 0) / n, ss = k.reduce((s, v) => s + (v - mean) * (v - mean), 0) * step * step;
    const p = Cmp.pairedT(x, base, 95).test;
    assert.ok(near(p.sd, Math.sqrt(ss / 7), 1e-2) && p.t !== null, w + ' 대응 t');
    // Levene 의 정답: 걸음 수 [0, 1, 3, 4]와 [2, 9, 5, 6]에서 계산한 W (단위와 무관)
    assert.ok(near(As.leveneTest([top.slice(0, 4), top.slice(4)]).W, 0.3, 5e-2), w + ' Levene');
    const a = An2.anova2Analyze(top, [0, 0, 0, 0, 1, 1, 1, 1], [0, 0, 1, 1, 0, 0, 1, 1], 2, 2, 'III');
    const sse = [0, 2, 4, 6].reduce((s, i) => s + (k[i] - k[i + 1]) * (k[i] - k[i + 1]) / 2, 0) * step * step;
    assert.ok(near(a.sse, sse, 5e-2) && a.terms[0].F !== null, w + ' 이원');
    const pr = Rep.repPairwise_([x, base], 95)[0];
    assert.ok(near(pr.se, Math.sqrt(ss / 7 / 8), 1e-2) && pr.t !== null, w + ' 쌍별 비교');
    const m = Rep.mixedAnova([x, base, base], [0, 0, 0, 0, 1, 1, 1, 1], 2);
    assert.ok(m.errw.ss > 0 && m.time.F !== null, w + ' 혼합');
  });
});

/* ---------- Šidák: 두 집단의 평균이 똑같을 때 (고치지 않음, 확인만) ---------- */

test('Šidák 사후검정: 두 평균이 똑같아도 멈추지 않고 유의확률 1이다', () => {
  const rows = An.postHoc('sidak', [[1, 2, 3, 2], [1, 2, 3, 2], [4, 5, 6, 7]], 95);
  const p1 = 2 * dist.pt(-3.5 / Math.sqrt((2 + 2 + 5) / 9 / 2), 9);                 // 집단 안 제곱합 2, 2, 5, 자유도 9
  assert.equal(rows[0].p, 1);                                                     // R emmeans(adjust = "sidak") 도 1
  assert.ok(near(rows[1].p, 1 - Math.pow(1 - p1, 3), 1e-9) && rows[1].p === rows[2].p);
});

/* ---------- 마할라노비스 거리: 원 단위 금액 ---------- */

test('마할라노비스 거리는 원 단위 금액에서도 계산되고 단위와 무관하다', () => {
  const D = require('../src/Stats_Distance.js');
  const inc = [2150, 3320, 1870, 4410, 2980, 3650, 2240, 5120, 3070, 2760, 3910, 1990], sat = [3, 4, 2, 4, 5, 3, 2, 5, 3, 1, 4, 3];
  const n = inc.length, mean = v => v.reduce((a, b) => a + b, 0) / n, a = inc.map(v => v - mean(inc)), b = sat.map(v => v - mean(sat));
  const dot = (u, v) => u.reduce((t, x, i) => t + x * v[i], 0), va = dot(a, a) / (n - 1), vb = dot(b, b) / (n - 1), r = dot(a, b) / (n - 1) / Math.sqrt(va * vb);
  [1, 1e4, 1e8, 1e-6].forEach(k => {                        // 변수 2개의 닫힌 식: (z1² − 2r·z1·z2 + z2²) / (1 − r²)
    const res = D.mahalanobisD2([inc.map(v => v * k), sat]);
    res.d2.forEach((d2, i) => {
      const z1 = a[i] / Math.sqrt(va), z2 = b[i] / Math.sqrt(vb);
      assert.ok(near(d2, (z1 * z1 - 2 * r * z1 * z2 + z2 * z2) / (1 - r * r), 1e-9), `단위 ${k} 사례 ${i}`);
    });
    assert.ok(D.mahalanobisD2([inc.map(v => v * k), sat, inc.map((v, i) => v * k + sat[i] * k)]).singular, '겹치는 변수');
  });
});
