const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Data = require('../src/Data.js');
const C = require('../src/Stats_Compare.js');
const A = require('../src/Stats_Anova.js');
const Reg = require('../src/Stats_Regression.js');
const Rel = require('../src/Stats_Relation.js');
const Rlb = require('../src/Stats_Reliability.js');
const Desc = require('../src/Stats_Descriptive.js');
const Dist = require('../src/Stats_Distance.js');
const R = require('../src/Render.js');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

/** client.html 의 "AI 도우미" 구간(순수 함수)만 꺼내 실행한다 */
function loadAi() {
  const html = read('src/client.html');
  const a = html.indexOf('/* ---------- AI 도우미');
  const b = html.indexOf('/* ---------- /AI 도우미 ---------- */');
  assert.ok(a >= 0 && b > a, 'AI 도우미 구간을 찾지 못함');
  const ctx = vm.createContext({});
  vm.runInContext(html.slice(a, b) + `
    this.out = { aiFormatAnswer, aiExplainCell, aiVariableTerm, aiParseNumber, aiFindTerm, aiExplainTerm, aiIsCaseLevel, aiTableVerdict, aiListTables, aiMakeMasker,
      buildAiInput_, buildAiTermInput_, AI_MAX_CHARS, AI_MAX_ROWS, AI_MAX_CATEGORIES, AI_GLOSSARY, AI_STYLES, AI_TONES, AI_ANALYSIS_HINT };`, ctx);
  return ctx.out;
}
const AI = loadAi();

const ds = (values, defs) => Data.buildDataset(values, defs || []);
const def = (name, scale, valueLabels) => ({ name, label: '', scale: scale || 'scale', valueLabels: valueLabels || {}, missing: [] });

/** 결정적인 난수 (재현 가능) */
function lcg(seed) { let s = seed; return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296; }

/** 원자료로 "5000.123 + …"처럼 눈에 띄는 값을 쓴 자료: 결과표에 이 값(평균·최솟값·최댓값 제외)이 나오면 안 된다 */
function sentinelData() {
  const rnd = lcg(7);
  const rows = [['성별', '점수', '시간', '연령']];
  const raw = [];
  for (let i = 0; i < 40; i++) {
    const score = Math.round((5000 + i * 7.77 + rnd() * 3) * 1000) / 1000;      // 5000.xxx ~ 5300.xxx, 모두 서로 다른 값
    raw.push(score);
    rows.push([i % 2, score, Math.round((20 + rnd() * 50) * 100) / 100, 20 + (i % 30)]);
  }
  const d = ds(rows, [def('성별', 'nominal', { 0: '여', 1: '남' }), def('점수'), def('시간'), def('연령')]);
  return { d, raw };
}

const plainOf = res => R.plainResult_(res);
const js = x => JSON.parse(JSON.stringify(x));   // vm 안에서 만든 배열·객체는 prototype 이 달라서 deepEqual 전에 바꾼다

/* ---------- 숫자 읽기와 용어 사전 ---------- */

test('aiParseNumber: 숫자, "<.001", 유니코드 마이너스, 쉼표를 읽고 숫자가 아니면 null', () => {
  assert.deepEqual(js(AI.aiParseNumber('.032')), { value: 0.032, less: false });
  assert.deepEqual(js(AI.aiParseNumber('<.001')), { value: 0.001, less: true });
  assert.deepEqual(js(AI.aiParseNumber('−1.250')), { value: -1.25, less: false });
  assert.deepEqual(js(AI.aiParseNumber('1,234.5')), { value: 1234.5, less: false });
  ['', '.', 'abc', '1.2.3', '여', null, undefined].forEach(x => assert.equal(AI.aiParseNumber(x), null, String(x)));
});

test('용어 사전: 결과표에 실제로 나오는 열 머리글과 행 이름을 알맞은 항목에 연결한다', () => {
  const cases = [
    ['유의확률', '', 'p'], ['유의확률(양측)', '', 'p'], ['점근 유의확률', '', 'p'], ['정확 유의확률(양측)', '', 'p'], ['보정 유의확률', '', 'p-adj'],
    ['자유도', '', 'df'], ['자유도1', '', 'df'], ['F', '', 'f'], ['F 변화량', '', 'f-change'], ['t', '', 't'], ['Z', '', 'z'],
    ['카이제곱', '', 'chisq'], ['Wald', '', 'chisq'], ['Levene 통계량', '', 'levene'], ['평균차이(I−J)', '', 'mean-diff'],
    ['표준오차', '', 'se'], ['평균의 표준오차', '', 'se'], ['표준편차', '', 'sd'], ['평균', '', 'mean'], ['중앙값', '', 'median'],
    ['최솟값', '', 'minmax'], ['N', '', 'n'], ['R 제곱', '', 'r2'], ['수정된 R 제곱', '', 'r2-adj'], ['R', '', 'rmult'],
    ['B', '', 'b'], ['베타', '', 'beta-std'], ['Exp(B)', '', 'expb'], ['VIF', '', 'vif'], ['공차', '', 'vif'],
    ['부분 η²', '', 'effect-eta'], ['효과크기 r', '', 'effect-r'], ['효과크기 d_z', '', 'effect-d'], ['값', "Cohen's d", 'effect-d'], ['효과 크기 (Cohen의 관행)', '', 'effect'],
    ['하한', '', 'ci'], ['상한', '', 'ci'], ['상관계수', '', 'corr'], ['피어슨 상관', '', 'corr'], ['값', '크론바흐 α', 'alpha'],
    ['kappa', '', 'kappa'], ['제곱합', '', 'ss'], ['평균제곱', '', 'ms'], ['평균 순위', '', 'rank'], ['%', '', 'pct'], ['빈도', '', 'freq']
  ];
  cases.forEach(([col, row, id]) => {
    const g = AI.aiFindTerm(col, row);
    assert.ok(g, `${col}/${row} 항목이 없음`);
    assert.equal(g.id, id, `${col}/${row}`);
  });
  assert.equal(AI.aiFindTerm('변수', '만족도').id, 'tbl-var');          // 열 머리글 "변수"도 설명한다 (1.3.2)
  assert.equal(AI.aiFindTerm('', ''), null);
  assert.equal(AI.aiFindTerm('', '', '0.117'), null);                // 숫자 칸은 칸의 글자 규칙에 걸리지 않는다
  AI.AI_GLOSSARY.forEach(g => assert.ok(g.title && g.text && (g.col || g.row || g.val), g.id));
  const ids = AI.AI_GLOSSARY.map(g => g.id);
  assert.equal(new Set(ids).size, ids.length, '항목 id 가 겹침');
});

