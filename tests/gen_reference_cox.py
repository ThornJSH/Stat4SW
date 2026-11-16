"""Cox 비례위험모형 기준값을 tests/reference/cox.json 에 저장한다.

실행: py -3.12 tests/gen_reference_cox.py
- 계수·표준오차·부분우도: statsmodels.duration.hazard_regression.PHReg (ties='efron' 또는 'breslow')
- 점수(score) 검정: PHReg 의 score(0), hessian(0) 으로 s'(−H)⁻¹s
- 일치도 C: lifelines.utils.concordance_index(time, −lp, event)  (lp = 선형예측값)
- Efron 계수는 lifelines.CoxPHFitter 와도 맞는지 확인한다.
범주형 변수는 더미(가장 작은 범주가 기준)를 만들어 넣는다.
"""
import json
import os

import lifelines
import numpy as np
import pandas as pd
import scipy
import statsmodels
from lifelines import CoxPHFitter
from lifelines.utils import concordance_index
from scipy import stats
from statsmodels.duration.hazard_regression import PHReg

rng = np.random.default_rng(20261040)


def simulate(n, beta, covs, round_to=None, cens=2.5):
    X = np.column_stack(covs)
    lp = X @ np.array(beta)
    t = -np.log(rng.uniform(size=n)) / np.exp(lp)
    c = rng.uniform(0.1, cens, n)
    time = np.minimum(t, c)
    event = (t <= c).astype(int)
    if round_to is not None:
        time = np.maximum(np.round(time / round_to) * round_to, round_to)
    return np.round(time, 6), event


def case(name, time, event, cols, names, ties="efron", factor=None):
    """cols: 모형에 들어가는 숫자 열(더미 포함), factor: (이름, 원래 코드 열) 이면 자료에는 코드 열을 넣는다"""
    X = np.column_stack(cols)
    p = X.shape[1]
    model = PHReg(time, X, status=event, ties=ties)
    res = model.fit(disp=0)
    ll = float(res.llf)
    ll0 = float(model.loglike(np.zeros(p)))
    s = model.score(np.zeros(p))
    H = model.hessian(np.zeros(p))
    score = float(s @ np.linalg.solve(-H, s))
    lp = X @ res.params
    lp_c = (X - X.mean(axis=0)) @ res.params
    cidx = float(concordance_index(time, -lp, event))
    if ties == "efron":
        df = pd.DataFrame(X, columns=[f"v{j}" for j in range(p)])
        df["T"], df["E"] = time, event
        cph = CoxPHFitter().fit(df, "T", "E")
        assert np.allclose(cph.params_.values, res.params, atol=1e-5), (name, cph.params_.values, res.params)
        assert abs(cph.concordance_index_ - cidx) < 1e-9, (cph.concordance_index_, cidx)
    z = 1.959963984540054
    return dict(name=name, ties=ties, n=int(len(time)), p=p, time=[float(v) for v in time], event=[int(v) for v in event],
                names=names, cols=[[float(v) for v in c] for c in cols],
                factor=None if factor is None else dict(name=factor[0], codes=[int(v) for v in factor[1]]),
                beta=[float(v) for v in res.params], se=[float(v) for v in res.bse], ll=ll, ll0=ll0,
                lr=float(2 * (ll - ll0)), lr_p=float(stats.chi2.sf(2 * (ll - ll0), p)), score=score, score_p=float(stats.chi2.sf(score, p)),
                c=cidx, hr=[float(np.exp(v)) for v in res.params],
                hr_lo=[float(np.exp(b - z * s_)) for b, s_ in zip(res.params, res.bse)], hr_hi=[float(np.exp(b + z * s_)) for b, s_ in zip(res.params, res.bse)],
                risk=[float(np.exp(v)) for v in lp_c], events=int(event.sum()))


n1 = 90
a1 = np.round(rng.normal(0, 1, n1), 4)
b1 = rng.integers(0, 2, n1).astype(float)
t1, e1 = simulate(n1, [0.6, -0.7], [a1, b1])
n2 = 110
a2 = np.round(rng.normal(50, 10, n2), 2)
b2 = rng.integers(0, 2, n2).astype(float)
t2, e2 = simulate(n2, [0.04, 0.5], [(a2 - 50), b2], round_to=0.1)
n3 = 120
a3 = np.round(rng.normal(0, 1, n3), 4)
g3 = rng.integers(1, 4, n3)
d2, d3 = (g3 == 2).astype(float), (g3 == 3).astype(float)
t3, e3 = simulate(n3, [0.5, 0.6, -0.8], [a3, d2, d3], round_to=0.05)
n4 = 36
a4 = np.round(rng.normal(0, 1, n4), 4)
t4, e4 = simulate(n4, [0.9], [a4])
cases = [
    case("연속 공변량 + 이분 공변량 (Efron, 동점 거의 없음)", t1, e1, [a1, b1], ["x1", "x2"]),
    case("시간을 0.1 단위로 반올림 (동점 많음, Efron)", t2, e2, [a2, b2], ["x1", "x2"]),
    case("같은 자료, Breslow", t2, e2, [a2, b2], ["x1", "x2"], ties="breslow"),
    case("범주형(3범주) 더미 + 연속 공변량 (Efron)", t3, e3, [a3, d2, d3], ["x1", "g = 2", "g = 3"], factor=("g", g3)),
    case("작은 표본, 공변량 하나", t4, e4, [a4], ["x1"]),
]
path = os.path.join(os.path.dirname(__file__), "reference", "cox.json")
with open(path, "w", encoding="utf-8") as fh:
    json.dump({"statsmodels": statsmodels.__version__, "lifelines": lifelines.__version__, "scipy": scipy.__version__, "cases": cases}, fh, ensure_ascii=False, indent=0)
print("wrote", len(cases), "cox cases;", [(c["n"], c["events"], [round(b, 3) for b in c["beta"]], round(c["c"], 3)) for c in cases])
