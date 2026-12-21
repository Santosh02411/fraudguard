# Engineering hardening (backlog item 5)

What changed per layer, how it is verified, and what it does **not** do.

## Backend

| Area | Change | Verified by |
|---|---|---|
| Access review | Every route is classified public / user / admin in `tests/helpers/routeAccessPolicy.js`. A route nobody classified fails the build. Ownership is tested with two users across transactions, alerts, disputes, webhooks, API keys, listings and exports. | `routeAccess`, `ownership` |
| SSRF | Webhook targets must be https and public in staging/production: private, loopback, link-local and metadata addresses and names are refused at registration, on update and again at delivery. | `urlSafety`, `hardening` |
| Training labels | Label import only trusts verdicts from admins. Account holders can resolve their own alerts, so their verdicts must not feed model training. | `hardening` |
| Request size | JSON bodies are capped (`JSON_BODY_LIMIT`, default 256kb) -> 413 `PAYLOAD_TOO_LARGE`. Bulk import is capped at 50 rows by schema. | `hardening` |
| Exports | Every export has one cap (`EXPORT_ROW_CAP`). Truncation is signalled (`X-Export-Truncated`, or `truncated` in the JSON export), never silent. Disputes were unbounded with a per-row ownership lookup; they are now scoped in SQL and bounded. | `exportLimits` |
| Queries | Added indexes for newest-first paging, risk/status filters, device/IP pivots and analyst verdicts (`config/performanceSchema.js`). Page and count are separate queries (the window `COUNT(*) OVER()` sorted every matching row). The dynamic blacklist, which runs on every scored transaction, no longer scans the table. | `queryPlans` (fails on a full scan) |
| API shape | Every error is `{ error, code, details?, requestId }`. Every response has `X-API-Version`. The unversioned `/api` alias is marked `Deprecation: true` with a successor `Link`. Pagination metadata was already uniform. | `hardening`, `exportLimits` |
| Lifecycle | `/health/live` (process only) and `/health/ready` (DB, draining, worker heartbeats). SIGTERM stops accepting work, drains, stops workers, closes the DB, exits 0. | `health`, `lifecycle`, `gracefulShutdown` (real process) |
| Durable events | Webhook events are written to a transactional outbox in the same transaction as the change, then delivered at least once with backoff; failures park as `dead` and can be requeued by an admin (`/admin/outbox`). | `outbox` |

## Frontend

- **Central error handling** (`context/AuthContext.js` interceptor + `utils/apiError.js`): every failure is classified (`session`, `validation`, `rate_limit`, `offline`, `outage`, `server`, ...) and exposed as `err.friendly`. Rate limits, outages, 5xx and expired sessions raise one deduplicated toast; validation, 404 and 409 stay with the page. A request with `silent: true` never toasts.
- **Shared building blocks**: `utils/format.js` (dates, currency, numbers), `components/ui/Pagination`, `ChartFrame`, `context/DialogContext` (accessible confirm/prompt replacing `window.prompt`), `context/NotificationContext` (toasts), existing `States` now announce themselves to screen readers.
- **Timestamps**: the backend stores `YYYY-MM-DD HH:MM:SS` in UTC with no zone. `new Date()` read that as local time, so displayed times were shifted by the viewer's offset. `parseTimestamp` fixes it in one place.
- **Destructive actions** now confirm: API-key revoke, webhook delete, fraud-rule delete, case-item removal, bulk resolve. Bulk resolve reports resolved / already resolved / skipped-because-locked.
- **Accessibility**: 47 form labels were not tied to their inputs and are now; charts have names and text summaries; the dialog uses valid ARIA. `jest-axe` runs on shared components and key pages; axe runs again on 10 live pages in the browser E2E.
- **Small screens**: the alerts and disputes toolbars/rows overflowed at 375px and now wrap. The browser E2E fails if any of 10 pages scrolls sideways at phone width.

## Tests

`bash scripts/e2e-ui.sh` (also `npm run test:e2e:ui`) starts the real ML service and backend, builds the frontend against them, and drives Chromium through: reading the alert queue, bulk resolve with cancel and confirm, opening a case from an alert, opening a transaction, a 503 with Retry, a 429 toast, an expired session, phone-width layout, and axe.

## Limits (read these)

- **Not a penetration test.** Access control was reviewed by enumerating routes and testing the matrix; it does not prove the absence of other flaws.
- **SSRF**: the delivery-time check narrows, but does not eliminate, DNS-rebinding risk. Run webhook delivery from a network that cannot reach internal services.
- Non-owned resources return 403, not 404, so their existence is disclosed. `/metrics` is public by design; restrict it at the network layer.
- Outbox delivery is **at least once**: receivers must de-duplicate on `X-FraudGuard-Event-Id`.
- Index choices were measured on SQLite at 6,000-30,000 rows; Postgres plans were not inspected, and real volumes may want different indexes. `queryPlans` is skipped on Postgres.
- Axe finds structural problems only. Colour contrast is disabled in the automated checks, and no manual screen-reader or keyboard pass was done.
- Responsive coverage is "no horizontal scroll at 375px" on 10 pages, not a visual review. Charts were not checked for legibility on small screens.
- Not every `err.response?.data?.error` in the frontend has moved to `describeError` yet; the interceptor covers the global cases.
- The browser E2E has not run in CI; it takes about 80 seconds and needs Chromium.