test('용어 사전 1.3.1: 새로 넣은 열 머리글(사후검정, 로지스틱, 군집, 생존, IPA, 매개·조절 등)이 알맞은 항목에 연결되고 기존 항목과 겹치지 않는다', () => {
  const BS = String.fromCharCode(92);
  const cases = [
    ['Tukey HSD', '', 'posthoc'], ['Games-Howell', '', 'posthoc'], ['Dunnett (통제집단 대비)', '', 'posthoc'], ['LSD (최소유의차)', '', 'posthoc'], ['Šidák', '', 'posthoc'], ['Scheffé', '', 'posthoc'],
    ['ω² (오메가제곱)', '', 'effect-omega'], ['표준화 기준값', '', 'std-base'], ['W 통계량', '', 'normality'], ['D 통계량', '', 'normality'],['JB 통계량', '', 'normality'], ['판정', '', 'verdict'], ['매칭 후 판정', '', null],
    ['−2 로그가능도 (모형)', '', 'loglik'], ['−2 로그 가능도', '', 'loglik'], ['Nagelkerke R 제곱', '', 'pseudo-r2'], ['McFadden', '', 'pseudo-r2'], ['Cox와 Snell R 제곱', '', 'pseudo-r2'],
    ['AUC', '', 'auc'], ['정확도(%)', '', 'accuracy'], ['정분류 %', '', 'accuracy'], ['관측 (사건)', '', 'hl-table'], ['기대 (비사건)', '', 'hl-table'],
    ['Wilson 하한', '', 'binom-ci'], ['정확(Clopper–Pearson) 상한', '', 'binom-ci'], ['관측 비율', '', 'prop'], ['성공 수', '', 'prop'], ['Cochran Q', '', 'cochran-q'],
    ['전 ' + BS + ' 후', '', 'mcnemar-table'], ['값이 바뀐 쌍', '', 'mcnemar-table'], ['Stuart–Maxwell (전·후 분포가 같은가: 주변동질성)', '', 'stuart-maxwell'], ['Bowker (i→j 변화와 j→i 변화가 같은가: 대칭성)', '', 'stuart-maxwell'],['평균 실루엣', '', 'silhouette'], ['군집 내 제곱합', '', 'wcss'], ['설명 비율', '', 'wcss'],
    ['D²', '', 'mahal'], ['초기', '', 'communality'], ['추출', '', 'communality'], ['조건지수', '', 'cond-index'], ['ICC(2,1)', '', 'icc'], ['ICC', '', 'icc'],
    ['kappa 최대값', '', 'kappa-max'], ['z (kappa = 0 검정)', '', 'kappa-z'], ['ε Greenhouse–Geisser', '', 'epsilon'], ['ε 하한', '', 'epsilon'], ['교정', '', 'epsilon'],
    ['위험집단 수', '', 'surv-counts'], ['중도절단 %', '', 'surv-counts'], ['Log-rank (Mantel–Cox)', '', 'logrank'], ['Tarone–Ware', '', 'logrank'], ['평균 생존시간 (제한)', '', 'rmst'],
    ['사분면', '', 'ipa-quad'], ['격차(수행도−중요도)', '', 'ipa-gap'], ['최종 기준선', '', 'ipa-line'], ['간접효과 (a·b)', '', 'mediation'], ['총효과 대비 비율', '', 'mediation'],
    ['R² 변화량(ΔR²)', '', 'r2-change'], ['R 제곱 변화량', '', 'r2-change'], ['조절변수 수준', '', 'simple-slope'], ['독립변수의 효과(B)', '', 'simple-slope'],
    ['Mann-Whitney U', '', 'rank-stat'], ['Wilcoxon W', '', 'rank-stat'], ['Kruskal-Wallis H', '', 'rank-stat'], ['SMD (후)', '', 'smd'],
    ['기대빈도', '', 'expected'], ['조정된 표준화 잔차', '', 'expected'], ['수정된 문항-전체 상관', '', 'item-total'], ['문항 제외 시 척도 평균', '', 'item-total'],
    ['노드', '', 'tree'], ['불순도 감소 합', '', 'tree'], ['크기(참고)', '', 'effect'],
    // 기존 항목이 바뀌지 않았는지 대표 몇 개
    ['유의확률', '', 'p'], ['보정 유의확률', '', 'p-adj'], ['수정된 R 제곱', '', 'r2-adj'], ['R 제곱', '', 'r2'], ['효과크기 d_z', '', 'effect-d'], ['부분 η²', '', 'effect-eta'], ['평균 순위', '', 'rank']
  ];
  cases.forEach(([col, row, id]) => {
    const g = AI.aiFindTerm(col, row);
    if (id === null) assert.equal(g, null, col);
    else { assert.ok(g, col + ' 항목이 없음'); assert.equal(g.id, id, col); }
  });
});

