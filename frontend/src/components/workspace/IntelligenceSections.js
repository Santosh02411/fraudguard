import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ArrowDownRight, Minus, GitCompare } from 'lucide-react';
import { formatCurrency, formatDateTime } from '../../utils/format';
import { Panel, Caveat, fmtValue, featureLabel, ageLabel } from './ui';

const Row = ({ k, children }) => (
  <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-1.5 border-b border-white/5 last:border-0 text-sm">
    <dt className="text-gray-400">{k}</dt><dd className="text-gray-100 text-right break-words max-w-[65%]">{children}</dd>
  </div>
);
const SOURCE_LABEL = { ml: 'ML model', hard_rule: 'Hard rule', fallback: 'Fallback rule engine' };
const short = (h) => (h ? `${h.slice(0, 10)}…` : null);

export function DecisionPanel({ decision }) {
  const o = decision.outcome; const v = decision.versions || {}; const snap = decision.snapshot;
  const th = decision.thresholds;
  return (
    <Panel id="decision" title="The decision" provenance={decision.provenance}>
      {!o ? <p className="text-sm text-gray-400">No decision record exists for this transaction.</p> : (
        <dl>
          <Row k="Outcome"><span className="font-semibold">{o.fraud_score}</span> · {o.risk_level} risk · {o.flagged ? 'flagged' : 'not flagged'}</Row>
          <Row k="Decided by">{SOURCE_LABEL[o.decided_by] || o.decided_by}</Row>
          <Row k="Decision time">{formatDateTime(o.decided_at)}</Row>
          <Row k="Model version">{v.model_version ? `v${String(v.model_version).replace(/^v/, '')}${v.model_name ? ` (${v.model_name})` : ''}` : <span className="text-gray-500">none used</span>}</Row>
          <Row k="Rule-set version">{v.ruleset_version !== null && v.ruleset_version !== undefined ? <>v{v.ruleset_version} <span className="text-gray-500 font-mono text-xs">{short(v.ruleset_hash)}</span></> : <span className="text-gray-500">not recorded</span>}</Row>
          <Row k="Risk policy version">{v.policy_version ?? <span className="text-gray-500">not recorded</span>}</Row>
          <Row k="Thresholds">{th?.medium_threshold !== undefined && th?.medium_threshold !== null ? `medium ≥ ${th.medium_threshold}, high ≥ ${th.high_threshold}${th.units ? ` (${th.units})` : ''}` : <span className="text-gray-500">{th?.note || 'not recorded'}</span>}</Row>
          <Row k="Decision snapshot">
            {snap.status === 'captured' ? <span className="text-emerald-300">Captured at decision time</span> : snap.status === 'redacted' ? <span className="text-amber-300">Redacted under retention policy</span> : <span className="text-amber-300">Not captured</span>}
          </Row>
          <Row k="Record integrity">{decision.integrity.chain_ok === null ? '—' : decision.integrity.chain_ok ? `Hash chain verified (${decision.integrity.records} record${decision.integrity.records === 1 ? '' : 's'})` : <span className="text-red-300">Hash chain failed verification</span>}</Row>
        </dl>
      )}
      {snap.note && <div className="mt-3"><Caveat>{snap.note}</Caveat></div>}
      {decision.current && <p className="mt-3 text-sm text-gray-300">A later rescore recorded <strong>{decision.current.fraud_score}</strong> ({decision.current.risk_level}){decision.current.applied ? ', which was applied' : ' for the record only; the original decision stands'}.</p>}
      {decision.history.length > 1 && (
        <details className="mt-3 text-sm"><summary className="cursor-pointer text-gray-300">Decision history ({decision.history.length})</summary>
          <ol className="mt-2 space-y-1 text-xs text-gray-400">{decision.history.map((h) => <li key={h.seq}>#{h.seq} {h.type} ({h.origin}) · {formatDateTime(h.at)} · {h.fraud_score} {h.risk_level}{h.actor ? ` · ${h.actor}` : ''}</li>)}</ol></details>)}
    </Panel>
  );
}

const KIND_LABEL = { hard_rule: 'Hard rule', rule_engine: 'Rule engine', calibration_guard: 'Calibration guard', network: 'Network signal', other: 'Engine-reported' };

export function MlPanel({ ml }) {
  const items = ml.attribution.items;
  const max = Math.max(...items.map((i) => Math.abs(i.contribution || 0)), 0.0001);
  return (
    <Panel id="ml" title="Machine-learning model" provenance={ml.provenance}>
      {ml.status !== 'scored' ? (
        <p className="text-sm text-gray-300">{ml.status === 'unavailable' ? 'The model could not score this transaction.' : 'The model was not used for this decision.'}{ml.error ? <span className="text-gray-500"> ({ml.error})</span> : null}</p>
      ) : (
        <>
          <dl>
            <Row k="Model version">v{String(ml.model_version).replace(/^v/, '')}</Row>
            <Row k="Estimated probability">{ml.probability !== null ? `${(ml.probability * 100).toFixed(1)}%` : '—'}{ml.calibrated === false ? <span className="text-xs text-amber-300"> (uncalibrated)</span> : null}</Row>
            {ml.calibration_guard_applied && <Row k="Calibration guard">Applied: a rule raised the score above the model's estimate</Row>}
            {ml.latency_ms !== null && <Row k="Inference time">{ml.latency_ms} ms</Row>}
          </dl>
          <h3 className="text-sm font-medium text-gray-200 mt-4 mb-2">What moved the model's estimate</h3>
          {items.length === 0 ? <p className="text-sm text-gray-500">No attributions were recorded.</p> : (
            <ul className="space-y-2" aria-label="Model attributions">
              {items.map((i) => {
                const c = i.contribution || 0; const w = Math.max(4, Math.round((Math.abs(c) / max) * 100));
                return (
                  <li key={i.feature} className="text-sm">
                    <div className="flex justify-between gap-2"><span className="text-gray-200">{featureLabel(i.feature)}</span><span className="text-gray-400 tabular-nums">{c > 0 ? 'raised' : c < 0 ? 'lowered' : 'no change'} the estimate ({c > 0 ? '+' : ''}{Number(c).toFixed(3)})</span></div>
                    <div className="h-1.5 rounded bg-white/5 mt-1" aria-hidden="true"><div className={`h-1.5 rounded ${c > 0 ? 'bg-purple-400' : 'bg-sky-400'}`} style={{ width: `${w}%` }} /></div>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mt-3"><Caveat>{ml.attribution.caveat}</Caveat></div>
        </>
      )}
    </Panel>
  );
}

export function RulesPanel({ rules }) {
  const grouped = rules.reported_reasons.reduce((m, r) => { (m[r.kind] = m[r.kind] || []).push(r.text); return m; }, {});
  return (
    <Panel id="rules" title="Deterministic rules" provenance={rules.provenance}>
      <dl>
        <Row k="Rule-set version">{rules.ruleset_version !== null ? `v${rules.ruleset_version}` : <span className="text-gray-500">not recorded</span>}</Row>
        <Row k="Hard rules triggered">{rules.hard_rules_triggered.length ? rules.hard_rules_triggered.length : 'none'}</Row>
        {rules.rule_engine_score !== null && <Row k="Rule-engine points">{rules.rule_engine_score} / 100</Row>}
      </dl>
      {rules.overrode_model && <div className="mt-3"><Caveat>A hard rule fixed this outcome regardless of any model estimate.</Caveat></div>}
      {rules.reported_reasons.length === 0 ? <p className="text-sm text-gray-500 mt-3">No reasons were reported.</p> : (
        <div className="mt-3 space-y-3">
          {Object.entries(grouped).map(([kind, texts]) => (
            <div key={kind}><h3 className="text-xs uppercase tracking-wide text-gray-500 mb-1">{KIND_LABEL[kind] || kind}</h3>
              <ul className="list-disc pl-5 text-sm text-gray-200 space-y-0.5">{texts.map((t) => <li key={t}>{t}</li>)}</ul></div>))}
        </div>
      )}
      <p className="text-xs text-gray-500 mt-3">{rules.note}</p>
    </Panel>
  );
}

export function FallbackPanel({ fallback }) {
  return (
    <Panel id="fallback" title="Fallback scoring" provenance={fallback.provenance}>
      {fallback.used ? (
        <>
          <p className="text-sm text-gray-200">The model was {fallback.ml_status === 'unavailable' ? 'unavailable' : 'not used'}{fallback.reason ? <span className="text-gray-500"> ({fallback.reason})</span> : null}, so the deterministic rule engine {fallback.score !== null ? <>produced the score of <strong>{fallback.score}</strong></> : 'was available as the fallback'}.</p>
          {fallback.note && <p className="text-xs text-gray-500 mt-2">{fallback.note}</p>}
        </>
      ) : <p className="text-sm text-gray-300">Not needed: the model scored this transaction.</p>}
    </Panel>
  );
}

export function FeaturesPanel({ features }) {
  return (
    <Panel id="features" title="Features the decision used" provenance={features.provenance}>
      {features.status !== 'captured' ? (
        <Caveat>{features.status === 'redacted' ? 'The feature snapshot was redacted under the retention policy.' : 'No feature snapshot was captured for this decision, and none is reconstructed here: showing today\'s values would not be what the decision saw.'}</Caveat>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Model inputs at decision time</caption>
            <thead><tr className="text-left text-gray-400 text-xs border-b border-white/10"><th scope="col" className="py-1.5 pr-3 font-medium">Feature</th><th scope="col" className="py-1.5 font-medium text-right">Value</th></tr></thead>
            <tbody>{features.items.map((f) => (
              <tr key={f.name} className="border-b border-white/5 last:border-0"><td className="py-1.5 pr-3 text-gray-200">{featureLabel(f.name)} <span className="text-gray-600 font-mono text-xs">{f.name}</span></td><td className="py-1.5 text-right text-white tabular-nums">{fmtValue(f.value)}</td></tr>))}</tbody>
          </table>
          {features.history_transactions_considered !== null && <p className="text-xs text-gray-500 mt-2">Derived from {features.history_transactions_considered} earlier transaction(s) on the account.</p>}
        </div>
      )}
    </Panel>
  );
}

function Signal({ title, tone = 'neutral', children, unavailable }) {
  const Icon = tone === 'up' ? ArrowUpRight : tone === 'down' ? ArrowDownRight : Minus;
  const color = unavailable ? 'text-gray-500' : tone === 'up' ? 'text-orange-300' : 'text-gray-300';
  return (
    <li className="rounded-lg border border-white/10 p-3">
      <h3 className="text-xs uppercase tracking-wide text-gray-500 flex items-center gap-1"><Icon size={12} className={color} aria-hidden="true" />{title}</h3>
      <div className={`text-sm mt-1 ${unavailable ? 'text-gray-500' : 'text-gray-100'}`}>{children}</div>
    </li>
  );
}

export function BehaviourPanel({ behaviour: b, amount }) {
  const a = b.amount; const vel = b.velocity; const dev = b.device; const loc = b.location; const mer = b.merchant; const tod = b.time_of_day;
  return (
    <Panel id="behaviour" title="Compared with this account's own history" provenance={b.provenance}>
      <p className="text-xs text-gray-500 mb-3">Based on {b.prior_transactions} earlier transaction{b.prior_transactions === 1 ? '' : 's'} in the last {b.history_window_days} days. Unusual is not the same as fraudulent.</p>
      <ul className="grid sm:grid-cols-2 gap-3">
        <Signal title="Spending" tone={a.available && (a.exceeds_previous_max || a.ratio_to_median >= 3) ? 'up' : 'neutral'} unavailable={!a.available}>
          {!a.available ? a.reason : <>
            {formatCurrency(amount)} is {a.ratio_to_median !== null ? <strong>{a.ratio_to_median}×</strong> : 'n/a'} the account's median ({formatCurrency(a.median)}), at the {a.percentile}th percentile of its own history{a.exceeds_previous_max ? <>, <strong>higher than any earlier transaction</strong> (max {formatCurrency(a.max)})</> : ''}.
            {a.z_score !== null && <span className="text-gray-400"> z-score {a.z_score}.</span>}
            {a.caveat && <span className="block text-xs text-amber-300 mt-1">{a.caveat}</span>}
          </>}
        </Signal>
        <Signal title="Velocity" tone={vel.available && vel.last_hour >= 3 ? 'up' : 'neutral'} unavailable={!vel.available}>
          {!vel.available ? vel.reason : <>
            {vel.last_hour} transaction{vel.last_hour === 1 ? '' : 's'} in the last hour and {vel.last_24h} in 24 hours, against a usual {vel.typical_per_day} per day. {vel.minutes_since_previous < 120 ? `${vel.minutes_since_previous} minutes after the previous one.` : `Previous transaction ${ageLabel(vel.minutes_since_previous / 60)} earlier.`}
          </>}
        </Signal>
        <Signal title="Device" tone={dev.available && dev.new_for_account ? 'up' : 'neutral'} unavailable={!dev.available}>
          {!dev.available ? dev.reason : <>
            {dev.new_for_account ? <strong>First time this account used this client identifier.</strong> : `Used ${dev.prior_uses} time${dev.prior_uses === 1 ? '' : 's'} before (first seen ${formatDateTime(dev.first_seen_at)}).`} The account has used {dev.distinct_devices} in total.
            <span className="block text-xs text-gray-500 mt-1">{dev.note}</span>
          </>}
        </Signal>
        <Signal title="Location" tone={loc.available && loc.new_for_account ? 'up' : 'neutral'} unavailable={!loc.available}>
          {!loc.available ? loc.reason : <>
            {loc.new_for_account ? <strong>New location for this account.</strong> : `Seen ${loc.prior_uses} time${loc.prior_uses === 1 ? '' : 's'} before.`} Most common: {loc.most_common.location} ({loc.most_common.share_pct}%) across {loc.distinct_locations} location{loc.distinct_locations === 1 ? '' : 's'}.
          </>}
          {loc.recorded_travel_check && <span className="block text-xs text-gray-400 mt-1">Recorded travel check: {loc.recorded_travel_check.status}{loc.recorded_travel_check.distance_km ? `, ${Math.round(loc.recorded_travel_check.distance_km)} km` : ''}.</span>}
        </Signal>
        <Signal title="Merchant and category" unavailable={!mer.available}>
          {!mer.available ? mer.reason : `${mer.merchant_prior_uses} earlier purchase${mer.merchant_prior_uses === 1 ? '' : 's'} at this merchant; ${mer.category_share_pct}% of the account's history is in this category.`}
        </Signal>
        <Signal title="Time of day" tone={tod.available && tod.unusual ? 'up' : 'neutral'} unavailable={!tod.available}>
          {!tod.available ? tod.reason : `${tod.hour_utc}:00 UTC. ${tod.share_of_prior_within_2h_pct}% of earlier transactions were within two hours of this time${tod.unusual ? ': unusual for this account' : ''}.`}
        </Signal>
      </ul>
    </Panel>
  );
}

const TL_LABEL = { transaction: 'Transaction', alert_opened: 'Alert opened', alert_comment: 'Note', alert_resolved: 'Alert resolved', dispute_opened: 'Dispute', dispute_resolved: 'Dispute resolved', rescore: 'Rescore' };
const TL_COLOR = { transaction: 'bg-gray-400', alert_opened: 'bg-red-400', alert_comment: 'bg-cyan-400', alert_resolved: 'bg-green-400', dispute_opened: 'bg-orange-400', dispute_resolved: 'bg-orange-300', rescore: 'bg-purple-400' };

export function TimelinePanel({ timeline, selected, onToggleCompare, canAdd }) {
  return (
    <Panel id="timeline" title="Timeline" provenance={{ kind: 'recorded_fact', label: 'Recorded fact', note: 'This account\'s transactions from 14 days before to 7 days after, with what investigators did. Oldest first.' }}>
      <ol className="relative border-l border-white/10 ml-2 space-y-3">
        {timeline.map((e, i) => (
          <li key={`${e.at}-${i}`} className={`pl-4 relative ${e.current ? 'bg-cyan-500/5 -ml-px border-l-2 border-cyan-400 rounded-r-lg py-1.5' : ''}`} aria-current={e.current ? 'true' : undefined}>
            <span className={`absolute -left-[5px] top-2.5 w-2 h-2 rounded-full ${TL_COLOR[e.kind] || 'bg-gray-400'}`} aria-hidden="true" />
            <div className="flex flex-wrap items-baseline gap-x-3 text-sm">
              <time dateTime={e.at} className="text-xs text-gray-500 tabular-nums">{formatDateTime(e.at)}</time>
              <span className="text-[11px] uppercase tracking-wide text-gray-400">{TL_LABEL[e.kind] || e.kind}{e.current ? ' · this transaction' : ''}</span>
            </div>
            <p className="text-sm text-gray-200 break-words">
              {e.kind === 'transaction' && !e.current ? <Link to={`/transactions/${e.id}/intelligence`} className="hover:text-cyan-300">{e.summary}</Link> : e.summary}
              {e.kind === 'transaction' && <span className="text-gray-500"> · {e.location} · score {e.fraud_score} ({e.risk_level})</span>}
              {e.actor && <span className="text-gray-500"> — {e.actor}</span>}
            </p>
            {e.kind === 'transaction' && !e.current && canAdd && (
              <label className="inline-flex items-center gap-1.5 text-xs text-gray-400 mt-1"><input type="checkbox" checked={selected.includes(e.id)} onChange={() => onToggleCompare(e.id)} /><GitCompare size={12} aria-hidden="true" /> Compare #{e.id}</label>)}
          </li>
        ))}
      </ol>
    </Panel>
  );
}
