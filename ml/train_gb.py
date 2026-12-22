"""
Train, validate and export the gradient-boosting casualty model.

    python train_gb.py            # full run (about 1-3 minutes)
    python train_gb.py --quick    # tiny hyper-parameter grid, for smoke tests

WHAT IS LEARNED
  The model is a *residual* gradient-boosting regressor (scikit-learn GradientBoostingRegressor):

      log10(1 + deaths)  =  log10(1 + PAGER_deaths)  +  f(features)

  PAGER's physics-based expectation (country-specific lognormal fatality rates applied to the population
  exposed at each shaking level) is the starting point; boosted decision trees learn where PAGER is
  systematically too high or too low (e.g. as a function of magnitude, depth, how exposure is spread across
  intensities, and how large the exposed population is).

HOW IT IS VALIDATED (nothing is tuned on the test data)
  A. Out-of-time test: train on 1960-1999 events, test on 2000-2007 events.
     Hyper-parameters are chosen ONLY by grouped cross-validation inside the 1960-1999 training period.
  B. Grouped 5-fold cross-validation over all events (groups = country x year, so aftershock sequences are
     never split between train and test), giving out-of-fold predictions for every event.
  Compared against: (1) PAGER itself, (2) PAGER + one constant bias correction, (3) the same boosted
  model WITHOUT the PAGER baseline (pure machine learning). Paired bootstrap confidence intervals are given
  for the differences.

  Caveat (also stated in the app): PAGER's own parameters were fitted to these same events, so the comparison
  is, if anything, tilted in PAGER's favour.
"""
from __future__ import annotations
import argparse, itertools, json, sys, time
from pathlib import Path
import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.inspection import permutation_importance
from sklearn.model_selection import GroupKFold

sys.path.insert(0, str(Path(__file__).parent))
import gbm_data as G

ROOT = Path(__file__).parent
OUT = ROOT / "outputs"
SEED = 20261220
TEST_FROM_YEAR = 2000
Z90 = 1.2815515655446004


# ------------------------------------------------------------------ metrics
def metrics(y, yhat):
    e = yhat - y
    ad = np.abs(e)
    return {
        "n": int(len(y)),
        "rmse": float(np.sqrt(np.mean(e ** 2))),
        "mae": float(np.mean(ad)),
        "bias": float(np.mean(e)),
        "spearman": float(spearmanr(y, yhat).statistic) if len(y) > 2 and np.std(yhat) > 0 else float("nan"),
        "within_x3": float(np.mean(ad < 0.5)),      # within a factor of ~3 in (1 + deaths)
        "within_x10": float(np.mean(ad < 1.0)),     # within an order of magnitude
    }


def paired_bootstrap(y, a, b, B=2000, seed=SEED):
    """95% CI for metric(a) - metric(b) (negative = a better), resampling events."""
    rng = np.random.default_rng(seed)
    n = len(y)
    d_mae, d_rmse = [], []
    for _ in range(B):
        i = rng.integers(0, n, n)
        ea, eb = a[i] - y[i], b[i] - y[i]
        d_mae.append(np.mean(np.abs(ea)) - np.mean(np.abs(eb)))
        d_rmse.append(np.sqrt(np.mean(ea ** 2)) - np.sqrt(np.mean(eb ** 2)))
    q = lambda v: [float(np.percentile(v, 2.5)), float(np.percentile(v, 97.5))]
    return {"mae_diff": float(np.mean(np.abs(a - y)) - np.mean(np.abs(b - y))), "mae_diff_ci95": q(d_mae),
            "rmse_diff": float(np.sqrt(np.mean((a - y) ** 2)) - np.sqrt(np.mean((b - y) ** 2))), "rmse_diff_ci95": q(d_rmse)}


# ------------------------------------------------------------------ model helpers
def new_model(p, seed=SEED):
    return GradientBoostingRegressor(loss="squared_error", n_estimators=p["n_estimators"], learning_rate=p["learning_rate"],
                                     max_depth=p["max_depth"], min_samples_leaf=p["min_samples_leaf"], subsample=0.7,
                                     random_state=seed)