test('용어 사전 1.3.1: 값을 읽는 법(AUC, ICC, 실루엣, ω², SMD, 조건지수, 판정, 잔차, 문항-전체 상관)', () => {
  const rd = (col, v, row) => AI.aiExplainTerm(col, row || '', v).read;
  assert.match(rd('AUC', '0.85'), /좋습니다/);
  assert.match(rd('AUC', '0.45'), /동전 던지기보다 못합니다/);
  assert.match(rd('AUC', '0.95'), /매우 좋습니다/);
  assert.match(rd('ICC(2,1)', '0.80'), /좋은 일관성/);
  assert.match(rd('ICC(2,1)', '0.40'), /낮은 일관성/);
  // Kaufman & Rousseeuw(1990): .71 이상 강함, .51~.70 합리적, .26~.50 약함, .25 이하 뚜렷한 구조 없음
  assert.match(rd('평균 실루엣', '0.710'), /강한 군집 구조/);
  assert.match(rd('평균 실루엣', '0.700'), /합리적인 군집 구조/);
  assert.match(rd('평균 실루엣', '0.62'), /합리적인 군집 구조/);
  assert.match(rd('평균 실루엣', '0.500'), /약한 구조/);
  assert.match(rd('평균 실루엣', '0.30'), /약한 구조/);
  assert.match(rd('평균 실루엣', '0.250'), /뚜렷한 군집 구조가 없습니다/);
  assert.match(rd('평균 실루엣', '0.10'), /뚜렷한 군집 구조가 없습니다/);
  assert.match(rd('ω² (오메가제곱)', '0.08'), /8%.*중간/);
  assert.match(rd('SMD (후)', '-0.05'), /0\.1 미만/);
  assert.match(rd('SMD (후)', '0.25'), /0\.1 이상/);
  assert.match(rd('조건지수', '35'), /심한 공선성/);
  assert.match(rd('조건지수', '20'), /살펴볼 필요/);
  assert.match(rd('조건지수', '4'), /문제가 될 정도는 아닙니다/);
  assert.match(rd('판정', '기각하지 못함'), /근거가 부족/);
  assert.match(rd('판정', '기각'), /벗어났다는 증거/);
  assert.match(rd('판정', '균형'), /충분히 비슷/);
  assert.match(rd('판정', '불균형'), /꽤 다릅니다/);
  assert.equal(rd('판정', ''), '');
  assert.match(rd('조정된 표준화 잔차', '2.7'), /뚜렷하게 많은/);
  assert.match(rd('조정된 표준화 잔차', '-2.2'), /뚜렷하게 적은/);
  assert.match(rd('조정된 표준화 잔차', '0.4'), /크게 다르지 않은/);
  assert.equal(rd('기대빈도', '12.3'), '');                       // 잔차 열이 아니면 읽는 법 없음
  assert.match(rd('수정된 문항-전체 상관', '0.45'), /잘 맞는 문항/);
  assert.match(rd('수정된 문항-전체 상관', '0.12'), /잘 맞지 않을 수/);
  assert.equal(rd('문항 제외 시 척도 평균', '3.2'), '');
});

test('용어 사전 1.3.2: 방법 이름(Pearson, Shapiro-Wilk 등)과 표의 구조 용어(변수, 종속변수, 집단, 합계 등)를 칸의 글자나 머리글로 찾는다', () => {
  const val = [
    ['Shapiro-Wilk', 'shapiro'], ['Jarque-Bera', 'jarque'], ['Levene', 'levene-name'], ['Pearson 상관계수', 'pearson'], ['피어슨 상관', 'pearson'], ['Spearman 상관계수', 'spearman'],
    ['켄달 타우-b 상관', 'kendall'], ["Cohen's d", 'effect-d'], ["Hedges' g", 'hedges'], ['등분산을 가정함', 'equal-var'], ['등분산을 가정하지 않음', 'welch'],
    ['집단-간', 'row-between'], ['집단-내', 'row-within'], ['회귀', 'row-regression'], ['잔차', 'row-resid'], ['(상수)', 'row-const'], ['합계', 'row-total'],
    ['유효', 'valid-missing'], ['결측', 'valid-missing'], ['유효 N(목록별)', 'valid-missing'], ['전체', 'row-overall']
  ];
  val.forEach(([v, id]) => { const g = AI.aiFindTerm('', '', v); assert.ok(g, v + ' 항목이 없음'); assert.equal(g.id, id, v); });
  const col = [
    ['변수', 'tbl-var'], ['변수1', 'tbl-var'], ['종속변수', 'tbl-dep'], ['집단', 'tbl-group'], ['(I) 집단', 'tbl-group'], ['(J) 집단', 'tbl-group'], ['측정(변수)', 'tbl-measure'], ['(I) 측정', 'tbl-measure'],
    ['값', 'tbl-value'], ['문항', 'tbl-item'], ['문항 수', 'tbl-item'], ['쌍', 'tbl-pair'], ['검정', 'tbl-test'], ['대상', 'tbl-target'], ['지표', 'tbl-index'],
    ['유효', 'valid-missing'], ['결측', 'valid-missing'], ['유효 퍼센트', 'pct-valid'], ['누적 퍼센트', 'pct-cum'], ['범위', 'range'], ['합계', 'row-total']
  ];
  col.forEach(([c, id]) => { const g = AI.aiFindTerm(c, ''); assert.ok(g, c + ' 항목이 없음'); assert.equal(g.id, id, c); });
  // 행 이름으로 통계 종류를 알 수 있는 칸
  assert.equal(AI.aiFindTerm('연령(세)', 'Pearson 상관계수').id, 'pearson');
  assert.equal(AI.aiFindTerm('연령(세)', '유의확률(양측)').id, 'p');
  assert.equal(AI.aiFindTerm('시험 점수', 'N').id, 'n');
  assert.equal(AI.aiFindTerm('추정값', "Cohen's d").id, 'effect-d');
  assert.equal(AI.aiFindTerm('추정값', "Hedges' g").id, 'hedges');                 // Hedges g 가 Cohen d 항목으로 가지 않는다
  AI.AI_GLOSSARY.filter(g => g.val).forEach(g => assert.equal(typeof g.val.test, 'function', g.id));
});

