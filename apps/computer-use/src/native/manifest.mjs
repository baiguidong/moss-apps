export const CUA_VERSION = '0.88.0';
export const CUA_HOST_BUNDLE_ID = 'com.moss.ai';
function artifacts(platform, sha256, binarySha256) {
  const windows = platform.startsWith('windows-');
  const directory = `cua-driver-rs-${CUA_VERSION}-${platform}-cli`;
  const cli = {
    filename: directory + (windows ? '.zip' : '.tar.gz'), directory, sha256,
    files: [
      ...(windows ? ['cua-driver.exe', 'cua-driver-uia.exe'] : []),
      'LICENSE', 'THIRD_PARTY_NOTICES.md',
    ],
  };
  // The Mac CLI executable is signed as part of CuaDriver.app.
  return windows ? [cli] : [{
    filename: `cua-driver-rs-${CUA_VERSION}-${platform}-binary.tar.gz`,
    directory: '', sha256: binarySha256, files: ['cua-driver'],
  }, cli];
}
export const CUA_ARTIFACTS = Object.freeze({
  'darwin-arm64': artifacts('darwin-arm64', '6411e781dc6ca0f25d23bc390610c2813b2fbd092f3fa565f815a659618caec0',
    'cd97829dfbddcea47e58fd77c0e2dd4e5ff35165a9ed0beb9cf923423c406c76'),
  'darwin-x64': artifacts('darwin-x86_64', '245880a378b6994fc452dc735bb279d93679fa73d8334d50b2111c15e665a7df',
    '8c67a51469fc4bf734ce6b3c242d331f6a708290f82722eddc1ff2e1dcace40a'),
  'win32-x64': artifacts('windows-x86_64', 'f8b7e3d8b24c6bf86170fd83817f2be95e351d75ef622765fbfa6d88cab41ccd'),
});
export const CUA_TOOLS = Object.freeze([
  'list_apps', 'list_windows', 'launch_app', 'get_window_state',
  'click', 'type_text', 'press_key', 'scroll', 'set_value',
  'start_session', 'end_session', 'check_permissions', 'health_report',
]);
