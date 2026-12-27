# Relationship graph, ML explainability and model operations

Three related areas. All of them are **heuristics and monitoring aids, not proof**. All ML figures from the bundled data are synthetic and say nothing about real-world accuracy.

## 1. Relationship graph (investigation tool)

- `GET /relationships/graph` (admin, audited `relationships.graph_view`): exactly one of `transactionId`, `userId`, `nodeId` (expand), plus `depth` (1–2) and filters `types`, `relTypes`, `minRisk`, `from`, `to`, `caseStatus` (open|closed|none). Filters are applied server-side; seeds are never filtered out; `hidden` counts say what was filtered.
- `GET /relationships/node?id=` (admin, audited `relationships.node_view`): details, evidence and caveats for one node.
- Node types: account `u`, transaction `t`, case `k`, IP `i:`, device `d:`, merchant `m:`. Responses never contain emails or raw device IDs (devices are masked).
- Edge `standing`: `confirmed` (analyst verdict confirmed_fraud on an alert, or a case outcome), `near_confirmed`, `suspected`, `lead`, `fact`. Only analyst decisions produce `confirmed`; a shared IP or device is a **lead** and is never treated as conclusive.
- Hubs (more than `config.relationships.commonMaxAccounts` accounts), private IPs and popular merchants (more than 4 accounts) are shown but not expanded. Graph size is capped (150 nodes) and `truncated` is reported.
- UI: pan/zoom/fit, keyboard selection (Enter) and expand (E), filters, node details with evidence, table view, create a case from the selection or add it to an open case.

## 2. ML reliability and explanations

- **One feature path.** Training and serving both call `engineer_features`; `pipeline_fingerprint` parity is checked. `ml_service/schemas/predict_contract.json` (generated: `python -m utils.feature_contract --write`) is the single contract; `backend/models/mlContract.json` is a copy and a test fails if they differ.
- **Compatibility checks.** Loading a model version verifies its feature columns, scaler and model against the contract and validates the calibrator (finite, within [0,1], monotone, non-degenerate). A version that fails refuses activation and the incumbent keeps serving. Promotion has a hard `calibrator_valid` gate; training aborts on an invalid calibrator.
- **Input handling.** Backend (`models/mlPayload.js`): invalid *required* inputs (amount, category, location, card type) fail as `invalid_input` without calling the ML service; optional missing/non-finite values are defaulted, out-of-range values clamped, unknown enum → `unknown`, unknown keys dropped. Every repair is recorded in `ml_feature_quality.payload_repairs`. The ML service itself rejects unknown/non-finite fields (422, values not echoed) and flags `out_of_training_range`. Hour and weekday use **UTC**.
- **Cross-language golden test.** `backend/tests/fixtures/featureParity.json` pins Node payloads and is also asserted by `ml_service/tests/test_ml_reliability.py`.
- **Explanations.** SHAP is deterministic (seeded, locked) and explains the **raw** model output, not the calibrated probability; the `/predict` response carries a structured `explanation` (additivity check, shown share, caveat). `explanationService.structuredExplanation` states who decided: ML model, hard-rule override, rule-engine fallback, calibration floor, plus network-watch. Attributions are described as what the model weighed, never as cause or proof. `GET /alerts/:id/explanation` returns `details` for every decision.
- **Evaluation.** Existing protocol: fit on train, select and calibrate on validation, test scored once; chronological splits with episode purge and user holdout. Tests assert that scrambling test labels cannot change selection or calibration. Registry versions are labelled synthetic.

## 3. Model performance and health

- **Immediate vs delayed.** `GET /admin/model-performance` returns `immediate` (volume, ML vs fallback vs hard-rule share, risk mix; no labels) separately from `delayed` ground-truth metrics (precision, recall estimate, false-positive rate estimate, PR-AUC, calibration). Each metric has an `availability` entry; below the floor (default 20 reviewed, calibration 30) the UI shows "Not enough labels yet" instead of a number.
- **Filters.** `from`/`to` (replaces `days`), `version`, `category`, `risk_level`, `card_type`.
- **Persistent history.** Every monitoring run appends rows to `model_performance_history` (versions × 7d/30d/90d, plus category and risk-band for 30d). Metrics lacking labels are stored as NULL. Rows are append-only; `GET /model-monitoring/performance-history`. Stored in the backend database, so it survives restarts of the backend and the ML service (the ML service additionally persists its own monitor store).
- **Alerts (configurable in Health & drift → Alert thresholds).** Feature/score drift, missing inputs, quality decline, **p95 latency**, **inference failure rate (rule-engine fallback)**, **review backlog (>24h)**, **precision floor** (fires only when the whole 95% interval is below the floor and labels suffice). Each type can be switched off; switching off clears open alerts at the next run. Operational alerts use inference outcomes only.
- **Comparison.** `GET /model-monitoring/comparison`: shadow challenger judged on the same transactions against analyst verdicts; agreement between models is shown but explicitly not evidence of accuracy.

### Limits
- Verdicts exist only for alerted transactions, so precision/calibration describe *flagged* cases; recall uses customer disputes and is an estimate.
- Recent windows are under-labelled; history rows reflect labels known at that run.
- Graph and explanation outputs are investigative aids; shared infrastructure and model attributions are not proof of fraud.
