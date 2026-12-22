const mac = {
  mpv: {
    url: 'https://github.com/mpv-player/mpv/releases/download/v0.42.0/mpv-v0.42.0-macos-15-arm.zip',
    sha: 'be1b8d2445e6880860869c080b8710dee189721f1fa4689840db6a2c10d7be69'
  },
  ffmpeg: {
    url: 'https://github.com/eko5624/mpv-mac/releases/download/2026-12-21/ffmpeg-arm64-6c3b7c053c.zip',
    sha: 'f688a65925947ef552f83955e2238bb367c9c19876b6c09fe51a196ae8ca5910'
  }
}

const windows = {
  "win32-x64": {
    "mpv": {
      "url": "https://github.com/mpv-player/mpv/releases/download/v0.42.0/mpv-v0.42.0-x86_64-w64-mingw32-full.zip",
      "sha": "c7d4ff6a67dd33659f71d81efa56335fea2213c7522fd67235f3abf0d9ea1dbd"
    },
    "ffmpeg": {
      "url": "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip",
      "sha": "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd"
    }
  },
  "win32-arm64": {
    "mpv": {
      "url": "https://github.com/mpv-player/mpv/releases/download/v0.42.0/mpv-v0.42.0-aarch64-w64-mingw32-full.zip",
      "sha": "6ea73a506a9c4372b253494c84b1a58d7b2cd09bcd290e4521cddee1f74401c6"
    }
  }
}
export function platformBinaries(platform) {
  if (platform === 'darwin-arm64') return mac
  if (!windows[platform]) throw new Error('Unsupported player platform ' + platform)
  return { ffmpeg: windows['win32-x64'].ffmpeg, ...windows[platform] }
}
