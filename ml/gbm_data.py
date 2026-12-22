"""
Data preparation shared by training and tests.

Source (public domain, U.S. Geological Survey) - https://github.com/usgs/pager  (losspager/data/)
  expocat.xlsx   PAGER "ExpoCat": 5,646 earthquakes 1960-2007 with population exposed at each MMI,
                 reported shaking deaths / injuries, country, magnitude, depth.
  fatality.xml   PAGER's country-specific fatality-model parameters (theta, beta).

The feature definitions below MUST stay identical to src/science/gb.ts (a parity test enforces it).
"""
from __future__ import annotations
import re
from pathlib import Path
import numpy as np
import pandas as pd
from scipy.special import ndtr  # standard normal CDF

DATA = Path(__file__).parent / "data"
MMI_BINS = [5, 6, 7, 8, 9]                      # PAGER models MMI V-IX; X is folded into IX ("MMI9+")
EXPO_COLS = ["MMI5", "MMI6", "MMI7", "MMI8", "MMI9+"]
FEATURES = ["mag", "depth_km", "log_e5", "log_e6", "log_e7", "log_e8", "log_e9",
            "log_total", "frac_high", "log_pager"]
DEPTH_IMPUTE = 15.0                              # km, used when depth is missing


# ---------------------------------------------------------------- PAGER fatality model
def load_country_params(path: Path = DATA / "fatality.xml") -> dict[str, tuple[float, float]]:
    """ccode -> (theta, beta) for PAGER's lognormal fatality-rate model."""
    txt = path.read_text()
    out = {}
    for m in re.finditer(r"<model ([^>]*)/>", txt):
        a = dict(re.findall(r'(\w+)="([^"]*)"', m.group(1)))
        out[a["ccode"]] = (float(a["theta"]), float(a["beta"]))
    return out


def fatality_rate(mmi: np.ndarray | float, theta: np.ndarray | float, beta: np.ndarray | float):
    return ndtr(np.log(np.asarray(mmi, dtype=float) / theta) / beta)


def pager_deaths(expo: np.ndarray, theta: np.ndarray, beta: np.ndarray) -> np.ndarray:
    """expo: (n,5) people at MMI 5..9+; theta/beta: (n,). Expected deaths, exactly PAGER's empirical model."""
    rates = np.stack([fatality_rate(b, theta, beta) for b in MMI_BINS], axis=1)
    return (expo * rates).sum(axis=1)


# ---------------------------------------------------------------- features
def make_features(expo: np.ndarray, mag: np.ndarray, depth: np.ndarray, pager: np.ndarray) -> pd.DataFrame:
    expo = np.asarray(expo, dtype=float)
    total = expo.sum(axis=1)
    high = expo[:, 2:].sum(axis=1)
    df = pd.DataFrame({
        "mag": np.asarray(mag, dtype=float),
        "depth_km": np.clip(np.where(np.isnan(depth), DEPTH_IMPUTE, depth), 0.0, 100.0),
    })
    for i, b in enumerate(MMI_BINS):
        df[f"log_e{b}"] = np.log10(1.0 + expo[:, i])
    df["log_total"] = np.log10(1.0 + total)
    df["frac_high"] = np.where(total > 0, high / np.where(total > 0, total, 1.0), 0.0)
    df["log_pager"] = np.log10(1.0 + np.asarray(pager, dtype=float))
    return df[FEATURES]


def load_expocat(path: Path = DATA / "expocat.xlsx", params_path: Path = DATA / "fatality.xml") -> pd.DataFrame:
    """Clean ExpoCat into one row per usable event with PAGER baseline, features and targets."""
    raw = pd.read_excel(path, converters={"EventID": str, "CountryCode": str})  # "NA" (Namibia) must not become NaN
    raw["Time"] = pd.to_datetime(raw["Time"])
    raw["CountryCode"] = raw["CountryCode"].fillna("UK").replace({"": "UK", "nan": "UK"})  # blank = unknown
    params = load_country_params(params_path)
    # Unknown country code ("UK") -> average of the countries that have their own fitted model
    own = [v for k, v in params.items() if k in set(raw["CountryCode"])]
    fallback = (float(np.mean([p[0] for p in own])), float(np.mean([p[1] for p in own])))
    theta = raw["CountryCode"].map(lambda c: params.get(c, fallback)[0]).to_numpy(float)
    beta = raw["CountryCode"].map(lambda c: params.get(c, fallback)[1]).to_numpy(float)

    expo = raw[EXPO_COLS].to_numpy(float)
    pager = pager_deaths(expo, theta, beta)

    # Targets. A blank ShakingDeaths means no shaking deaths were recorded (zero), EXCEPT when TotalDeaths
    # is positive and the shaking/secondary split is unknown (tsunami, fire...): those rows are excluded.
    shaking = raw["ShakingDeaths"]
    unknown_split = shaking.isna() & (raw["TotalDeaths"].fillna(0) > 0)
    deaths = shaking.fillna(0.0).to_numpy(float)

    df = pd.DataFrame({
        "event_id": raw["EventID"], "name": raw["Name"], "time": raw["Time"], "year": raw["Time"].dt.year,
        "lat": raw["Lat"], "lon": raw["Lon"], "country": raw["CountryCode"],
        "deaths": deaths, "injured": raw["Injured"], "usable": ~unknown_split.to_numpy(),
        "pager": pager, "theta": theta, "beta": beta,
    })
    feats = make_features(expo, raw["Magnitude"].to_numpy(float), raw["Depth"].to_numpy(float), pager)
    for i, c in enumerate(EXPO_COLS):
        df[c] = expo[:, i]
    df = pd.concat([df, feats], axis=1)
    df["y"] = np.log10(1.0 + df["deaths"])                 # log10(1 + deaths)
    df["resid"] = df["y"] - df["log_pager"]                # what the boosted model learns
    df["exposed"] = expo.sum(axis=1) > 0
    return df[df["usable"]].reset_index(drop=True)
