"""2.2.4에서 고친 계산의 기준값을 tests/reference/fix224.json 에 저장한다 (tests/fix224.test.js 가 쓴다).

실행: py -3.12 tests/gen_reference_fix224.py     (numpy, scipy, scikit-learn 필요)
이 도구의 식을 옮기지 않고 정의에서 따로 계산한다.
- cart: scikit-learn 의 회귀 나무와 비용복잡도 가지치기(ccp_alpha, 사례당 위험의 벌점)로 같은 폴드에서 한 교차검증의 오차와 표준오차
- mediation: 같은 난수(mulberry32)로 사례를 뽑아 표본마다 회귀 두 개를 numpy lstsq 로 푼 a·b 의 표준편차와 2.5·97.5 백분위 (매개변수는 만 원 단위)
- moderation: 조절변수를 w0 에서 0이 되게 옮긴 회귀에서 X 계수의 유의확률이 .05 가 되는 w0 을 scipy brentq 로 찾은 값 (조절변수는 만 원 단위)
- lilliefors: 정규 표본에서 평균·표준편차를 추정한 D 의 모의실험 임계값 (10·5·1%)
"""
import json
import math
import os

import numpy as np
import scipy
import sklearn
from scipy import stats
from scipy.optimize import brentq
from sklearn.tree import DecisionTreeRegressor


def mulberry32(seed):
    a = seed & 0xFFFFFFFF
    imul = lambda x, y: (x * y) & 0xFFFFFFFF
    while True:
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = imul(a ^ (a >> 15), a | 1)
        t = (t ^ (t + imul(t ^ (t >> 7), t | 61))) & 0xFFFFFFFF
        yield ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296


def cart(seed, folds, n=150):
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, 3)).round(4)
    y = (2.0 * (X[:, 0] > 0) + X[:, 1] + rng.normal(0, 1.5, n)).round(4)
    make = lambda a: DecisionTreeRegressor(max_depth=4, min_samples_split=20, min_samples_leaf=7, ccp_alpha=a)
    al = make(0).fit(X, y).cost_complexity_pruning_path(X, y).ccp_alphas
    al = al[al > 1e-12]
    beta = [0.0] + [math.sqrt(a * b) for a, b in zip(al[:-1], al[1:])] + [1e9]
    order, rnd = list(range(n)), mulberry32(seed)
    for i in range(n - 1, 0, -1):
        j = math.floor(next(rnd) * (i + 1))
        order[i], order[j] = order[j], order[i]
    fold = np.empty(n, dtype=int)
    fold[order] = np.arange(n) % folds
    loss = np.zeros((len(beta), n))
    for f in range(folds):
        tr, te = fold != f, fold == f
        for b, a in enumerate(beta):
            loss[b, te] = (make(a).fit(X[tr], y[tr]).predict(X[te]) - y[te]) ** 2
    return dict(seed=seed, folds=folds, params=dict(maxDepth=4, minSplit=20, minLeaf=7), X=X.T.tolist(), y=y.tolist(),
                alphas=(al * n).tolist(), xerror=loss.mean(1).tolist(), se=(loss.std(1, ddof=1) / math.sqrt(n)).tolist())


def mediation(n=160, B=500, seed=12345):
    rng = np.random.default_rng(31)
    x = rng.integers(1, 6, n).astype(float)
    m = (rng.normal(300, 100, n) + 25 * x).round()
    y = (1 + .2 * x + .004 * m + rng.normal(0, 1, n)).round(2)
    rnd, one, out = mulberry32(seed), np.ones(n), []
    for _ in range(B):
        i = [math.floor(next(rnd) * n) for _ in range(n)]
        a = np.linalg.lstsq(np.column_stack([one, x[i]]), m[i], rcond=None)[0][1]
        out.append(a * np.linalg.lstsq(np.column_stack([one, x[i], m[i]]), y[i], rcond=None)[0][2])
    lo, hi = np.quantile(out, [.025, .975])
    return dict(x=x.tolist(), m=m.tolist(), y=y.tolist(), B=B, seed=seed, se=float(np.std(out, ddof=1)), lo=float(lo), hi=float(hi))


def moderation(n=80):
    rng = np.random.default_rng(155)
    x, w = rng.normal(size=n).round(4), rng.normal(300, 80, n).round()
    y = (.25 * x + .004 * x * (w - 300) + rng.normal(size=n)).round(4)

    def over(w0):
        X = np.column_stack([np.ones(n), x, (w - w0) / 100, x * (w - w0) / 100])
        b, sse = np.linalg.lstsq(X, y, rcond=None)[:2]
        se = math.sqrt(sse[0] / (n - 4) * np.linalg.inv(X.T @ X)[1, 1])
        return 2 * stats.t.sf(abs(b[1]) / se, n - 4) - .05
    grid = np.linspace(w.min(), w.max(), 400)
    d = [over(g) for g in grid]
    roots = [brentq(over, a, b, xtol=1e-11) for a, b, u, v in zip(grid, grid[1:], d, d[1:]) if u * v < 0]
    return dict(x=x.tolist(), w=w.tolist(), y=y.tolist(), roots=roots)


def lilliefors(n, total):
    g, i, block, out = np.random.default_rng(11), np.arange(n), 4000, []
    for _ in range(total // block):
        z = g.normal(size=(block, n))
        f = stats.norm.cdf(np.sort((z - z.mean(1, keepdims=True)) / z.std(1, ddof=1, keepdims=True), axis=1))
        out.append(np.maximum(((i + 1) / n - f).max(1), (f - i / n).max(1)))
    return dict(n=n, simulations=total, alphas=[.1, .05, .01], critical=np.quantile(np.concatenate(out), [.9, .95, .99]).tolist())


out = dict(numpy=np.__version__, scipy=scipy.__version__, sklearn=sklearn.__version__,
           cart=[cart(1, 2), cart(2, 5), cart(3, 10)], mediation=mediation(), moderation=moderation(),
           lilliefors=[lilliefors(60, 1_000_000), lilliefors(75, 1_000_000), lilliefors(150, 1_000_000), lilliefors(300, 400_000)])
path = os.path.join(os.path.dirname(__file__), "reference", "fix224.json")
with open(path, "w", encoding="utf-8", newline="\n") as fh:
    json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
print("wrote", path, out["mediation"]["lo"], out["mediation"]["hi"], out["moderation"]["roots"], out["lilliefors"][0])
