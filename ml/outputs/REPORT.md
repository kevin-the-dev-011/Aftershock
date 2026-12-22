# Gradient-boosting casualty model: validation report (auto-generated)

Data: USGS PAGER ExpoCat, 5632 usable earthquakes, 5328 with people at MMI >= V. Errors are in log10(1 + deaths) units (0.5 = factor ~3, 1.0 = factor 10). Hyper-parameters: {"n_estimators": 150, "learning_rate": 0.05, "max_depth": 4, "min_samples_leaf": 60}

## A. Out-of-time test (train <2000, test >= 2000)


**all exposed events**

| method | n | RMSE | MAE | bias | within x3 | within x10 |
|---|---|---|---|---|---|---|
| PAGER | 1599 | 0.493 | 0.207 | +0.162 | 87% | 94% |
| PAGER + constant bias | 1599 | 0.435 | 0.158 | +0.100 | 88% | 95% |
| ML only (no PAGER baseline) | 1599 | 0.317 | 0.127 | +0.034 | 93% | 98% |
| PAGER + gradient boosting | 1599 | 0.292 | 0.114 | +0.025 | 94% | 98% |

**events with deaths**

| method | n | RMSE | MAE | bias | within x3 | within x10 |
|---|---|---|---|---|---|---|
| PAGER | 141 | 0.802 | 0.594 | +0.077 | 60% | 83% |
| PAGER + constant bias | 141 | 0.774 | 0.593 | -0.072 | 56% | 86% |
| ML only (no PAGER baseline) | 141 | 0.873 | 0.616 | -0.443 | 55% | 82% |
| PAGER + gradient boosting | 141 | 0.768 | 0.575 | -0.429 | 60% | 84% |

**events where PAGER expects >= 1 death**

| method | n | RMSE | MAE | bias | within x3 | within x10 |
|---|---|---|---|---|---|---|
| PAGER | 300 | 1.109 | 0.898 | +0.805 | 33% | 67% |
| PAGER + constant bias | 300 | 0.977 | 0.749 | +0.609 | 44% | 74% |
| ML only (no PAGER baseline) | 300 | 0.675 | 0.413 | +0.059 | 73% | 89% |
| PAGER + gradient boosting | 300 | 0.630 | 0.422 | +0.102 | 75% | 90% |

**United States**

| method | n | RMSE | MAE | bias | within x3 | within x10 |
|---|---|---|---|---|---|---|
| PAGER | 14 | 0.360 | 0.189 | +0.122 | 86% | 93% |
| PAGER + constant bias | 14 | 0.288 | 0.128 | +0.060 | 93% | 100% |
| ML only (no PAGER baseline) | 14 | 0.316 | 0.191 | +0.125 | 93% | 100% |
| PAGER + gradient boosting | 14 | 0.226 | 0.124 | +0.059 | 93% | 100% |
- **bootstrap GB minus PAGER (all exposed events)**: MAE diff -0.094 (95% CI -0.110 to -0.078); RMSE diff -0.201 (95% CI -0.238 to -0.163). Negative = gradient boosting better.
- **bootstrap GB minus PAGER (events with deaths)**: MAE diff -0.019 (95% CI -0.116 to +0.070); RMSE diff -0.033 (95% CI -0.165 to +0.101). Negative = gradient boosting better.

## B. Grouped 5-fold cross-validation (all years)


**all exposed events**

| method | n | RMSE | MAE | bias | within x3 | within x10 |
|---|---|---|---|---|---|---|
| PAGER | 5328 | 0.563 | 0.250 | +0.185 | 84% | 92% |
| PAGER + constant bias | 5328 | 0.508 | 0.200 | +0.119 | 86% | 93% |
| ML only (no PAGER baseline) | 5328 | 0.402 | 0.156 | -0.000 | 91% | 96% |
| PAGER + gradient boosting | 5328 | 0.367 | 0.139 | +0.002 | 92% | 97% |

**events with deaths**

