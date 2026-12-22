# Gradient-boosting casualty model

`train_gb.py` trains and validates a gradient-boosting model that corrects the USGS PAGER death estimate, and exports it
to `public/data/gb_model.json`. The website evaluates the exported trees in the browser (`src/science/gb.ts`), so GitHub Pages
needs no server.

## Run
```
pip install -r ml/requirements.txt
python ml/train_gb.py          # about 3 minutes; --quick for a 10-second smoke test
npm test                       # includes tests/gb_parity.test.ts: browser evaluator == scikit-learn
```
Outputs: `public/data/gb_model.json` (the model), `ml/outputs/REPORT.md` and `metrics.json` (every validation number),
`validation.png`, `errors.png` (figures for slides/poster), `tests/fixtures/gb_parity.json` (test fixture).
Everything is seeded; re-running reproduces the same model.

## Data (public domain, USGS) - included in `ml/data/`
* `expocat.xlsx` - PAGER ExpoCat: 5,646 earthquakes 1960-2007 with population exposed at each MMI, country, magnitude, depth, reported shaking deaths and injuries.
* `fatality.xml` - PAGER's country-specific fatality-model parameters.
Both from https://github.com/usgs/pager (`losspager/data/`). See Jaiswal & Wald (2010, 2013) and Allen et al. (2009, PAGER-CAT).

## Model
`log10(1 + deaths) = log10(1 + PAGER deaths) + f(features)`; f = scikit-learn `GradientBoostingRegressor` (squared error, subsample 0.7).
Features: magnitude, depth, log population at MMI V..IX+, total exposed, share at MMI >= VII, and PAGER's own log estimate.

## Validation design (nothing is tuned on test data)
* A. Out-of-time: train < 2000, test 2000-2007. Hyper-parameters chosen only by grouped CV *inside* the training years.
* B. Grouped 5-fold CV over all events (groups = country x year so aftershock sequences stay together).
* Baselines: PAGER; PAGER + one constant bias shift; the same boosted model without the PAGER input ("ML only").
* Paired bootstrap 95% CIs for the difference in error; subsets: all events, events with deaths, events where PAGER expects >= 1 death, United States.
* Interval coverage (nominal 80%) for the model's empirical ranges and for PAGER's own lognormal ranges.

## Known limitations (also shown in the app)
Zero-inflated, heavy-tailed target; events without a recorded toll are treated as zero; few US deaths (12 events);
PAGER was fitted on these same events (favors PAGER); the model predicts a typical (median-type) toll, not the mean;
injuries are not modelled (ExpoCat's injury counts are incomplete); training exposure is global gridded population while the app uses Census block groups.
**Extension for a stronger test:** add 2008-2020 events from the ShakeMap Atlas V4 / AtlasCat (https://doi.org/10.5066/P98ATOGZ) as a truly independent test set.
