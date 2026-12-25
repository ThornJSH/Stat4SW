const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Data = require('../src/Data.js');
const M = require('../src/Stats_Mcnemar.js');
const R = require('../src/Render.js');
const Ex = require('../src/Export.js');

const ref = JSON.parse(fs.readFileSync(path.join(__dirname, 'reference', 'mcnemar.json'), 'utf8'));
const near = (a, e, tol) => (a === null || e === null ? a === e : Math.abs(a - e) <= tol * Math.max(1e-10, Math.abs(e)));
const table = (res, caption) => res.blocks.find(b => b.type === 'table' && b.caption.startsWith(caption));

function dsOf(c, labels) {
  const rows = [['전', '후']];
  c.before.forEach((v, i) => rows.push([v, c.after[i]]));
  return Data.buildDataset(rows, labels ? [{ name: '전', label: '사전 취업', scale: 'nominal', valueLabels: labels, missing: [] }, { name: '후', label: '사후 취업', scale: 'nominal', valueLabels: labels, missing: [] }] : []);
}
const run = (c, extra, labels) => M.runMcnemar(dsOf(c, labels), Object.assign({ first: ['전'], second: ['후'], options: {} }, extra));

test('mcnemarTest: scipy 기준값(정확 p, 카이제곱 p, 비율 차이와 구간, 오즈비의 정확 구간) 5가지', () => {
  assert.equal(ref.cases.length, 5);
  ref.cases.forEach(c => {
    const t = M.mcnemarTest(c.a, c.b, c.c, c.d, 95);
    assert.ok(near(t.exactP, c.exact, 1e-9), `${c.name} 정확 p ${t.exactP} vs ${c.exact}`);
    assert.ok(near(t.chi2, c.chi2, 1e-12) && near(t.chiP, c.chi_p, 1e-8), c.name + ' 카이제곱');
    assert.ok(near(t.diff, c.diff, 1e-12) && near(t.diffLo, c.diff_lo, 1e-8) && near(t.diffHi, c.diff_hi, 1e-8), c.name + ' 비율 차이');
    assert.ok(near(t.odds, c.odds, 1e-12), c.name + ' 오즈비');
    assert.ok(near(t.oddsLo, c.odds_lo, 1e-7) && near(t.oddsHi, c.odds_hi, 1e-7), `${c.name} 오즈비 구간 ${t.oddsLo}..${t.oddsHi} vs ${c.odds_lo}..${c.odds_hi}`);
  });
  assert.equal(M.mcnemarExactP(0, 0), 1);
  assert.equal(M.mcnemarExactP(5, 5), 1);
});

test('runMcnemar: 행 단위 자료에서 만든 표와 검정 표가 기준값과 같다 (값이 1/2 코딩이어도, 값 레이블이 있으면 레이블로)', () => {
  ref.cases.forEach(c => {
    const res = run(c);
    assert.equal(res.title, 'McNemar 검정');
    const x = table(res, '교차표').rows;
    assert.deepEqual([x[0].c0, x[0].c1, x[1].c0, x[1].c1], [c.a, c.b, c.c, c.d], c.name);
    assert.equal(x[2].total, c.n);
    const s = table(res, 'McNemar 검정 통계량').rows[0];
    assert.equal(s.nd, c.nd);
    assert.ok(near(s.exactP, c.exact, 1e-9) && near(s.chi2, c.chi2, 1e-12) && near(s.chiP, c.chi_p, 1e-8), c.name);
    const ch = table(res, '변화 요약').rows;
    assert.ok(near(ch[0].value, c.p_before, 1e-12) && near(ch[1].value, c.p_after, 1e-12) && near(ch[2].value, c.diff, 1e-12) && near(ch[2].lo, c.diff_lo, 1e-8), c.name);
    assert.ok(near(ch[3].value, c.odds, 1e-12) && near(ch[3].lo, c.odds_lo, 1e-7) && near(ch[3].hi, c.odds_hi, 1e-7), c.name + ' 오즈비');
  });
  const lab = run(ref.cases[0], {}, { '0': '미취업', '1': '취업' });
  assert.deepEqual(table(lab, '교차표').columns.map(c => c.label), ['전 \\ 후', '미취업', '취업', '합계']);
  assert.ok(table(lab, '교차표').caption.includes('사전 취업') && table(lab, '교차표').notes[0].includes('미취업 → 후 취업'));
  const r = R.renderResultHtml(run(ref.cases[0]));
  assert.ok(r.includes('McNemar') && r.includes('정확 유의확률'));
  assert.ok(Ex.resultToGrid(run(ref.cases[0])).rows.length > 10);
});

test('runMcnemar: 결측 제외, 경고(불일치 쌍 적음·없음), 입력 검증', () => {
  const rows = [['전', '후'], [0, 1], [1, 0], ['', 1], [0, ''], [1, 1], [0, 0], [0, 0]];
  const ds = Data.buildDataset(rows, []);
  const res = M.runMcnemar(ds, { first: ['전'], second: ['후'], options: {} });
  assert.deepEqual(table(res, '처리 요약').rows.map(r => r.n), [5, 2, 7]);
  assert.ok(res.warnings.some(w => w.includes('2건을 제외')) && res.warnings.some(w => w.includes('2건뿐이라 검정력')));
  const same = Data.buildDataset([['전', '후'], [0, 0], [1, 1], [0, 0], [1, 1]], []);
  const nochange = M.runMcnemar(same, { first: ['전'], second: ['후'], options: {} });
  assert.ok(nochange.warnings.some(w => w.includes('하나도 없어')));
  assert.equal(table(nochange, 'McNemar 검정 통계량').rows[0].exactP, 1);
  const many = Data.buildDataset([['전', '후']].concat(Array.from({ length: 14 }, (_, i) => [i, (i + 1) % 14])), []);
  assert.throws(() => M.runMcnemar(many, { first: ['전'], second: ['후'], options: {} }), /14가지로 너무 많습니다/);
  const one = Data.buildDataset([['전', '후'], [1, 1], [1, 1], [1, 1]], []);
  assert.throws(() => M.runMcnemar(one, { first: ['전'], second: ['후'], options: {} }), /1가지/);
  assert.throws(() => M.runMcnemar(ds, { first: ['전'], second: ['전'], options: {} }), /서로 다른/);
  assert.throws(() => M.runMcnemar(ds, { first: [], second: ['후'], options: {} }), /변수를 선택|하나씩/);
  assert.throws(() => M.runMcnemar(Data.buildDataset([['전', '후'], [0, 1]], []), { first: ['전'], second: ['후'], options: {} }), /2건 이상/);
});