test('용어 사전 1.3.2: 눌린 칸 풀이(aiExplainCell) — 상관 행렬의 숫자·이름 칸, 변수 이름 칸(척도 설명), 머리글, 회귀·분산분석 표', () => {
  const vars = [{ name: '점수', label: '시험 점수', scale: 'scale' }, { name: '성별', label: '', scale: 'nominal' }, { name: '만족도', label: '만족도(5점)', scale: 'ordinal' }];
  const ex = ctx => AI.aiExplainCell(Object.assign({ column: '', rowParts: [], value: '', isHeader: false, isLabelCell: false }, ctx), vars);
  // 상관 행렬: 같은 줄의 "Pearson 상관계수" 이름 칸과 숫자 칸
  let r = ex({ column: '연령(세)', rowParts: ['시험 점수', 'Pearson 상관계수'], value: '0.117' });
  assert.equal(r.id, 'pearson');
  assert.match(r.read, /양의 약한 상관/);
  r = ex({ column: '', rowParts: ['시험 점수'], value: 'Pearson 상관계수' });
  assert.equal(r.id, 'pearson');
  assert.equal(r.read, '');
  r = ex({ column: '연령(세)', rowParts: ['유의확률(양측)'], value: '.373' });
  assert.equal(r.id, 'p');
  assert.match(r.read, /0\.05 이상/);
  r = ex({ column: '시험 점수', rowParts: ['N'], value: '60' });
  assert.equal(r.id, 'n');
  // 변수 이름 칸: 라벨이든 이름이든, 척도 설명 포함 (열 머리글이 "변수"여도 변수 설명이 먼저)
  r = ex({ column: '변수', rowParts: [], value: '시험 점수', isLabelCell: true });
  assert.equal(r.id, 'variable');
  assert.equal(r.title, '변수: 시험 점수');
  assert.ok(r.text.includes('이름은 "점수"') && r.text.includes('라벨은 "시험 점수"') && r.text.includes('연속 변수'));
  assert.ok(ex({ column: '', value: '성별', isLabelCell: true }).text.includes('명목 변수') && !ex({ column: '', value: '성별', isLabelCell: true }).text.includes('이름은'));
  assert.ok(ex({ value: '만족도(5점)' }).text.includes('서열 변수'));
  // 머리글 칸
  assert.equal(ex({ isHeader: true, value: '변수' }).id, 'tbl-var');
  assert.equal(ex({ isHeader: true, value: '종속변수' }).id, 'tbl-dep');
  assert.equal(ex({ isHeader: true, value: '만족도(5점)' }).id, 'variable');      // 상관 행렬의 열 머리글은 변수 이름
  assert.equal(ex({ isHeader: true, value: 'Pearson 상관계수' }).id, 'pearson');
  // 효과크기 표: 지표 이름 칸과 추정값 칸
  assert.equal(ex({ column: '지표', rowParts: [], value: "Cohen's d_z" }).id, 'effect-d');
  r = ex({ column: '추정값', rowParts: ["Cohen's d_z"], value: '-0.721' });
  assert.equal(r.id, 'effect-d');
  assert.match(r.read, /절댓값 0\.72.*중간/);
  assert.equal(ex({ column: '추정값', rowParts: ["Hedges' g_z"], value: '-0.712' }).id, 'hedges');
  // 회귀·분산분석: 열 머리글이 풀이를 정한다 (행 이름이 구조 용어여도 숫자 칸은 열 머리글로)
  assert.equal(ex({ column: 'B', rowParts: ['연령(세)'], value: '2.618' }).id, 'b');
  assert.equal(ex({ column: '제곱합', rowParts: ['시험 점수', '합계'], value: '2393398.983' }).id, 'ss');
  assert.equal(ex({ column: '', rowParts: ['시험 점수'], value: '집단-간' }).id, 'row-between');
  assert.equal(ex({ column: '', rowParts: [], value: '(상수)', isLabelCell: true }).id, 'row-const');
  assert.equal(ex({ column: '', rowParts: [], value: '합계', isLabelCell: true }).id, 'row-total');
  assert.equal(ex({ column: '검정', rowParts: ['시험 점수 — 남', '56'], value: 'Shapiro-Wilk' }).id, 'shapiro');
  // 첫 칸의 통계 이름 (행 이름 규칙)
  assert.equal(ex({ column: '', rowParts: [], value: '크론바흐 α', isLabelCell: true }).id, 'alpha');
  // 모르는 칸은 null
  assert.equal(ex({ column: '몰라', rowParts: ['아무'], value: '뭔가' }), null);
  assert.equal(AI.aiVariableTerm('없는 변수', vars), null);
  assert.equal(AI.aiVariableTerm('', vars), null);
});

