/**
 * Contract-based sanitising of the ML feature payload.
 *
 * models/mlContract.json is a byte-identical copy of ml_service/schemas/predict_contract.json (generated from the
 * Python service; tests/unit/mlPayload.test.js fails if the copies drift). Rules:
 *   - required field missing / non-finite / wrong type  -> throw (kind 'invalid_input'); the ML service is not called
 *     and the caller uses the rule-engine fallback, labelled as such.
 *   - optional field missing / non-finite               -> contract default, recorded in `repairs`
 *   - numeric out of contract range                     -> clamped, recorded
 *   - invalid enum (ip_status)                          -> 'unknown', recorded
 *   - unknown extra key                                 -> dropped, recorded
 * `repairs` is persisted with the decision so a repaired input is never silently indistinguishable from a clean one.
 */
const contract = require('./mlContract.json');

function invalid(message) {
  const e = new Error(message);
  e.kind = 'invalid_input';
  return e;
}

function sanitizePayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('ML payload is not an object');
  const out = {};
  const repairs = [];
  for (const [name, spec] of Object.entries(contract.fields)) {
    let v = raw[name];
    const missing = v === undefined || v === null;
    if (spec.type === 'string') {
      if (missing || typeof v !== 'string' || !v.trim()) {
        if (spec.required) throw invalid(`ML payload field '${name}' is missing or not a string`);
        out[name] = spec.default; repairs.push({ field: name, action: 'defaulted' });
        continue;
      }
      if (spec.enum && !spec.enum.includes(v)) {
        out[name] = 'unknown'; repairs.push({ field: name, action: 'invalid_enum' });
        continue;
      }
      out[name] = v;
      continue;
    }
    // numeric
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) v = Number(v);
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      if (spec.required) throw invalid(`ML payload field '${name}' is missing or not a finite number`);
      out[name] = spec.default; repairs.push({ field: name, action: missing ? 'defaulted' : 'non_finite' });
      continue;
    }
    if (spec.type === 'integer' && !Number.isInteger(v)) { v = Math.round(v); repairs.push({ field: name, action: 'rounded' }); }
    if (spec.min !== undefined && v < spec.min) {
      if (spec.required) throw invalid(`ML payload field '${name}' is below its allowed minimum`);
      v = spec.min; repairs.push({ field: name, action: 'clamped_low' });
    } else if (spec.max !== undefined && v > spec.max) {
      if (spec.required) throw invalid(`ML payload field '${name}' is above its allowed maximum`);
      v = spec.max; repairs.push({ field: name, action: 'clamped_high' });
    }
    out[name] = v;
  }
  for (const k of Object.keys(raw)) if (!(k in contract.fields)) repairs.push({ field: k, action: 'dropped_unknown' });
  return { payload: out, repairs };
}

module.exports = { sanitizePayload, contract };