def fit_predict(train, test, p, residual=True, feats=None):
    feats = feats or G.FEATURES
    if residual:
        m = new_model(p).fit(train[feats], train["resid"])
        return np.clip(test["log_pager"].to_numpy() + m.predict(test[feats]), 0, None), m
    m = new_model(p).fit(train[[f for f in feats if f != "log_pager"]], train["y"])
    return np.clip(m.predict(test[[f for f in feats if f != "log_pager"]]), 0, None), m


def grouped_oof(df, p, residual=True, k=5):
    oof = np.zeros(len(df))
    for tr, te in GroupKFold(n_splits=k).split(df, groups=df["grp"]):
        oof[te], _ = fit_predict(df.iloc[tr], df.iloc[te], p, residual)
    return oof


GRID = {"n_estimators": [150, 300, 500], "learning_rate": [0.02, 0.05], "max_depth": [2, 3, 4], "min_samples_leaf": [20, 60]}
GRID_QUICK = {"n_estimators": [100], "learning_rate": [0.05], "max_depth": [3], "min_samples_leaf": [30]}


def search(train, grid):
    rows = []
    for vals in itertools.product(*grid.values()):
        p = dict(zip(grid.keys(), vals))
        oof = grouped_oof(train, p)
        rows.append({**p, "cv_rmse": float(np.sqrt(np.mean((oof - train["y"]) ** 2))), "cv_mae": float(np.mean(np.abs(oof - train["y"])))})
        print(f"  {p}  cv_rmse={rows[-1]['cv_rmse']:.4f}")
    best = min(rows, key=lambda r: r["cv_rmse"])
    return {k: best[k] for k in grid}, rows


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true")
    ap.add_argument("--out", default=str(ROOT.parent / "public" / "data" / "gb_model.json"))
    ap.add_argument("--fixture", default=str(ROOT.parent / "tests" / "fixtures" / "gb_parity.json"))
    args = ap.parse_args()
    t0 = time.time()
    OUT.mkdir(exist_ok=True)

    all_ev = G.load_expocat()
    df = all_ev[all_ev["exposed"]].reset_index(drop=True)          # events where >=1 person was at MMI >= V
    df["grp"] = df["country"].astype(str) + "_" + df["year"].astype(str)
    print(f"{len(all_ev)} usable events; {len(df)} with population at MMI >= V; {(df['deaths'] > 0).sum()} with deaths")

    train, test = df[df["year"] < TEST_FROM_YEAR].reset_index(drop=True), df[df["year"] >= TEST_FROM_YEAR].reset_index(drop=True)
    print(f"A. out-of-time split: train {len(train)} events (<{TEST_FROM_YEAR}), test {len(test)} events (>={TEST_FROM_YEAR})")

    print("hyper-parameter search (grouped 5-fold CV inside the training period only):")
    best, grid_rows = search(train, GRID_QUICK if args.quick else GRID)
    print("chosen:", best)

    bias_shift = float(train["resid"].mean())
    report = {"hyperparameters": best, "grid": grid_rows, "test_from_year": TEST_FROM_YEAR}

    # ---------------- A. out-of-time
    y = test["y"].to_numpy()
    pred_gb, model_A = fit_predict(train, test, best)
    pred_pager = test["log_pager"].to_numpy()
    pred_cal = np.clip(pred_pager + bias_shift, 0, None)
    pred_ml, _ = fit_predict(train, test, best, residual=False)
    methods = {"PAGER": pred_pager, "PAGER + constant bias": pred_cal, "ML only (no PAGER baseline)": pred_ml, "PAGER + gradient boosting": pred_gb}
    subsets = {"all exposed events": np.ones(len(test), bool), "events with deaths": test["deaths"].to_numpy() > 0,
               "events where PAGER expects >= 1 death": test["pager"].to_numpy() >= 1, "United States": (test["country"] == "US").to_numpy()}
    A = {}
    for sname, mask in subsets.items():
        A[sname] = {mn: metrics(y[mask], mp[mask]) for mn, mp in methods.items()}
    A["bootstrap GB minus PAGER (all exposed events)"] = paired_bootstrap(y, pred_gb, pred_pager)
    A["bootstrap GB minus PAGER (events with deaths)"] = paired_bootstrap(y[subsets["events with deaths"]], pred_gb[subsets["events with deaths"]], pred_pager[subsets["events with deaths"]])
    report["A_out_of_time"] = A

    # ---------------- B. grouped CV over all events
    yy = df["y"].to_numpy()
    oof_gb = grouped_oof(df, best)
    oof_pager = df["log_pager"].to_numpy()
    oof_ml = grouped_oof(df, best, residual=False)
    oof_cal = np.clip(oof_pager + float(df["resid"].mean()), 0, None)
    meth_B = {"PAGER": oof_pager, "PAGER + constant bias": oof_cal, "ML only (no PAGER baseline)": oof_ml, "PAGER + gradient boosting": oof_gb}
    subs_B = {"all exposed events": np.ones(len(df), bool), "events with deaths": df["deaths"].to_numpy() > 0,
              "events where PAGER expects >= 1 death": df["pager"].to_numpy() >= 1, "United States": (df["country"] == "US").to_numpy(),
              "United States, with deaths": ((df["country"] == "US") & (df["deaths"] > 0)).to_numpy()}
    B = {sn: {mn: metrics(yy[m], mp[m]) for mn, mp in meth_B.items()} for sn, m in subs_B.items()}
    B["bootstrap GB minus PAGER (all exposed events)"] = paired_bootstrap(yy, oof_gb, oof_pager)
    B["bootstrap GB minus PAGER (events with deaths)"] = paired_bootstrap(yy[subs_B["events with deaths"]], oof_gb[subs_B["events with deaths"]], oof_pager[subs_B["events with deaths"]])
    B["bootstrap GB minus PAGER (United States)"] = paired_bootstrap(yy[subs_B["United States"]], oof_gb[subs_B["United States"]], oof_pager[subs_B["United States"]])
    # totals (mean-type check): sum of predicted vs observed deaths
    tot = lambda yl: float(np.sum(10 ** yl - 1))
    B["total_deaths_check"] = {"observed": float(df["deaths"].sum()), "PAGER": float(df["pager"].sum()), "GB (out-of-fold)": tot(oof_gb)}
    report["B_grouped_cv"] = B

    # ---------------- uncertainty: out-of-fold error quantiles by predicted size (GB), and PAGER range coverage
    edges = [0.0, 0.05, 0.3, 1.0, 2.0, 99.0]
    bins = []
    for lo, hi in zip(edges[:-1], edges[1:]):
        m = (oof_gb >= lo) & (oof_gb < hi)
        e = yy[m] - oof_gb[m]
        bins.append({"pred_lo": lo, "pred_hi": hi, "n": int(m.sum()), "q10": float(np.percentile(e, 10)), "q90": float(np.percentile(e, 90))})
    # Coverage is judged on whole people: an interval [lo, hi] (deaths) contains an observed toll d when
    # floor(lo) <= d <= ceil(hi). (Otherwise a true toll of 0 would be "outside" a PAGER range of 0.006-0.6.)
    deaths_obs = df["deaths"].to_numpy()
    from_log = lambda v: np.maximum(0.0, 10 ** v - 1)
    inside = np.zeros(len(df), bool)
    for lo, hi, b in zip(edges[:-1], edges[1:], bins):
        m = (oof_gb >= lo) & (oof_gb < hi)
        lo_d, hi_d = from_log(np.clip(oof_gb[m] + b["q10"], 0, None)), from_log(oof_gb[m] + b["q90"])
        inside[m] = (deaths_obs[m] >= np.floor(lo_d)) & (deaths_obs[m] <= np.ceil(hi_d))
    pe = np.maximum(df["pager"].to_numpy(), 0) + 1e-5
    p_in = (deaths_obs >= np.floor(pe * np.exp(-Z90 * 1.0))) & (deaths_obs <= np.ceil(pe * np.exp(Z90 * 1.0)))
    big = df["pager"].to_numpy() >= 1
    report["intervals"] = {"nominal": 0.80, "gb_empirical_bins": bins, "gb_coverage_all": float(inside.mean()), "gb_coverage_pager_ge_1": float(inside[big].mean()),
                           "pager_G1_coverage_all": float(p_in.mean()), "pager_G1_coverage_pager_ge_1": float(p_in[big].mean())}

    # ---------------- importance (out-of-time model, test period)
    pi = permutation_importance(model_A, test[G.FEATURES], test["resid"], n_repeats=20, random_state=SEED, scoring="neg_root_mean_squared_error")
    imp = sorted(zip(G.FEATURES, pi.importances_mean, pi.importances_std), key=lambda t: -t[1])
    report["permutation_importance_rmse_increase"] = [{"feature": f, "mean": float(m), "std": float(s)} for f, m, s in imp]

    # ---------------- injuries per death (replaces the fixed 35 used earlier)
    inj = all_ev[(all_ev["deaths"] >= 3) & all_ev["injured"].notna() & (all_ev["injured"] > 0)]
    ratio = (inj["injured"] / inj["deaths"]).to_numpy()
    lr = np.log(ratio)
    us = inj[inj["country"] == "US"]
    report["injuries"] = {"n": int(len(inj)), "median_ratio": float(np.median(ratio)), "geo_mean_ratio": float(np.exp(lr.mean())),
                          "ln_sigma": float(lr.std(ddof=1)), "p10": float(np.percentile(ratio, 10)), "p90": float(np.percentile(ratio, 90)),
                          "n_us": int(len(us)), "us_median_ratio": float(np.median(us["injured"] / us["deaths"])) if len(us) else None,
                          "criteria": "events with >=3 shaking deaths and a recorded, positive injury count"}

    # ---------------- final model on ALL exposed events
    final = new_model(best).fit(df[G.FEATURES], df["resid"])
    export(final, df, report, best, args.out, args.fixture)
    report["runtime_s"] = round(time.time() - t0, 1)
    (OUT / "metrics.json").write_text(json.dumps(report, indent=2))
    make_plots(test, y, pred_pager, pred_gb, imp, df, yy, oof_pager, oof_gb)
    write_report(report, len(all_ev), len(df))
    print(f"done in {time.time() - t0:.0f}s -> {args.out}")