test('용어 사전: 값을 읽는 법(p값, 효과크기, R 제곱, 오즈비, 크론바흐 α, 상관, VIF, 공차, Z, t)', () => {
  const rd = (col, v, row) => AI.aiExplainTerm(col, row || '', v).read;
  assert.match(rd('유의확률', '.032'), /0\.05보다 작습니다/);
  assert.match(rd('유의확률', '<.001'), /0\.001보다 작습니다/);
  assert.match(rd('유의확률', '.210'), /0\.05 이상.*유의하지 않다/);
  assert.match(rd('보정 유의확률', '.200'), /말하기 어렵/);
  assert.match(rd('효과크기 d', '0.45'), /작은 효과/);
  assert.match(rd('효과크기 d', '−0.85'), /절댓값 0\.85.*큰 효과/);
  assert.match(rd('부분 η²', '.070'), /7%.*중간/);
  assert.match(rd('효과크기 r', '0.31'), /중간/);
  assert.match(rd('R 제곱', '.365'), /약 36\.5%/);
  assert.match(rd('Exp(B)', '2.50'), /2\.5배.*150% 증가/);
  assert.match(rd('Exp(B)', '0.40'), /0\.4배.*60% 감소/);
  assert.match(rd('값', '0.85', '크론바흐 α'), /0\.8 이상.*좋은 편/);
  assert.match(rd('값', '0.55', '크론바흐 α'), /0\.6보다 낮아/);
  assert.match(rd('상관계수', '−0.42'), /음의 중간 정도의 상관/);
  assert.match(rd('VIF', '12.3'), /10 이상/);
  assert.match(rd('공차', '0.15'), /0\.2보다 작아/);
  assert.match(rd('Z', '−2.30'), /1\.96 이상/);
  assert.match(rd('t', '−1.20'), /2보다 작아/);
  assert.equal(rd('평균', '3.5'), '');                   // 읽는 법이 없는 항목
  assert.equal(rd('유의확률', '여'), '');                  // 숫자가 아니면 읽는 법을 만들지 않는다
});

test('용어 사전: 실제 분석 결과표의 주요 열이 모두 사전에 있다', () => {
  const rnd = lcg(3);
  const rows = [['g', 'x1', 'x2', 'y', 'i1', 'i2', 'i3']];
  for (let i = 0; i < 60; i++) {
    const x1 = rnd() * 10, x2 = rnd() * 5, g = i % 3;
    rows.push([g, x1, x2, 2 + 0.5 * x1 + x2 * 0.3 + g + rnd() * 2, Math.ceil(rnd() * 5), Math.ceil(rnd() * 5), Math.ceil(rnd() * 5)]);
  }
  const d = ds(rows, [def('g', 'nominal'), def('x1'), def('x2'), def('y'), def('i1', 'ordinal'), def('i2', 'ordinal'), def('i3', 'ordinal')]);
  const results = [
    A.runOneWayAnova(d, { dependent: ['y'], factor: ['g'], options: {} }),
    Reg.runRegression(d, { dependent: ['y'], covariates: ['x1', 'x2'], options: {} }),
    Rel.runCorrelation(d, { vars: ['x1', 'x2', 'y'], options: { pearson: true } }),
    Rlb.runReliability(d, { vars: ['i1', 'i2', 'i3'], options: {} }),
    Desc.runDescriptives(d, { vars: ['x1', 'y'], options: {} })
  ];
  const must = ['유의확률', '자유도', 'F', 't', '평균', '표준편차', '표준오차', 'N', 'R 제곱', 'B', '베타', 'VIF'];
  const seen = new Set();
  results.forEach(res => plainOf(res).blocks.forEach(b => { if (b.type === 'table') b.columns.forEach(c => seen.add(c)); }));
  must.forEach(c => { if (seen.has(c)) assert.ok(AI.aiFindTerm(c, ''), `${c} 열이 사전에 없음`); });
  assert.ok(must.filter(c => seen.has(c)).length >= 8, '시험 결과에 주요 열이 충분히 나오지 않음');
});

/* ---------- 평문 결과와 AI 입력 (원자료가 나가지 않는다) ---------- */

test('plainResult_: 서식 문자열만 담고 차트와 데이터 저장 안내는 담지 않으며 계산 불가 값은 "."', () => {
  const res = { analysis: 'x', title: '시험', blocks: [
    { type: 'table', caption: '표1', columns: [{ key: 'a', label: '이름' }, { key: 'p', label: '유의확률', format: { type: 'pvalue' } }, { key: 'v', label: '값', format: { type: 'fixed', digits: 2 } }],
      rows: [{ a: '가', p: 0.0004, v: 1.234 }, { a: '나', p: 0.5, v: NaN }, { a: '다', p: 1, v: -0.001 }], notes: ['각주'] },
    { type: 'chart', kind: 'bar', title: '그림', series: [] },
    { type: 'text', text: '▶ 데이터 탭 5열에 예측값을 저장했습니다.' },
    { type: 'text', text: '해석 글' }
  ], warnings: ['경고1'] };
  const p = R.plainResult_(res);
  assert.deepEqual(p.blocks.map(b => b.type), ['table', 'text']);
  assert.deepEqual(p.blocks[0].columns, ['이름', '유의확률', '값']);
  assert.deepEqual(p.blocks[0].rows, [['가', '<.001', '1.23'], ['나', '.500', '.'], ['다', '1.000', '0.00']]);
  assert.deepEqual(p.blocks[0].notes, ['각주']);
  assert.equal(p.blocks[1].text, '해석 글');
  assert.deepEqual(p.warnings, ['경고1']);
  assert.equal(JSON.stringify(p).includes('NaN'), false);
});

