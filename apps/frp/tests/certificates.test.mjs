import test from 'node:test'
import assert from 'node:assert/strict'
import { X509Certificate } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { prepareSiteCertificate, siteFingerprint } from '../src/backend/certificates.mjs'

test('issues DNS and IP SANs with reusable private keys and identifies the presented leaf', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'moss-cert-test-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const [dns, ipv4, ipv6] = await Promise.all(
    ['MOSS.Example.COM', '192.0.2.5', '[2001:db8::9]'].map(host => prepareSiteCertificate(dir, host))
  )
  const ca = new X509Certificate(await fs.readFile(path.join(dir, 'tls/authority.pem')))
  for (const [site, host] of [[dns, 'moss.example.com'], [ipv4, '192.0.2.5'], [ipv6, '2001:db8::9']]) {
    const leaf = new X509Certificate(await fs.readFile(site.tlsCertPath))
    assert.ok(leaf.verify(ca.publicKey))
    assert.equal(leaf.ca, false)
    assert.equal(await siteFingerprint({ ...site, serverAddr: host }), leaf.fingerprint256)
    const next = await prepareSiteCertificate(dir, host)
    assert.equal(await siteFingerprint({ ...next, serverAddr: host }), leaf.fingerprint256)
    assert.equal((await fs.stat(site.tlsKeyPath)).mode & 0o077, 0)
  }
  assert.equal((await fs.stat(path.join(dir, 'tls/authority.pem'))).mode & 0o077, 0)
  await assert.rejects(siteFingerprint({ ...dns, serverAddr: 'different.example.com' }), /不匹配/)
  await assert.rejects(siteFingerprint({ ...dns, tlsKeyPath: ipv4.tlsKeyPath, serverAddr: 'moss.example.com' }), /配套/)
  await assert.rejects(prepareSiteCertificate(dir, '../site'), /服务器地址/)
})
