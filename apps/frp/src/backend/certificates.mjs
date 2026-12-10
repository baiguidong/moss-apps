import { createHash, generateKeyPair, randomBytes, X509Certificate } from 'node:crypto'
import fs from 'node:fs/promises'
import { isIP } from 'node:net'
import path from 'node:path'
import { promisify } from 'node:util'
import { createSecureContext } from 'node:tls'
import forge from 'node-forge'
import { normalizeHost } from '../config.mjs'

const generateRSA = promisify(generateKeyPair)
const day = 86400000
const { pki } = forge

async function keyPair() {
  const { publicKey, privateKey } = await generateRSA('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  return { publicKey: pki.publicKeyFromPem(publicKey), privateKey }
}

function newCertificate(name, publicKey, expiresAt) {
  const cert = pki.createCertificate()
  cert.publicKey = publicKey
  cert.serialNumber = '01' + randomBytes(16).toString('hex')
  cert.validity.notBefore = new Date(Date.now() - 5 * 60000)
  cert.validity.notAfter = new Date(expiresAt)
  cert.setSubject([{ name: 'commonName', value: name }])
  return cert
}

// Readers see the entire file, including when two processes provision the same CA.
async function publishOnce(file, contents) {
  const temp = file + '.' + randomBytes(12).toString('hex') + '.tmp'
  try {
    await fs.writeFile(temp, contents, { mode: 0o600, flag: 'wx' })
    try { await fs.link(temp, file) } catch (error) { if (error.code !== 'EEXIST') throw error }
  } finally { await fs.rm(temp, { force: true }) }
}

async function loadAuthority(directory) {
  const bundle = path.join(directory, 'authority.pem')
  try { return await fs.readFile(bundle, 'utf8') }
  catch (error) { if (error.code !== 'ENOENT') throw error }

  await fs.mkdir(directory, { recursive: true, mode: 0o700 })
  const key = await keyPair()
  const cert = newCertificate('Moss Web ' + randomBytes(5).toString('hex'), key.publicKey, Date.now() + 3650 * day)
  cert.setIssuer(cert.subject.attributes)
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' },
  ])
  cert.sign(pki.privateKeyFromPem(key.privateKey), forge.md.sha256.create())
  await publishOnce(bundle, pki.certificateToPem(cert) + key.privateKey)
  return fs.readFile(bundle, 'utf8')
}

export async function prepareSiteCertificate(dataDir, address) {
  const host = normalizeHost(address)
  const ip = isIP(host)
  const directory = path.join(dataDir, 'tls')
  const authority = await loadAuthority(directory)
  const ca = pki.certificateFromPem(authority)
  if (ca.validity.notAfter.getTime() <= Date.now() + day) throw new Error('本机根证书已到期，请重新创建实例或使用已有站点证书')
  const id = ip ? host.replaceAll(':', '_') : createHash('sha256').update(host).digest('hex')
  const site = path.join(directory, 'site-' + id + '.pem')
  try {
    const saved = new X509Certificate(await fs.readFile(site))
    const matches = ip ? saved.checkIP(host) : saved.checkHost(host, { subject: 'never' })
    if (matches && saved.verify(new X509Certificate(authority).publicKey) && Date.parse(saved.validTo) > Date.now() + 30 * day) {
      return { tlsCertPath: site, tlsKeyPath: site }
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error }
  const key = await keyPair()
  const cert = newCertificate(host.length <= 64 ? host : 'Moss Web', key.publicKey, Math.min(Date.now() + 365 * day, ca.validity.notAfter.getTime()))
  cert.setIssuer(ca.subject.attributes)
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [ip ? { type: 7, ip: host } : { type: 2, value: host }] },
    { name: 'authorityKeyIdentifier', keyIdentifier: ca.generateSubjectKeyIdentifier().getBytes() },
  ])
  const issuerKey = authority.slice(authority.indexOf('-----BEGIN PRIVATE KEY-----'))
  cert.sign(pki.privateKeyFromPem(issuerKey), forge.md.sha256.create())
  const temp = site + '.' + randomBytes(12).toString('hex') + '.tmp'
  try {
    await fs.writeFile(temp, pki.certificateToPem(cert) + key.privateKey, { mode: 0o600, flag: 'wx' })
    await fs.rename(temp, site)
  } finally { await fs.rm(temp, { force: true }) }
  return { tlsCertPath: site, tlsKeyPath: site }
}

export async function siteFingerprint({ serverAddr, tlsCertPath, tlsKeyPath }) {
  const pem = await fs.readFile(tlsCertPath)
  const key = tlsKeyPath === tlsCertPath ? pem : await fs.readFile(tlsKeyPath)
  let cert
  try {
    cert = new X509Certificate(pem)
    createSecureContext({ cert: pem, key })
  } catch { throw new Error('HTTPS 证书链或私钥无效，请检查「使用已有证书」中的文件是否配套') }
  const matches = isIP(serverAddr) ? cert.checkIP(serverAddr) : cert.checkHost(serverAddr, { subject: 'never' })
  if (!matches) throw new Error('HTTPS 证书与填写的服务器地址不匹配')
  const now = Date.now()
  if (Date.parse(cert.validFrom) > now || Date.parse(cert.validTo) <= now) throw new Error('HTTPS 证书不在有效期内，请检查证书和系统时间')
  return cert.fingerprint256
}