test('buildAiInput_: 실제 t검정 결과로 만든 문장에 지시와 결과표가 있고 원자료 값은 없다', () => {
  const { d, raw } = sentinelData();
  const res = C.runTTestIndependent(d, { dependent: ['점수'], factor: ['성별'], options: {} });
  const plain = plainOf(res);
  const out = AI.buildAiInput_(plain, {});
  assert.ok(out.text.startsWith('당신은 사회복지·사회과학 연구 보고서를 돕는 통계 해설자입니다.'));
  assert.match(out.text, /새로 계산하거나 숫자를 바꾸지 마세요/);
  assert.match(out.text, /인과관계를 단정하지 말고/);
  assert.match(out.text, /\[분석\] .*t검정/);
  assert.ok(out.included.length >= 2, '표가 포함되지 않음');
  assert.ok(out.text.includes('집단통계량'));
  assert.ok(out.text.length <= AI.AI_MAX_CHARS);
  // 평균·최솟값·최댓값이 아닌 원자료 값(5000.xxx)은 어떤 표에도 나오지 않는다
  const sorted = raw.slice().sort((a, b) => a - b);
  sorted.slice(1, -1).forEach(v => assert.ok(!out.text.includes(String(v)), '원자료 값이 문장에 있음: ' + v));
  assert.ok(!/행\s*\d+/.test(out.text));
});

test('buildAiInput_: 기술통계(히스토그램 포함)·회귀·상관의 문장에도 원자료와 차트가 없다', () => {
  const { d, raw } = sentinelData();
  const results = [
    Desc.runDescriptives(d, { vars: ['점수', '시간'], options: { histogram: true } }),
    Reg.runRegression(d, { dependent: ['점수'], covariates: ['시간', '연령'], options: {} }),
    Rel.runCorrelation(d, { vars: ['점수', '시간', '연령'], options: { pearson: true } })
  ];
  assert.ok(results[0].blocks.some(b => b.type === 'chart'), '시험 전제: 히스토그램 차트가 있어야 함');
  const sorted = raw.slice().sort((a, b) => a - b);
  results.forEach(res => {
    const plain = plainOf(res);
    assert.ok(plain.blocks.every(b => b.type !== 'chart'));
    const out = AI.buildAiInput_(plain, {});
    sorted.slice(1, -1).forEach(v => assert.ok(!out.text.includes(String(v)), res.title + ': 원자료 값 ' + v));
    assert.ok(out.text.length <= AI.AI_MAX_CHARS);
  });
});

test('buildAiInput_: 사례 단위 표(행 번호가 이름인 표, 첫 열이 "사례")는 보내지 않고 이유를 알려 준다', () => {
  const rnd = lcg(11);
  const X = Array.from({ length: 12 }, () => [rnd() * 9, rnd() * 9, rnd() * 9]);
  const names = ['a', 'b', 'c'];
  const d = ds([names].concat(X), names.map(n => def(n)));
  const res = Dist.runDistance(d, { vars: names, options: { measure: 'euclid' } });
  const plain = plainOf(res);
  const tables = AI.aiListTables(plain);
  const matrix = tables.find(t => /거리 행렬/.test(t.caption));
  assert.ok(matrix && !matrix.ok && /사례 단위/.test(matrix.reason));
  const out = AI.buildAiInput_(plain, {});
  assert.ok(out.excluded.some(e => /거리 행렬/.test(e.caption) && /사례 단위/.test(e.reason)));
  assert.ok(!/행\s*\d+/.test(out.text));
  assert.match(out.text, /가장 가까운 쌍 \| [\d.]+ \| \(사례\) — \(사례\)/);   // 요약표의 사례 번호는 지워서 보낸다
  // 직접 만든 사례 표
  const synth = { analysis: 'x', title: 't', blocks: [{ type: 'table', caption: '이상치', columns: ['사례', 'D²', '유의확률'], rows: [['행 5', '30.2', '<.001']], notes: [] }], warnings: [] };
  const o2 = AI.buildAiInput_(synth, {});
  assert.equal(o2.included.length, 0);
  assert.ok(!o2.text.includes('행 5'));
  assert.equal(AI.aiIsCaseLevel({ columns: ['변수', '값'], rows: [['행복', '3']] }), false);   // "행복"은 사례 번호가 아니다
});

test('buildAiInput_: 범주가 20개를 넘는 빈도표는 제외, 20개 이하는 포함', () => {
  const mk = n => ({ type: 'table', caption: '빈도표', columns: ['값', '빈도', '퍼센트'], rows: Array.from({ length: n }, (_, i) => ['v' + i, '1', '5.0']), notes: [] });
  const many = AI.buildAiInput_({ analysis: 'frequencies', title: 'f', blocks: [mk(21)], warnings: [] }, {});
  assert.equal(many.included.length, 0);
  assert.match(many.excluded[0].reason, /20개를 넘는 빈도표/);
  const few = AI.buildAiInput_({ analysis: 'frequencies', title: 'f', blocks: [mk(20)], warnings: [] }, {});
  assert.equal(few.included.length, 1);
});

