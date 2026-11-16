"""Lilliefors 정규성 검정 기준값을 tests/reference/lilliefors.json 에 저장한다.

실행: py -3.12 tests/gen_reference_lilliefors.py
- 기준: statsmodels.stats.diagnostic.lilliefors(x, dist='norm', pvalmethod='table')  (D 통계량과 유의확률)
- D 는 scipy.stats.kstest(z, 'norm').statistic (z = (x − 평균)/표준편차(n−1)) 와도 맞는지 확인한다.
- 표의 위쪽 끝(statsmodels 가 .001 로 자르는 구간)은 이 도구가 Dallal–Wilkinson 근사로 .001 이하를 따로 구하므로, 그 사례는 ptype='tail' 로 표시한다.
"""
import json
import os

import numpy as np
import scipy
import statsmodels
from scipy import stats
from statsmodels.stats.diagnostic import lilliefors

rng = np.random.default_rng(20261037)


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
    return dict(name=name, n=int(len(x)), values=[round(float(v), 6) for v in x], d=float(d), p=float(p), ptype=ptype)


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
