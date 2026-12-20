const { assertSafeTarget, isPrivateAddress } = require('../../services/urlSafety');

const strict = (resolve) => ({ allowPrivate: false, resolve });
const pub = async () => [{ address: '93.184.216.34' }];

describe('isPrivateAddress', () => {
  test.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '224.0.0.1'])('%s is private', (ip) => expect(isPrivateAddress(ip)).toBe(true));
  test.each(['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111'])('%s is public', (ip) => expect(isPrivateAddress(ip)).toBe(false));
});

describe('assertSafeTarget (strict)', () => {
  const bad = (url, re, resolve = pub) => expect(assertSafeTarget(url, strict(resolve))).rejects.toThrow(re);
  test('refuses non-http schemes, credentials, plain http, localhost-ish names and private IP literals', async () => {
    await bad('ftp://example.com/x', /http or https/);
    await bad('https://user:pw@example.com/x', /credentials/);
    await bad('http://example.com/x', /https/);
    await bad('https://localhost/x', /local or internal/);
    await bad('https://db.internal/x', /local or internal/);
    await bad('https://169.254.169.254/latest/meta-data', /private/);
    await bad('https://[::1]/x', /private/);
    await bad('https://10.0.0.5:8443/x', /private/);
  });
  test('refuses a hostname that RESOLVES to a private address (also catches rebinding at delivery time)', async () => {
    await bad('https://evil.example.com/x', /resolves to a private/, async () => [{ address: '93.184.216.34' }, { address: '10.0.0.7' }]);
    await bad('https://nx.example.com/x', /could not be resolved/, async () => { throw new Error('ENOTFOUND'); });
  });
  test('accepts a public https target', async () => {
    await expect(assertSafeTarget('https://hooks.example.com/fg', strict(pub))).resolves.toBeUndefined();
    await expect(assertSafeTarget('https://8.8.8.8/x', strict(pub))).resolves.toBeUndefined();
  });
  test('allowPrivate (dev) still enforces scheme and credentials', async () => {
    await expect(assertSafeTarget('http://localhost:9000/x', { allowPrivate: true })).resolves.toBeUndefined();
    await expect(assertSafeTarget('gopher://localhost/x', { allowPrivate: true })).rejects.toThrow();
  });
});
