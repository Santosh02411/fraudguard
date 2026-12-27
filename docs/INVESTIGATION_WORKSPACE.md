# Investigation workspace and transaction intelligence

Admin-only (investigator) features. Backend: `services/workspaceService.js`, `routes/workspace.js`. Frontend: `pages/QueuePage`, `pages/TransactionIntelligencePage`, `pages/TransactionComparePage`, `components/workspace/*`; the investigator Dashboard is `InvestigationDashboard` (regular users keep the account dashboard).

## Investigation queue and dashboard
- **Queue** = open cases + unresolved alerts that are *not* already in an open case (so nothing is listed twice). Sorted by priority, then overdue, escalation level, age. Each row shows priority, assignee, status, age, due date and escalation level, with links to the case, transaction analysis and account.
- **Dashboard** shows: pressure counts (queue, unresolved high-risk, overdue, unassigned, escalated, mine, stale cases), urgent cases, unresolved high-risk alerts, suspicious clusters, recent investigator activity, and one chart (alerts opened vs resolved, 7 days). Everything comes from `GET /workspace/overview`; it refreshes every minute and when a non-low-risk transaction arrives over the socket.
- Counts cover the most recent 1,000 alerts/cases; the UI says so when truncated.

## Navigation
Transactions list (alert/case chips, *Analyse* link, select 2-4 to compare) → transaction analysis → case, alert, account profile (`/customer-profiles?user=`), relationship graph (`/relationships?transactionId=` or `?userId=`). Case detail links accounts, devices and IPs the same way.

## Transaction analysis (`GET /workspace/transactions/:id/intelligence`)
Every panel carries a provenance label so facts and interpretations are never blended:

| Label | Meaning |
|---|---|
| Recorded fact | Stored at the time (transaction fields, decision record, captured feature snapshot, alerts, notes) |
| Derived from history | Plain arithmetic over the account's earlier transactions (median, percentile, z-score, velocity, new device/location, time of day) |
| Rule output | Deterministic rules and their version |
| Model interpretation | ML probability and SHAP attribution |
| Analyst aid | Clusters and shared identifiers: review priorities, not findings |

- **ML, rules and fallback are separate panels.** The fallback panel says whether the rule engine produced the score because the model was unavailable.
- **Versions and time:** model version, rule-set version/hash, policy version, thresholds, decision timestamp, hash-chain integrity.
- **Decision snapshot:** shown when captured. Decisions backfilled before snapshots existed show *Not captured*; the features and thresholds are **not reconstructed** from today's data.
- **SHAP** lists only the top contributions, is labelled model interpretation, and carries a caveat that it is not evidence of fraud.
- **Behaviour** compares against the account's own earlier transactions of the same kind (real with real, demo with demo). With too little history each signal says it is unavailable instead of guessing.
- **Shared devices/IPs:** an identifier used by more than `RELATIONSHIPS_COMMON_MAX_ACCOUNTS` accounts is treated as shared infrastructure and is not shown as a link. Private IPs say nothing about location.
- **Compare (`/transactions/compare?ids=a,b[,c,d]`):** columns are labelled by recorded analyst outcome (confirmed fraud / false positive / unreviewed), not model score. Differing model inputs are highlighted; a difference is not an explanation.

## Audit
`workspace.transaction_viewed` and `workspace.transactions_compared` are written to the audit log.

## Limits
- Behaviour comparison needs history; new accounts get "unavailable" rather than a score.
- Demo data is compared only with demo data.
- Cluster membership and shared identifiers are heuristics for prioritising review.
- Outcome labels exist only where an analyst resolved the alert.
