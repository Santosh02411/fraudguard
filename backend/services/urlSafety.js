/**
 * Outbound URL safety for customer-supplied webhook targets (SSRF defence).
 *
 * A webhook lets any account make this server POST to a URL of its choosing. Without a guard that is a blind SSRF
 * primitive: loopback services, cloud metadata (169.254.169.254), and private networks become reachable. This refuses
 * non-public targets both when the webhook is registered/changed AND again at delivery (the hostname is re-resolved,
 * so a DNS record changed after registration is caught).
 *
 * Residual risk, stated plainly: the delivery check resolves the name and then fetch() resolves it again, so a
 * hostile resolver could still answer differently the second time (DNS rebinding). Closing that completely needs the
 * connection pinned to the checked address (an egress proxy / network policy). Treat this as defence in depth, and
 * keep the backend off networks it does not need.
 *
 * WEBHOOK_ALLOW_PRIVATE_TARGETS=true (development default) permits private targets so a local receiver works.
 */
const dns = require('dns').promises;
const net = require('net');
const config = require('../config/env');

class UnsafeUrlError extends Error { constructor(message) { super(message); this.code = 'UNSAFE_URL'; } }

function ipv4Private(ip) {
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}
function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) return ipv4Private(ip);
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::1' || v === '::' ) return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return ipv4Private(mapped[1]);
    return /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff');
  }
  return true; // not an IP we understand: refuse
}

/** Throws UnsafeUrlError when the URL must not be called. `resolve` is injectable for tests. */
async function assertSafeTarget(urlString, { allowPrivate = config.webhooks.allowPrivateTargets, resolve = (h) => dns.lookup(h, { all: true }) } = {}) {
  let u;
  try { u = new URL(urlString); } catch { throw new UnsafeUrlError('The webhook URL is not valid'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new UnsafeUrlError('The webhook URL must use http or https');
  if (u.username || u.password) throw new UnsafeUrlError('The webhook URL must not contain credentials');
  if (allowPrivate) return;
  if (u.protocol !== 'https:') throw new UnsafeUrlError('The webhook URL must use https');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) throw new UnsafeUrlError('The webhook URL points at a local or internal host');
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new UnsafeUrlError('The webhook URL points at a private, loopback or link-local address');
    return;
  }
  let addrs;
  try { addrs = await resolve(host); } catch { throw new UnsafeUrlError('The webhook host could not be resolved'); }
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new UnsafeUrlError('The webhook host resolves to a private, loopback or link-local address');
}

module.exports = { assertSafeTarget, isPrivateAddress, UnsafeUrlError };
