"""계층적 군집분석과 다차원 척도법(MDS) 기준값을 tests/reference/cluster.json 에 저장한다.

실행: py -3.12 tests/gen_reference_cluster.py
계층적 군집: 변수를 z점수(표본 표준편차 n−1)로 표준화한 뒤
- 병합 높이: scipy.cluster.hierarchy.linkage(X, method, metric)[:, 2]  (정렬된 순서)
- 동류 상관계수: scipy.cluster.hierarchy.cophenet(Z, pdist(X, metric))
- 군집 배정: scipy.cluster.hierarchy.fcluster(Z, K, 'maxclust')  (번호는 달라도 되는 분할로 비교)
MDS(고전적): 이중 중심화 B = −½ J D² J 의 numpy.linalg.eigh
- 고유값 (내림차순), GOF = 상위 k 고유값 합 / 양의 고유값 합, 좌표(부호 임의)로 만든 배치도 거리
- 스트레스-1 = √(Σ(원래 거리 − 배치도 거리)² / Σ 배치도 거리²)  (Kruskal 1964, Psychometrika 29(1), 1–27)
"""
import json
import os

import numpy as np
import scipy
from scipy.cluster.hierarchy import cophenet, fcluster, linkage
from scipy.spatial.distance import pdist, squareform

rng = np.random.default_rng(20261039)


def make_data(n, p, centers):
    k = len(centers)
    lab = rng.integers(0, k, n)
    X = np.array([rng.normal(centers[l], 1.0, p) for l in lab]) + rng.normal(0, 0.15, (n, p))
    return np.round(X, 6)


def zscore(X):
    return (X - X.mean(axis=0)) / X.std(axis=0, ddof=1)


def partition(labels):
    """번호와 상관없이 같은 군집인 사례들의 묶음을 비교할 수 있게 (가장 작은 사례 번호 기준으로) 정규화"""
    first, out = {}, []
    for i, l in enumerate(labels):
        first.setdefault(int(l), len(first))
        out.append(first[int(l)])
    return out


def hc_case(name, X, method, metric, K):
    Z = zscore(X)
    d = pdist(Z, metric)
    L = linkage(Z, method=method, metric=metric)
    c, _ = cophenet(L, d)
    fc = fcluster(L, K, "maxclust")
    return dict(name=name, kind="hclust", method=method, measure={"euclidean": "euclid", "sqeuclidean": "sqeuclid", "cityblock": "cityblock", "chebyshev": "chebyshev"}[metric],
                k=K, values=X.tolist(), heights=[float(v) for v in L[:, 2]], sizes=[int(v) for v in L[:, 3]], coph=float(c),
                partition=partition(fc), cluster_sizes=sorted([int(v) for v in np.bincount(fc)[1:]], reverse=True))


X1 = make_data(40, 3, [(0, 0, 0), (4, 4, 0), (0, 5, 5)])
X2 = make_data(120, 4, [(0, 0, 0, 0), (5, 0, 5, 0), (0, 6, 0, 6), (5, 6, 5, 6)])
hcs = [
    hc_case("Ward, 유클리드 (사례 40)", X1, "ward", "euclidean", 3),
    hc_case("평균 연결, 유클리드", X1, "average", "euclidean", 3),
    hc_case("최장 연결, 맨해튼", X1, "complete", "cityblock", 3),
    hc_case("최단 연결, 유클리드, K=4", X1, "single", "euclidean", 4),
    hc_case("평균 연결, 제곱 유클리드", X1, "average", "sqeuclidean", 3),
    hc_case("최장 연결, 체비쇼프", X1, "complete", "chebyshev", 3),
    hc_case("Ward, 유클리드 (사례 120, 덴드로그램 축약)", X2, "ward", "euclidean", 4),
]


def mds_case(name, X, metric, dims):
    Z = zscore(X)
    D = squareform(pdist(Z, metric))
    n = len(D)
    B = -0.5 * (D ** 2 - (D ** 2).mean(axis=1, keepdims=True) - (D ** 2).mean(axis=0, keepdims=True) + (D ** 2).mean())
    w, V = np.linalg.eigh(B)
    order = np.argsort(w)[::-1]
    w, V = w[order], V[:, order]
    pos = w[w > 0].sum()
    coords = V[:, :dims] * np.sqrt(np.maximum(w[:dims], 0))
    cd = squareform(pdist(coords))
    iu = np.triu_indices(n, 1)

    def stress1(t):
        c = pdist(V[:, :t] * np.sqrt(np.maximum(w[:t], 0)))
        return float(np.sqrt(((D[iu] - c) ** 2).sum() / (c ** 2).sum()))

    return dict(name=name, kind="mds", measure={"euclidean": "euclid", "cityblock": "cityblock", "chebyshev": "chebyshev"}[metric], dims=dims,
                values=X.tolist(), eig=[float(v) for v in w[:10]], eig_min=float(w[-1]), gof=float(np.maximum(w[:dims], 0).sum() / pos),
                gof_abs=float(np.maximum(w[:dims], 0).sum() / np.abs(w).sum()), stress=stress1(dims), config_dist=[float(v) for v in cd[iu]],
                dim_stress=[stress1(t) for t in range(1, 6)])


X3 = make_data(25, 4, [(0, 0, 0, 0), (3, 3, 0, 1), (0, 4, 4, 0)])
X4 = make_data(60, 5, [(0, 0, 0, 0, 0), (4, 0, 4, 0, 4), (0, 5, 0, 5, 0)])
mds = [
    mds_case("유클리드, 2차원 (사례 25)", X3, "euclidean", 2),
    mds_case("맨해튼, 2차원 (음수 고유값)", X3, "cityblock", 2),
    mds_case("체비쇼프, 3차원", X4, "chebyshev", 3),
    mds_case("유클리드, 3차원 (사례 60)", X4, "euclidean", 3),
]
path = os.path.join(os.path.dirname(__file__), "reference", "cluster.json")
with open(path, "w", encoding="utf-8") as fh:
    json.dump({"scipy": scipy.__version__, "numpy": np.__version__, "hclust": hcs, "mds": mds}, fh, ensure_ascii=False, indent=0)
print("wrote", len(hcs), "hclust cases,", len(mds), "mds cases;", [round(c["coph"], 3) for c in hcs], [(round(c["gof"], 3), round(c["stress"], 3), round(c["eig_min"], 3)) for c in mds])
