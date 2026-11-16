"""statsmodels 의 Lilliefors 임계값 표를 src/LillieforsTable.js 로 옮긴다 (한 번 만들면 되는 데이터 파일).

실행: py -3.12 tests/gen_lilliefors_table.py
표는 정규성 검정(평균·표준편차를 표본에서 추정)의 K-S 통계량에 대한 모의실험(1천만 번) 임계값이다.
출처: statsmodels (BSD-3-Clause, Josef Perktold, Jacob C. Kimmel) / Dallal & Wilkinson (1986), Lilliefors (1967).
"""
import os

import statsmodels
from statsmodels.stats._lilliefors_critical_values import PERCENTILES, asymp_critical_values, critical_values

cv = critical_values["normal"]
asy = asymp_critical_values["normal"]
sizes = sorted(cv)
alphas = [round(1 - p / 100.0, 6) for p in PERCENTILES]            # 오른쪽 꼬리 확률, 내림차순 (임계값은 오름차순)
shared = list(asy[PERCENTILES[0]][1:])
assert all(list(asy[p][1:]) == shared for p in PERCENTILES)
b = [float(asy[p][0]) for p in PERCENTILES]

fmt = lambda a: "[" + ", ".join(repr(float(x)) for x in a) + "]"
lines = [
    "/**",
    " * Lilliefors 정규성 검정(K-S 통계량, 평균·표준편차를 표본에서 추정)의 임계값 표. tests/gen_lilliefors_table.py 가 만든다 (직접 고치지 않는다).",
    " * 출처: statsmodels " + statsmodels.__version__ + " (BSD-3-Clause, Josef Perktold, Jacob C. Kimmel)의 1천만 번 모의실험 표, Dallal & Wilkinson (1986), Lilliefors (1967).",
    " * 행 = 표본 크기 LILLIEFORS_SIZES_, 열 = 오른쪽 꼬리 확률 LILLIEFORS_ALPHAS_ (내림차순)에 해당하는 임계값 (오름차순).",
    " * 표본 크기가 1600을 넘으면 임계값 = exp(b[α] + c0·ln n + c1·ln² n).",
    " */",
    "var LILLIEFORS_SIZES_ = " + fmt(sizes) + ";",
    "var LILLIEFORS_ALPHAS_ = " + fmt(alphas) + ";",
    "var LILLIEFORS_CV_ = [",
]
for n in sizes:
    lines.append("  " + fmt(cv[n]) + ",   // n = " + str(n))
lines[-1] = lines[-1].replace(",   //", "    //")
lines += [
    "];",
    "var LILLIEFORS_ASYMP_B_ = " + fmt(b) + ";",
    "var LILLIEFORS_ASYMP_C_ = " + fmt(shared) + ";",
    "",
    "if (typeof module !== 'undefined') {",
    "  module.exports = { LILLIEFORS_SIZES_: LILLIEFORS_SIZES_, LILLIEFORS_ALPHAS_: LILLIEFORS_ALPHAS_, LILLIEFORS_CV_: LILLIEFORS_CV_, LILLIEFORS_ASYMP_B_: LILLIEFORS_ASYMP_B_, LILLIEFORS_ASYMP_C_: LILLIEFORS_ASYMP_C_ };",
    "}",
    "",
]
path = os.path.join(os.path.dirname(__file__), "..", "src", "LillieforsTable.js")
with open(path, "w", encoding="utf-8", newline="\n") as fh:
    fh.write("\n".join(lines))
print("wrote", os.path.normpath(path), len(sizes), "sizes x", len(alphas), "alphas")
