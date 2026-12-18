import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ffi = require('koffi')

let cached
function libraries() {
  if (cached) return cached
  if (process.platform !== 'darwin') return (cached = null)
  const applicationServices = ffi.load('/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices')
  const coreGraphics = ffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
  const foundation = ffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
  cached = {
    main: foundation.func('void *CFBundleGetMainBundle()'),
    identifier: foundation.func('void *CFBundleGetIdentifier(void *)'),
    readString: foundation.func('bool CFStringGetCString(void *, void *, long, uint32_t)'),
    accessibility: applicationServices.func('bool AXIsProcessTrusted()'),
    screenRecording: coreGraphics.func('bool CGPreflightScreenCaptureAccess()'),
  }
  return cached
}

export function permissions(expectedBundleId) {
  const lib = libraries()
  if (!lib) return { accessibility: false, screenRecording: false }
  const bundle = lib.main()
  const identifier = bundle && lib.identifier(bundle)
  const buffer = Buffer.alloc(512)
  const bundleId = identifier && lib.readString(identifier, buffer, buffer.length, 0x08000100)
    ? buffer.toString('utf8', 0, buffer.indexOf(0)) : ''
  return { accessibility: Boolean(lib.accessibility()), screenRecording: Boolean(lib.screenRecording()),
    bundleId, hostIdentity: Boolean(bundleId && bundleId === expectedBundleId) }
}
