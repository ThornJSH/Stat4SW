"""변수 계산의 구간 나누기·값 바꾸기 기준값을 tests/reference/binrecode.json 에 저장한다.

실행: py -3.12 tests/gen_reference_binrecode.py
구간 나누기 (구간 번호는 1부터, 결측은 None):
- 직접 경계값: pandas.cut(x, [-inf, 경계…, inf], right=닫힘 방향, labels=False) + 1
- 등간격 (오른쪽 닫힘): pandas.cut(x, k, labels=False) + 1  (바깥 두 경계를 0.1% 넓히지만 안쪽 경계는 같다)
- 등간격 (왼쪽 닫힘): numpy.linspace 로 안쪽 경계를 구해 pandas.cut(right=False)
- 백분위: pandas.qcut(x, k, labels=False, duplicates='drop') + 1  (경계가 최솟값과 겹치지 않는 자료만; 겹치는 자료는 numpy.quantile 로 구한 고유 경계를 pandas.cut 에 넣어 비교)
값 바꾸기: 규칙을 파이썬 dict·조건식으로 따로 적용한 기대값 (pandas Series.map / numpy.where)
"""
import json
import os

import numpy as np
import pandas as pd
import scipy

rng = np.random.default_rng(20261038)


def codes(series):
    return [None if pd.isna(v) else int(v) + 1 for v in series]


def with_missing(vals, k=4):
    vals = list(vals)
    for i in rng.choice(len(vals), k, replace=False):
        vals[i] = None
    return vals


def bin_case(name, vals, method, closed, k=None, edges=None):
    x = pd.Series([np.nan if v is None else v for v in vals], dtype=float)
    right = closed == "right"
    clean = x.dropna().to_numpy()
    if method == "edges":
        e = sorted(set(edges))
        exp = pd.cut(x, [-np.inf] + e + [np.inf], right=right, labels=False)
        cuts = e
    elif method == "width":
        inner = [float(v) for v in np.linspace(clean.min(), clean.max(), k + 1)[1:-1]]
        if right:
            exp = pd.cut(x, k, labels=False)
        else:
            exp = pd.cut(x, [-np.inf] + inner + [np.inf], right=False, labels=False)
        cuts = inner
    else:
        inner = [float(np.quantile(clean, i / k)) for i in range(1, k)]
        uniq = sorted(set(inner))
        if right and uniq[0] > clean.min() and len(uniq) == len(inner):
            exp = pd.qcut(x, k, labels=False, duplicates="drop")
        else:
            exp = pd.cut(x, [-np.inf] + uniq + [np.inf], right=right, labels=False)
        cuts = uniq
    return dict(name=name, kind="bin", method=method, closed=closed, k=k, edges=edges, values=vals, expected=codes(exp), cuts=cuts)


ages = with_missing([int(v) for v in rng.integers(18, 80, 120)], 6)
score = with_missing([round(float(v), 2) for v in rng.normal(60, 15, 150)], 5)
likert = with_missing([int(v) for v in rng.choice([1, 2, 3, 4, 5], 100, p=[0.62, 0.14, 0.1, 0.09, 0.05])], 3)
income = with_missing([round(float(v), 1) for v in rng.lognormal(3, 0.8, 90)], 4)

bins = [
    bin_case("나이, 경계 30·40·50·60, 왼쪽 닫힘 (30 이상 40 미만)", ages, "edges", "left", edges=[30, 40, 50, 60]),
    bin_case("나이, 같은 경계, 오른쪽 닫힘 (30 초과 40 이하)", ages, "edges", "right", edges=[30, 40, 50, 60]),
    bin_case("점수, 경계가 하나 (60)", score, "edges", "left", edges=[60]),
    bin_case("점수, 등간격 4개, 오른쪽 닫힘 (pandas 기본)", score, "width", "right", k=4),
    bin_case("점수, 등간격 5개, 왼쪽 닫힘", score, "width", "left", k=5),
    bin_case("소득, 백분위 4개 (사분위), 오른쪽 닫힘", income, "quantile", "right", k=4),
    bin_case("점수, 백분위 5개, 왼쪽 닫힘", score, "quantile", "left", k=5),
    bin_case("5점 척도, 백분위 4개, 같은 값이 많아 경계가 겹침", likert, "quantile", "right", k=4),
]


def recode_expected(vals, fn):
    return [None if v is None else fn(v) for v in vals]


codes5 = with_missing([int(v) for v in rng.integers(1, 6, 60)], 3)
codes5[0] = 9      # 규칙에 없는 값
regions = with_missing([str(v) for v in rng.choice(["서울", "경기", "부산", "대구", "제주"], 50)], 3)
nums = with_missing([int(v) for v in rng.integers(0, 120, 70)], 3)

recodes = [
    dict(name="1·2→1, 3→2, 4·5→3 (규칙에 없는 9는 그대로)", kind="recode", rules="1, 2 = 1\n3 = 2\n4, 5 = 3", values=codes5,
         expected=recode_expected(codes5, lambda v: {1: 1, 2: 1, 3: 2, 4: 3, 5: 3}.get(v, v))),
    dict(name="범위 규칙: 1~2→1, 3~5→2, 나머지→결측", kind="recode", rules="1~2 = 1\n3~5 = 2\n나머지 = 결측", values=codes5,
         expected=recode_expected(codes5, lambda v: 1 if 1 <= v <= 2 else (2 if 3 <= v <= 5 else None))),
    dict(name="글자 값: 서울·경기→수도권, 나머지→기타", kind="recode", rules="서울, 경기 = 수도권\n나머지 = 기타", values=regions,
         expected=recode_expected(regions, lambda v: "수도권" if v in ("서울", "경기") else "기타")),
    dict(name="글자 → 숫자, 위쪽 규칙이 먼저", kind="recode", rules="서울 = 1\n서울, 경기 = 2\n부산 = 3", values=regions,
         expected=recode_expected(regions, lambda v: {"서울": 1, "경기": 2, "부산": 3}.get(v, v))),
    dict(name="소수·음수 범위와 결측 코드 99 지우기", kind="recode", rules="0~59 = 0\n60~100 = 1\n101~119 = 2", values=nums,
         expected=recode_expected(nums, lambda v: 0 if 0 <= v <= 59 else (1 if 60 <= v <= 100 else (2 if 101 <= v <= 119 else v)))),
]

path = os.path.join(os.path.dirname(__file__), "reference", "binrecode.json")
with open(path, "w", encoding="utf-8") as fh:
    json.dump({"pandas": pd.__version__, "scipy": scipy.__version__, "bins": bins, "recodes": recodes}, fh, ensure_ascii=False, indent=0)
print("wrote", len(bins), "bin cases,", len(recodes), "recode cases; cuts:", [[round(c, 3) for c in b["cuts"]] for b in bins][:8])