# ------------------------------------------------------------------ export (pure-JSON trees, evaluated in the browser)
def tree_dict(est):
    t = est.tree_
    return {"l": t.children_left.tolist(), "r": t.children_right.tolist(), "f": t.feature.tolist(),
            "t": [float(x) for x in t.threshold], "v": [float(x) for x in t.value[:, 0, 0]]}


def raw_predict(model_json, X):
    """Re-implementation of the browser evaluator (float32 comparison like scikit-learn)."""
    out = np.full(len(X), model_json["init"], dtype=float)
    X32 = X.astype(np.float32)
    for tr in model_json["trees"]:
        node = np.zeros(len(X), dtype=int)
        l, r, f, th, v = (np.array(tr[k]) for k in ("l", "r", "f", "t", "v"))
        while True:
            leaf = l[node] == -1
            if leaf.all():
                break
            go_left = X32[np.arange(len(X)), np.where(leaf, 0, f[node])] <= th[node]
            node = np.where(leaf, node, np.where(go_left, l[node], r[node]))
        out += model_json["learning_rate"] * v[node]
    return out


def export(model, df, report, best, out_path, fixture_path):
    init = float(np.ravel(model.init_.constant_)[0])
    mj = {"format": "seismic-simulator-gbm-v1", "features": G.FEATURES, "init": init, "learning_rate": float(model.learning_rate),
          "n_trees": int(model.n_estimators_), "trees": [tree_dict(e) for e in model.estimators_[:, 0]]}
    # exactness check: our evaluator must reproduce scikit-learn to ~1e-12
    sample = df[G.FEATURES].to_numpy()[:500]
    diff = np.max(np.abs(raw_predict(mj, sample) - model.predict(df[G.FEATURES].iloc[:500])))
    assert diff < 1e-9, f"export mismatch {diff}"
    A, B = report["A_out_of_time"], report["B_grouped_cv"]
    mj.update({
        "target": "log10(1+deaths) - log10(1+PAGER deaths)", "impute": {"depth_km": G.DEPTH_IMPUTE},
        "intervals": report["intervals"]["gb_empirical_bins"],
        "injuries": report["injuries"],
        "training": {"source": "USGS PAGER ExpoCat (public domain), usgs/pager losspager/data/expocat.xlsx", "events_used": int(len(df)),
                     "events_with_deaths": int((df["deaths"] > 0).sum()), "years": [int(df["year"].min()), int(df["year"].max())],
                     "hyperparameters": best, "feature_note": "population exposed at MMI V..IX+, magnitude, depth, PAGER expectation"},
        "validation": {
            "out_of_time_test_years": [report["test_from_year"], int(df["year"].max())],
            "out_of_time": {k: A["all exposed events"][k] for k in ("PAGER", "PAGER + gradient boosting")},
            "out_of_time_deadly": {k: A["events with deaths"][k] for k in ("PAGER", "PAGER + gradient boosting")},
            "grouped_cv": {k: B["all exposed events"][k] for k in ("PAGER", "PAGER + gradient boosting")},
            "grouped_cv_deadly": {k: B["events with deaths"][k] for k in ("PAGER", "PAGER + gradient boosting")},
            "grouped_cv_us": {k: B["United States"][k] for k in ("PAGER", "PAGER + gradient boosting")},
            "bootstrap_all": B["bootstrap GB minus PAGER (all exposed events)"], "bootstrap_deadly": B["bootstrap GB minus PAGER (events with deaths)"],
            "interval_coverage": {k: report["intervals"][k] for k in ("nominal", "gb_coverage_all", "pager_G1_coverage_all", "gb_coverage_pager_ge_1", "pager_G1_coverage_pager_ge_1")},
        },
    })
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    Path(out_path).write_text(json.dumps(mj, separators=(",", ":")))
    print(f"exported {mj['n_trees']} trees, {Path(out_path).stat().st_size / 1024:.0f} KB; evaluator-vs-sklearn max diff {diff:.2e}")

    # parity fixture for the TypeScript test: feature rows (real + extreme) and the Python predictions
    rng = np.random.default_rng(SEED)
    real = df[G.FEATURES].sample(60, random_state=SEED).to_numpy()
    lo, hi = df[G.FEATURES].min().to_numpy(), df[G.FEATURES].max().to_numpy()
    synth = lo + rng.random((40, len(lo))) * (hi - lo)
    X = np.vstack([real, synth, np.zeros((1, len(lo))), hi[None, :] * 3])
    pred = model.predict(pd.DataFrame(X, columns=G.FEATURES))
    Path(fixture_path).parent.mkdir(parents=True, exist_ok=True)
    Path(fixture_path).write_text(json.dumps({"features": G.FEATURES, "X": X.tolist(), "pred_resid": pred.tolist()}))


