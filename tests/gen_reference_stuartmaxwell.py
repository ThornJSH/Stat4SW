"""Stuart–Maxwell 주변동질성 검정과 Bowker 대칭성 검정의 기준값을 tests/reference/stuartmaxwell.json 에 저장한다.

실행: py -3.12 tests/gen_reference_stuartmaxwell.py
- 기준: statsmodels.stats.contingency_tables.SquareTable.homogeneity("stuart_maxwell"), .symmetry("bowker")
- 바뀐 쌍으로 이어지지 않는 범주 묶음이 있는 표(특이 행렬)는 statsmodels 가 계산하지 못하므로, 같은 식을
  numpy 의사역행렬(d' V⁺ d)로 따로 구하고 자유도는 범주 수 − 연결 성분 수로 둔다.
- Bowker 의 자유도: statsmodels 는 k(k−1)/2 이지만, 바뀐 쌍이 없는 범주 쌍은 통계량에 0 을 더할 뿐이므로
  이 도구는 바뀐 쌍이 있는 범주 쌍의 수를 자유도로 쓴다 (모든 쌍에 바뀐 쌍이 있으면 같다).
"""
import json
import os

import numpy as np
import scipy
import statsmodels
from scipy import stats
from statsmodels.stats.contingency_tables import SquareTable

rng = np.random.default_rng(20261036)


def rows_from(tab, codes):
    before, after = [], []
    for i, row in enumerate(tab):
        for j, cnt in enumerate(row):
            before += [codes[i]] * cnt
            after += [codes[j]] * cnt
    order = rng.permutation(len(before))
    return [before[i] for i in order], [after[i] for i in order]


def components(w):
    k = len(w)
    seen = [-1] * k
    c = 0
    for s in range(k):
        if seen[s] >= 0:
            continue
        seen[s] = c
        stack = [s]
        while stack:
            u = stack.pop()
            for v in range(k):
                if w[u][v] > 0 and seen[v] < 0:
                    seen[v] = c
                    stack.append(v)
        c += 1
    return c


def case(name, tab, codes=None):
    tab = np.array(tab)
    k = tab.shape[0]
    codes = codes or list(range(k))
    w = tab + tab.T
    np.fill_diagonal(w, 0)
    comps = components(w)
    d = tab.sum(1) - tab.sum(0)
    lap = np.diag(w.sum(1)) - w
    chi2 = float(d @ np.linalg.pinv(lap) @ d)
    df = k - comps
    sm = SquareTable(tab, shift_zeros=False).homogeneity("stuart_maxwell")
    if comps == 1:
        assert abs(sm.statistic - chi2) < 1e-8, (name, sm.statistic, chi2)
        assert sm.df == df
    upp = np.triu_indices(k, 1)
    bchi = float(sum((tab[i, j] - tab[j, i]) ** 2 / (tab[i, j] + tab[j, i]) for i, j in zip(*upp) if tab[i, j] + tab[j, i] > 0))
    bdf = int(sum(1 for i, j in zip(*upp) if tab[i, j] + tab[j, i] > 0))
    bw = SquareTable(tab, shift_zeros=False).symmetry("bowker")
    assert abs(bw.statistic - bchi) < 1e-8
    before, after = rows_from(tab.tolist(), codes)
    return dict(name=name, k=k, table=tab.tolist(), codes=codes, before=before, after=after, n=int(tab.sum()),
                nd=int(tab.sum() - np.trace(tab)),
                sm_chi2=chi2, sm_df=int(df), sm_p=float(stats.chi2.sf(chi2, df)),
                bowker_chi2=bchi, bowker_df=bdf, bowker_p=float(stats.chi2.sf(bchi, bdf)),
                comps=comps)


cases = [
    case("3범주, 취업 상태 전·후", [[30, 10, 5], [4, 25, 12], [2, 6, 40]]),
    case("3범주, 한쪽으로 쏠린 변화", [[40, 20, 10], [2, 30, 15], [1, 3, 50]]),
    case("4범주 (코딩 1~4)", [[20, 6, 3, 1], [5, 18, 7, 2], [2, 4, 22, 8], [1, 2, 3, 25]], codes=[1, 2, 3, 4]),
    case("5범주 (리커트형, 아래쪽으로 이동)", [[15, 4, 1, 0, 0], [8, 20, 5, 1, 0], [3, 9, 25, 6, 1], [1, 2, 8, 22, 4], [0, 1, 2, 5, 18]]),
    case("분포가 같음 (주변이 같은 비대칭 표)", [[20, 10, 5], [5, 20, 10], [10, 5, 20]]),
    case("바뀐 쌍으로 이어지지 않는 묶음 (A↔B, C는 따로)", [[20, 8, 0], [3, 25, 0], [0, 0, 30]]),
    case("한 범주에 아무도 안 옮겨 감 (빈 행·열)", [[20, 8, 0], [3, 25, 0], [0, 0, 0]]),
]
path = os.path.join(os.path.dirname(__file__), "reference", "stuartmaxwell.json")
with open(path, "w", encoding="utf-8") as fh:
    json.dump({"statsmodels": statsmodels.__version__, "scipy": scipy.__version__, "cases": cases}, fh, ensure_ascii=False, indent=0)
print("wrote", len(cases), "stuart-maxwell cases;", [(round(c["sm_chi2"], 4), c["sm_df"], round(c["bowker_chi2"], 4), c["bowker_df"]) for c in cases])