| method | n | RMSE | MAE | bias | within x3 | within x10 |
|---|---|---|---|---|---|---|
| PAGER | 588 | 0.948 | 0.706 | +0.122 | 51% | 76% |
| PAGER + constant bias | 588 | 0.921 | 0.702 | -0.032 | 50% | 77% |
| ML only (no PAGER baseline) | 588 | 1.064 | 0.768 | -0.645 | 49% | 73% |
| PAGER + gradient boosting | 588 | 0.929 | 0.689 | -0.549 | 51% | 77% |

**events where PAGER expects >= 1 death**

| method | n | RMSE | MAE | bias | within x3 | within x10 |
|---|---|---|---|---|---|---|
| PAGER | 1213 | 1.147 | 0.922 | +0.777 | 32% | 65% |
| PAGER + constant bias | 1213 | 1.030 | 0.791 | +0.591 | 44% | 71% |
| ML only (no PAGER baseline) | 1213 | 0.792 | 0.489 | -0.064 | 68% | 84% |
| PAGER + gradient boosting | 1213 | 0.723 | 0.466 | +0.006 | 71% | 87% |

**United States**

| method | n | RMSE | MAE | bias | within x3 | within x10 |
|---|---|---|---|---|---|---|
| PAGER | 155 | 0.312 | 0.175 | +0.149 | 88% | 98% |
| PAGER + constant bias | 155 | 0.237 | 0.104 | +0.071 | 94% | 99% |
| ML only (no PAGER baseline) | 155 | 0.340 | 0.187 | +0.166 | 88% | 97% |
| PAGER + gradient boosting | 155 | 0.190 | 0.108 | +0.064 | 96% | 100% |

**United States, with deaths**

| method | n | RMSE | MAE | bias | within x3 | within x10 |
|---|---|---|---|---|---|---|
| PAGER | 12 | 0.381 | 0.352 | +0.025 | 92% | 100% |
| PAGER + constant bias | 12 | 0.363 | 0.316 | -0.122 | 92% | 100% |
| ML only (no PAGER baseline) | 12 | 0.459 | 0.350 | +0.073 | 83% | 92% |
| PAGER + gradient boosting | 12 | 0.403 | 0.317 | -0.249 | 83% | 100% |
- **bootstrap GB minus PAGER (all exposed events)**: MAE diff -0.111 (95% CI -0.121 to -0.101); RMSE diff -0.196 (95% CI -0.220 to -0.172). Negative = gradient boosting better.
- **bootstrap GB minus PAGER (events with deaths)**: MAE diff -0.017 (95% CI -0.082 to +0.043); RMSE diff -0.019 (95% CI -0.099 to +0.055). Negative = gradient boosting better.
- **bootstrap GB minus PAGER (United States)**: MAE diff -0.066 (95% CI -0.093 to -0.041); RMSE diff -0.122 (95% CI -0.165 to -0.073). Negative = gradient boosting better.
- **Total deaths**: observed 695,513; PAGER 961,275; GB 247,164

## Uncertainty ranges (nominal 80%)

- Gradient-boosting empirical ranges (out-of-fold): cover 96% of events overall, 89% where >=1 death is expected.
- PAGER's lognormal range (G = 1): covers 86% overall, 44% where >=1 death is expected.

## Injuries per death

- {"n": 329, "median_ratio": 6.224066390041494, "geo_mean_ratio": 6.369494508969348, "ln_sigma": 1.5447697267556126, "p10": 1.0, "p90": 40.05, "n_us": 4, "us_median_ratio": 14.59090909090909, "criteria": "events with >=3 shaking deaths and a recorded, positive injury count"}

## Permutation importance

- log_pager: +0.3133 +/- 0.0097
- mag: +0.0097 +/- 0.0028
- depth_km: +0.0081 +/- 0.0029
- log_e7: +0.0037 +/- 0.0004
- log_e9: +0.0009 +/- 0.0003
- frac_high: +0.0007 +/- 0.0006
- log_e8: -0.0006 +/- 0.0007
- log_total: -0.0013 +/- 0.0004
- log_e5: -0.0024 +/- 0.0008
- log_e6: -0.0027 +/- 0.0013