# ------------------------------------------------------------------ plots & report
def make_plots(test, y, p_pager, p_gb, imp, df, yy, oof_pager, oof_gb):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(1, 3, figsize=(16, 5))
    for a, (name, p) in zip(ax[:2], [("PAGER (current model)", p_pager), ("PAGER + gradient boosting", p_gb)]):
        a.scatter(10 ** y - 1 + 0.3, 10 ** p - 1 + 0.3, s=10, alpha=0.35, c="#e63946" if "boost" in name else "#475569")
        lim = [0.2, 3e5]
        a.plot(lim, lim, "k--", lw=1); a.set_xscale("log"); a.set_yscale("log"); a.set_xlim(lim); a.set_ylim(lim)
        a.set_xlabel("Observed shaking deaths (+0.3)"); a.set_ylabel("Predicted deaths (+0.3)")
        a.set_title(f"{name}\nout-of-time test, 2000-2007 (n={len(y)})")
    names, vals = [f for f, _, _ in imp], [m for _, m, _ in imp]
    ax[2].barh(names[::-1], vals[::-1], color="#e63946"); ax[2].set_title("Permutation importance\n(increase in RMSE when shuffled)")
    plt.tight_layout(); plt.savefig(OUT / "validation.png", dpi=140); plt.close()

    fig, a = plt.subplots(figsize=(6.5, 5))
    for name, p, c in [("PAGER", oof_pager, "#475569"), ("PAGER + GB", oof_gb, "#e63946")]:
        m = yy > 0
        a.hist(p[m] - yy[m], bins=np.linspace(-3, 3, 61), alpha=0.55, label=name, color=c)
    a.axvline(0, color="k", lw=1); a.set_xlabel("log10(1+predicted) - log10(1+observed), events with deaths"); a.set_ylabel("events")
    a.legend(); a.set_title("Grouped cross-validation errors"); plt.tight_layout(); plt.savefig(OUT / "errors.png", dpi=140); plt.close()