test('buildAiInput_: 표당 30행, 전체 6000자 한도, 넘으면 알리고 한도를 지킨다', () => {
  const big = n => ({ type: 'table', caption: '큰 표', columns: ['항목', '값'], rows: Array.from({ length: n }, (_, i) => ['항목' + i, String(i)]), notes: [] });
  const o = AI.buildAiInput_({ analysis: 'x', title: 't', blocks: [big(100)], warnings: [] }, {});
  assert.match(o.text, /100행 중 앞의 30행만 보냅니다/);
  assert.ok(!o.text.includes('항목30 |') && o.text.includes('항목29 |'));
  assert.equal(o.truncated, true);
  const wide = { type: 'table', caption: '넓은 표', columns: ['a'], rows: Array.from({ length: 30 }, () => ['가'.repeat(60)]), notes: [] };
  const blocks = [wide, wide, wide, wide];
  const o2 = AI.buildAiInput_({ analysis: 'x', title: 't', blocks, warnings: ['경고'.repeat(50)] }, {});
  assert.ok(o2.text.length <= AI.AI_MAX_CHARS, '길이 ' + o2.text.length);
  assert.equal(o2.truncated, true);
  assert.ok(o2.excluded.some(e => /글자 수 한도/.test(e.reason)));
});

test('buildAiInput_: 표 선택, 정리 방식, 말투, 분석별 보조 문구, 경고와 설명 글', () => {
  const plain = { analysis: 'ttestInd', title: '독립표본 t검정', blocks: [
    { type: 'table', caption: '표A', columns: ['x'], rows: [['1']], notes: ['각주A'] },
    { type: 'table', caption: '표B', columns: ['y'], rows: [['2']], notes: [] },
    { type: 'text', text: '설명 글' }
  ], warnings: ['가정 경고'] };
  const onlyB = AI.buildAiInput_(plain, { tables: [1], style: 'report', tone: 'paper' });
  assert.deepEqual(js(onlyB.included), ['표B']);
  assert.ok(!onlyB.text.includes('표A') && onlyB.text.includes('표B'));
  assert.match(onlyB.text, /연구 보고서의 결과 서술/);
  assert.match(onlyB.text, /논문체/);
  assert.match(onlyB.text, /평균 차이, 유의확률, 효과크기를 중심으로/);
  assert.match(onlyB.text, /설명: 설명 글/);
  assert.match(onlyB.text, /경고: 가정 경고/);
  const all = AI.buildAiInput_(plain, { style: 'caution' });
  assert.deepEqual(js(all.included), ['표A', '표B']);
  assert.match(all.text, /각주: 각주A/);
  assert.match(all.text, /가정, 한계/);
  assert.match(AI.buildAiInput_(plain, {}).text, /쉬운 말\(존댓말\)/);          // 기본값
  assert.deepEqual(js(AI.buildAiInput_(plain, { tables: [] }).included), []);       // 표를 모두 해제하면 표 없이
  Object.keys(AI.AI_ANALYSIS_HINT).forEach(k => assert.ok(AI.AI_ANALYSIS_HINT[k].length > 10, k));
});

test('변수 이름 가리기: 이름과 라벨을 변수A, 변수B 로 바꾸고, 쓰인 것만 대응표에 넣으며 한 글자 이름은 칸 전체가 같을 때만 바꾼다', () => {
  const vars = [{ name: '만족도', label: '서비스 만족도(5점)' }, { name: '연령', label: '' }, { name: 'A', label: '' }, { name: '미사용', label: '' }];
  const plain = { analysis: 'x', title: '만족도 의 상관', blocks: [
    { type: 'table', caption: '서비스 만족도(5점)와 연령', columns: ['변수', '값'], rows: [['만족도', '3.2'], ['연령', '41'], ['A', '1'], ['Apple', '2']], notes: [] }
  ], warnings: [] };
  const out = AI.buildAiInput_(plain, { mask: true, vars });
  assert.ok(!out.text.includes('만족도') && !out.text.includes('연령'), out.text);
  assert.match(out.text, /\[분석\] 변수A 의 상관/);
  assert.match(out.text, /표: 변수A와 변수B/);               // 긴 라벨이 이름보다 먼저 바뀐다
  assert.match(out.text, /Apple \| 2/);                      // 한 글자 이름 "A"는 단어 속에서는 바꾸지 않는다
  assert.match(out.text, /변수C \| 1/);                      // 칸 전체가 같으면 바꾼다
  assert.deepEqual(js(out.legend.map(l => l.name)), ['만족도', '연령', 'A']);
  assert.equal(out.legend.length, 3);                        // 쓰이지 않은 "미사용"은 없음
  const off = AI.buildAiInput_(plain, { mask: false, vars });
  assert.ok(off.text.includes('만족도') && off.legend.length === 0);
});

test('변수 이름 가리기: 다른 낱말의 일부로 붙은 이름은 바꾸지 않고, 조사가 붙은 이름과 괄호·기호 옆의 이름은 바꾼다', () => {
  const vars = [{ name: '집단', label: '' }, { name: '점수', label: '' }, { name: 'x1', label: '' }];
  const plain = { analysis: 'x', title: '집단통계량 (집단변수: 집단)', blocks: [
    { type: 'table', caption: '점수의 평균과 점수표', columns: ['집단 간', '점수(합)', 'x1을'], rows: [['집단', '점수', 'x1'], ['집단별', '점수와', 'x11']], notes: ['집단은 두 개이다. 점수만 본다.'] }
  ], warnings: [] };
  const out = AI.buildAiInput_(plain, { mask: true, vars });
  assert.match(out.text, /\[분석\] 집단통계량 \(집단변수: 변수A\)/);             // "집단통계량", "집단변수"는 그대로, 괄호 뒤의 이름은 바꿈
  assert.match(out.text, /표: 변수B의 평균과 점수표/);                              // 조사 "의"가 붙은 이름은 바꾸고, "점수표"는 그대로
  assert.match(out.text, /변수A 간 \| 변수B\(합\) \| 변수C을/);
  assert.match(out.text, /변수A \| 변수B \| 변수C\n변수A별 \| 변수B와 \| x11/);      // 별·와 같은 조사, x11 은 다른 이름이라 그대로
  assert.match(out.text, /각주: 변수A은 두 개이다\. 변수B만 본다\./);
});

