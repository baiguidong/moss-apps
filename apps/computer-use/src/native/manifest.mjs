export const CUA_VERSION = '0.35.4';
export const CUA_HOST_BUNDLE_ID = 'com.moss.ai';
export const CUA_ARTIFACTS = Object.freeze({
  'darwin-arm64': {
    filename: 'cua-driver-rs-0.35.4-darwin-arm64.tar.gz',
    directory: 'cua-driver-rs-0.35.4-darwin-arm64',
    sha256: '7e60fbf7fc0784c104cb68fc4fcbff78100667b22cc9dd7034c95e3cd9353924',
    files: ['cua-driver', 'cua-cursor-theme', 'LICENSE', 'THIRD_PARTY_NOTICES.md'],
  },
  'darwin-x64': {
    filename: 'cua-driver-rs-0.35.4-darwin-x86_64.tar.gz',
    directory: 'cua-driver-rs-0.35.4-darwin-x86_64',
    sha256: 'c6eb057ac85e894d1fdb88c676f84a3087d5211a08ef9f4dcb2e5db39d0e821e',
    files: ['cua-driver', 'cua-cursor-theme', 'LICENSE', 'THIRD_PARTY_NOTICES.md'],
  },
  'win32-x64': {
    filename: 'cua-driver-rs-0.35.4-windows-x86_64.zip',
    directory: 'cua-driver-rs-0.35.4-windows-x86_64',
    sha256: '823ca4b340ca85301dd65f116cfb26282c40a66f1fc465a225ee103b6b74af5b',
    files: ['cua-driver.exe', 'cua-driver-uia.exe', 'cua-cursor-theme.exe', 'LICENSE', 'THIRD_PARTY_NOTICES.md'],
  },
});
export const CUA_TOOLS = Object.freeze([
  'list_apps', 'list_windows', 'launch_app', 'get_window_state',
  'click', 'type_text', 'press_key', 'hotkey', 'scroll', 'set_value',
  'start_session', 'end_session', 'check_permissions', 'health_report',
]);