const sm = JSON.parse(fs.readFileSync(path.join(__dirname, 'reference', 'stuartmaxwell.json'), 'utf8'));

test('stuartMaxwellTest: statsmodels(SquareTable) 기준값 — Stuart–Maxwell과 Bowker (연결되지 않은 범주 묶음 포함)', () => {
  assert.equal(sm.cases.length, 7);
  sm.cases.forEach(c => {
    const t = M.stuartMaxwellTest(c.table);
    assert.equal(t.sm.df, c.sm_df, c.name + ' 자유도');
    assert.ok(near(t.sm.chi2, c.sm_chi2, 1e-9) || Math.abs(t.sm.chi2 - c.sm_chi2) < 1e-9, `${c.name} SM ${t.sm.chi2} vs ${c.sm_chi2}`);
    assert.ok(near(t.sm.p, c.sm_p, 1e-7) || Math.abs(t.sm.p - c.sm_p) < 1e-12, c.name + ' SM p');
    assert.equal(t.bowker.df, c.bowker_df, c.name + ' Bowker 자유도');
    assert.ok(near(t.bowker.chi2, c.bowker_chi2, 1e-9) && near(t.bowker.p, c.bowker_p, 1e-7), c.name + ' Bowker');
    assert.equal(t.nd, c.nd);
  });
});

test('runMcnemar: 3범주 이상이면 행 단위 자료에서 Stuart–Maxwell 표를 만들고 기준값과 같다 (값 레이블·1~4 코딩)', () => {
  sm.cases.filter(c => c.table.every((r, i) => r.some(v => v > 0) || c.table.some(rr => rr[i] > 0))).forEach(c => {   // 자료에 나타나지 않는 범주(빈 행·열)는 행 단위 자료로 만들 수 없다
    const res = run(c);
    assert.ok(res.title.startsWith('Stuart–Maxwell 검정') && res.analysis === 'mcnemar', c.name);
    const x = table(res, '교차표').rows;
    for (let i = 0; i < c.k; i++) for (let j = 0; j < c.k; j++) assert.equal(x[i]['c' + j], c.table[i][j], c.name);
    assert.equal(x[c.k].total, c.n);
    const s = table(res, 'Stuart–Maxwell·Bowker').rows;
    assert.ok(Math.abs(s[0].chi2 - c.sm_chi2) < 1e-9 && s[0].df === c.sm_df, c.name);
    assert.ok(near(s[1].chi2, c.bowker_chi2, 1e-9) && s[1].df === c.bowker_df, c.name);
    const m = table(res, '범주별 비율의 변화').rows;
    assert.equal(m.length, c.k);
    assert.ok(Math.abs(m.reduce((a, r) => a + r.diff, 0)) < 1e-9, '변화 합 0');
  });
  const labs = { '0': '미취업', '1': '시간제', '2': '정규직' };
  const lab = run(sm.cases[0], {}, labs);
  assert.deepEqual(table(lab, '교차표').columns.map(c => c.label), ['전 \\ 후', '미취업', '시간제', '정규직', '합계']);
  assert.ok(R.renderResultHtml(lab).includes('Stuart–Maxwell') && Ex.resultToGrid(lab).rows.length > 12);
  const gap = Data.buildDataset([['전', '후'], [0, 1], [1, 2], [2, 0], ['', 1], [1, '']], []);
  const gres = M.runMcnemar(gap, { first: ['전'], second: ['후'], options: {} });
  assert.equal(gres.warnings.filter(w => w.includes('목록별 결측 제거')).length, 1, '결측 제외 경고는 한 번만');
  const disc = run(sm.cases[5]);
  assert.ok(disc.warnings.some(w => w.includes('자유도가 1로 줄었습니다')));
  const nochange = M.runMcnemar(Data.buildDataset([['전', '후'], [0, 0], [1, 1], [2, 2], [0, 0], [1, 1]], []), { first: ['전'], second: ['후'], options: {} });
  assert.ok(nochange.warnings.some(w => w.includes('하나도 없어')));
  assert.equal(table(nochange, 'Stuart–Maxwell·Bowker').rows[0].chi2, null);
});

test('mcnemarTest: 두 방향의 수가 같으면 연속성 수정을 하지 않아 카이제곱 0, 유의확률 1 (2.2.3, R mcnemar.test 와 같은 규칙)', () => {
  const t = M.mcnemarTest(10, 4, 4, 10, 95);
  assert.deepEqual([t.chi2, t.chiP, t.exactP], [0, 1, 1]);
  assert.equal(M.mcnemarTest(10, 5, 4, 10, 95).chi2, 0);
  assert.ok(near(M.mcnemarTest(10, 9, 4, 10, 95).chi2, 16 / 13, 1e-14));
  assert.deepEqual([M.mcnemarTest(3, 0, 0, 3, 95).chi2, M.mcnemarTest(3, 0, 0, 3, 95).chiP], [null, null]);
});