test('buildAiTermInput_: 분석 이름, 표 제목, 열·행 이름, 값만 담고 표의 다른 값은 없다. 가리기 옵션', () => {
  const o = AI.buildAiTermInput_({ analysis: '독립표본 t검정', caption: '독립표본 검정', column: '유의확률', row: '등분산을 가정함', value: '.032', mask: false, vars: [] });
  assert.match(o.text, /\[분석\] 독립표본 t검정/);
  assert.match(o.text, /\[표\] 독립표본 검정/);
  assert.match(o.text, /\[열\] 유의확률/);
  assert.match(o.text, /\[행\] 등분산을 가정함/);
  assert.match(o.text, /\[값\] \.032/);
  assert.match(o.text, /새로 계산하지 마세요/);
  assert.equal(o.text.split('\n').filter(l => l.startsWith('[')).length, 5);
  const m = AI.buildAiTermInput_({ analysis: '만족도 비교', column: '평균', row: '만족도', value: '3.2', mask: true, vars: [{ name: '만족도', label: '' }] });
  assert.ok(!m.text.includes('만족도') && m.text.includes('변수A'));
  assert.deepEqual(js(m.legend.map(l => l.name)), ['만족도']);
  const bare = AI.buildAiTermInput_({ value: 7 });
  assert.ok(bare.text.includes('[값] 7') && !bare.text.includes('[열]') && !bare.text.includes('[행]'));
});

/* ---------- 화면과 서버 연결 ---------- */

test('화면 연결: AI 단추, 표의 값 누르기, 설명 창, 문장 복사가 화면 코드와 HTML 에 연결돼 있고 외부 호출은 없다', () => {
  const c = read('src/client.html'), i = read('src/index.html'), s = read('src/style.html'), api = read('src/Api.js');
  assert.ok(c.includes('data-ai="1"') && c.includes('AI로 쉽게 해석') && c.includes('openAiPanel(wrap.dataset.id)'));
  assert.ok(c.includes("e.target.closest('table.spss td, table.spss th, table.spss caption')") && c.includes('showTermPop(cell)') && c.includes("cell.tagName === 'CAPTION'"));
  assert.ok(c.includes('plainStore[resultCount] = res.plain') && c.includes('delete plainStore[wrap.dataset.id]'));
  assert.ok(c.includes('buildAiInput_(plain') && c.includes('buildAiTermInput_({') && c.includes("document.execCommand('copy')"));
  assert.ok(c.includes('function placeTermPop()') && c.includes("addEventListener('toggle', placeTermPop, true)") && c.includes('setTimeout(placeTermPop, 0)'));   // 펼치거나 답이 나와 커져도 화면 밖으로 잘리지 않게 다시 놓는다
  assert.ok(c.includes('사례 단위 표의 값은 원자료와 같아서 AI에 보낼 문장을 만들지 않습니다'));
  ['id="aiPanel"', 'id="termPop"', 'id="termHint"'].forEach(x => assert.ok(i.includes(x), x));
  ['.ai-overlay', '.term-pop', 'table.spss td:hover', 'max-height: calc(100vh - 16px)'].forEach(x => assert.ok(s.includes(x), x));
  assert.ok(api.includes('plain: plainResult_(result)'));
  // 화면의 AI 도우미 구간은 외부 호출을 하지 않는다 (보내기는 서버 AiClient.js 가 한다; 그 점검은 ai_client.test.js)
  const html = read('src/client.html');
  const block = html.slice(html.indexOf('/* ---------- AI 도우미'), html.indexOf('/* ---------- /AI 도우미 ---------- */'));
  assert.ok(!/UrlFetchApp|XMLHttpRequest|\bfetch\(|google\.script/.test(block), 'AI 도우미 구간이 외부로 요청함');
  assert.ok(c.includes('aiSend($(\'aiPreview\').value') && c.includes('.aiAsk(text)') && c.includes('id="aiSend"') && c.includes('id="termSend"'));
});

test('aiFormatAnswer: 답을 이스케이프한 뒤 굵게, 코드, 제목, 목록만 HTML 로 바꾼다 (스크립트가 실행되지 않는다)', () => {
  const f = AI.aiFormatAnswer;
  assert.equal(f('**핵심**: 차이가 없습니다.'), '<b>핵심</b>: 차이가 없습니다.');
  assert.equal(f('# 제목\n* 항목 하나\n- 항목 둘\n• 셋\n본문 `코드`'), '<b>제목</b><br>• 항목 하나<br>• 항목 둘<br>• 셋<br>본문 <code>코드</code>');
  const evil = f('<script>alert(1)</script> <img src=x onerror=alert(2)> **<b>굵게</b>** "따옴표" & 끝');
  assert.ok(!/<script|<img/i.test(evil), evil);
  assert.ok(evil.includes('&lt;script&gt;') && evil.includes('&amp; 끝') && evil.includes('&quot;따옴표&quot;'));
  assert.equal(f('줄1\r\n줄2'), '줄1<br>줄2');
  assert.equal(f(null), '');
  assert.equal(f(undefined), '');
});