def write_report(r, n_all, n_exp):
    f = lambda m: f"| {m['n']} | {m['rmse']:.3f} | {m['mae']:.3f} | {m['bias']:+.3f} | {m['within_x3']*100:.0f}% | {m['within_x10']*100:.0f}% |"
    lines = ["# Gradient-boosting casualty model: validation report (auto-generated)\n",
             f"Data: USGS PAGER ExpoCat, {n_all} usable earthquakes, {n_exp} with people at MMI >= V. Errors are in log10(1 + deaths) units "
             "(0.5 = factor ~3, 1.0 = factor 10). Hyper-parameters: " + json.dumps(r["hyperparameters"]) + "\n"]
    for key, title in [("A_out_of_time", f"A. Out-of-time test (train <{r['test_from_year']}, test >= {r['test_from_year']})"), ("B_grouped_cv", "B. Grouped 5-fold cross-validation (all years)")]:
        lines.append(f"## {title}\n")
        for sname, block in r[key].items():
            if sname.startswith("bootstrap"):
                lines.append(f"- **{sname}**: MAE diff {block['mae_diff']:+.3f} (95% CI {block['mae_diff_ci95'][0]:+.3f} to {block['mae_diff_ci95'][1]:+.3f}); "
                             f"RMSE diff {block['rmse_diff']:+.3f} (95% CI {block['rmse_diff_ci95'][0]:+.3f} to {block['rmse_diff_ci95'][1]:+.3f}). Negative = gradient boosting better.")
            elif sname == "total_deaths_check":
                lines.append(f"- **Total deaths**: observed {block['observed']:,.0f}; PAGER {block['PAGER']:,.0f}; GB {block['GB (out-of-fold)']:,.0f}")
            else:
                lines += [f"\n**{sname}**\n", "| method | n | RMSE | MAE | bias | within x3 | within x10 |", "|---|---|---|---|---|---|---|"]
                lines += [f"| {mn} {f(m)}" for mn, m in block.items()]
        lines.append("")
    i = r["intervals"]
    lines += ["## Uncertainty ranges (nominal 80%)\n", f"- Gradient-boosting empirical ranges (out-of-fold): cover {i['gb_coverage_all']*100:.0f}% of events overall, {i['gb_coverage_pager_ge_1']*100:.0f}% where >=1 death is expected.",
              f"- PAGER's lognormal range (G = 1): covers {i['pager_G1_coverage_all']*100:.0f}% overall, {i['pager_G1_coverage_pager_ge_1']*100:.0f}% where >=1 death is expected.\n",
              "## Injuries per death\n", f"- {json.dumps(r['injuries'])}\n", "## Permutation importance\n"]
    lines += [f"- {d['feature']}: {d['mean']:+.4f} +/- {d['std']:.4f}" for d in r["permutation_importance_rmse_increase"]]
    (OUT / "REPORT.md").write_text("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
