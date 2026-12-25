"""Lilliefors 정규성 검정 기준값을 tests/reference/lilliefors.json 에 저장한다.

실행: py -3.12 tests/gen_reference_lilliefors.py
- 기준: statsmodels.stats.diagnostic.lilliefors(x, dist='norm', pvalmethod='table')  (D 통계량과 유의확률)
- D 는 scipy.stats.kstest(z, 'norm').statistic (z = (x − 평균)/표준편차(n−1)) 와도 맞는지 확인한다.
- 표에 없는 표본 크기(n = 60, 80, 500)는 유의확률에 statsmodels 값을 쓰지 않는다. statsmodels 는 표본 크기 사이를 n 에 대해 직선으로 보간해
  p 가 1.3~1.8배 커지기 때문이다(임계값은 거의 1/√n 에 비례). 같은 표를 1/√n 에 대해 보간한 값을 쓰고(ptype = 'between'),
  귀무분포를 직접 모의실험한 p 와 그 횟수를 pSim, simulations 로 함께 저장해 시험에서 모의실험 오차 안에서 맞는지 본다.
- 표의 위쪽 끝(statsmodels 가 .001 로 자르는 구간)은 이 도구가 Dallal–Wilkinson 근사로 .001 이하를 따로 구하므로, 그 사례는 ptype='tail' 로 표시한다.
"""
import json
import os

import numpy as np
import scipy
import statsmodels
from scipy import stats
from statsmodels.stats._lilliefors_critical_values import PERCENTILES, critical_values
from statsmodels.stats.diagnostic import lilliefors

rng = np.random.default_rng(20261037)


CV = critical_values["normal"]
SIZES = np.array(sorted(CV), dtype=float)


def table_p(d, n):
    """표의 임계값을 1/√n 에 대해 보간하고, 그 임계값 사이의 유의확률을 D 에 대해 보간한다"""
    grid = np.array([CV[int(s)] for s in SIZES])
    r = 1 / np.sqrt(SIZES)
    crit = [np.interp(1 / np.sqrt(n), r[::-1], grid[::-1, j]) for j in range(grid.shape[1])]
    return float(np.interp(d, crit, 1 - np.array(PERCENTILES) / 100))


def simulated_p(d, n):
    """정규 표본에서 평균·표준편차를 추정했을 때 D 가 d 이상일 확률 (모의실험). (p, 횟수)"""
    total, block = (1_000_000 if n < 100 else 200_000), max(1000, min(20000, 4_000_000 // n))
    g, i, hit = np.random.default_rng(7), np.arange(n), 0
    for _ in range(total // block):
        z = g.normal(size=(block, n))
        z = np.sort((z - z.mean(1, keepdims=True)) / z.std(1, ddof=1, keepdims=True), axis=1)
        f = stats.norm.cdf(z)
        hit += int(np.sum(np.maximum(((i + 1) / n - f).max(1), (f - i / n).max(1)) >= d - 1e-12))
    return hit / total, total


def case(name, x):
    x = np.round(np.asarray(x, dtype=float), 6)        # 저장하는 자료와 같은 값으로 계산한다
    d, p = lilliefors(x, dist="norm", pvalmethod="table")
    z = (x - x.mean()) / x.std(ddof=1)
    assert abs(stats.kstest(z, "norm").statistic - d) < 1e-12
    ptype = "table"
    if p <= 0.0010000001:
        ptype = "tail"
    elif p >= 0.9899999:
        ptype = "floor"
    out = dict(name=name, n=int(len(x)), values=[round(float(v), 6) for v in x], d=float(d), p=float(p), ptype=ptype)
    if ptype == "table" and len(x) < SIZES[-1] and len(x) not in CV:
        sim, total = simulated_p(d, len(x))
        out.update(p=table_p(d, len(x)), ptype="between", pSim=sim, simulations=total)
    elif ptype == "table" and len(x) in CV:
        assert abs(table_p(d, len(x)) - p) < 1e-12
    return out


cases = [
    case("정규 (n=30)", rng.normal(50, 10, 30)),
    case("정규 (n=100)", rng.normal(0, 1, 100)),
    case("정규 (n=4, 가장 작은 크기)", [2.1, 3.4, 3.9, 5.2]),
    case("정규 (n=12)", rng.normal(100, 15, 12)),
    case("약간 치우침 (n=60)", rng.gamma(8, 2, 60)),
    case("크게 치우침 (n=40, 지수분포)", rng.exponential(5, 40)),
    case("이봉분포 (n=80)", np.concatenate([rng.normal(0, 1, 40), rng.normal(4, 1, 40)])),
    case("정수 점수 5점 척도 (n=50, 동점 많음)", rng.integers(1, 6, 50)),
    case("표본이 큼 (n=500)", rng.normal(0, 1, 500)),
    case("표본이 매우 큼 (n=2000, 점근식 영역)", rng.standard_t(8, 2000)),
    case("매우 치우침, p가 표 밖 (n=200)", rng.lognormal(0, 1.2, 200)),
]
path = os.path.join(os.path.dirname(__file__), "reference", "lilliefors.json")
with open(path, "w", encoding="utf-8") as fh:
    json.dump({"statsmodels": statsmodels.__version__, "scipy": scipy.__version__, "cases": cases}, fh, ensure_ascii=False, indent=0)
print("wrote", len(cases), "lilliefors cases;", [(c["n"], round(c["d"], 4), round(c["p"], 4), c["ptype"]) for c in cases])
