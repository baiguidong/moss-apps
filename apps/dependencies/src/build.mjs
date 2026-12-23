import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = fileURLToPath(new URL('../', import.meta.url))
const ffmpeg = {
  directory: 'ffmpeg-9.1',
  archiveName: 'ffmpeg-9.1.tar.xz',
  url: 'https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz',
  sha256: '1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433',
}
const x264Revision = 'c24e06c2e184345ceb33eb20a15d1024d9fd3497'
const x264 = {
  directory: `x264-${x264Revision}`,
  archiveName: `x264-${x264Revision}.tar.gz`,
  url: `https://codeload.github.com/mirror/x264/tar.gz/${x264Revision}`,
  sha256: '090d730e867fc63631782a1287974635d1237d0fa7c6fd1d09fd543620a56689',
}

const run = (command, args, options = {}) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { ...options, stdio: 'inherit' })
  child.once('error', reject)
  child.once('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`${command} exited with ${code ?? signal}`)))
})

async function extract(source, temporary) {
  const archive = path.join(temporary, source.archiveName)
  const cache = process.env.MOSS_BUILD_DEPENDENCY_CACHE
  const cached = cache && await fs.stat(path.join(cache, source.sha256)).catch(() => null)
  if (cached?.isFile()) {
    await fs.copyFile(path.join(cache, source.sha256), archive)
  } else {
    await run(process.platform === 'win32' ? 'curl.exe' : 'curl', [
      '--fail', '--silent', '--show-error', '--location', '--retry', '2', '--output', archive, source.url,
    ])
  }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(archive)) hash.update(chunk)
  if (hash.digest('hex') !== source.sha256) throw new Error(`Source checksum mismatch for ${source.url}`)
  const tar = process.platform === 'win32'
    ? path.join(process.env.SystemRoot, 'System32', 'tar.exe')
    : 'tar'
  await run(tar, ['-xf', archive, '-C', temporary])
  return path.join(temporary, source.directory)
}

const manifest = JSON.parse(await fs.readFile(path.join(appRoot, 'app.moss.json'), 'utf8'))
const host = `${process.platform}-${process.arch}`
const target = process.argv[2] || (manifest.platforms.length === 1 ? manifest.platforms[0] : host)
if (!manifest.platforms.includes(target)) throw new Error(`Unsupported FFmpeg build target ${target}`)

const windows = target === 'win32-x64'
const linux = target === 'linux-x64'
const mac = target === 'darwin-arm64'
const cross = host !== target
if (mac && cross) throw new Error('Build the macOS variant on macOS arm64')

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'moss-ffmpeg-build-'))
const prefix = path.join(temporary, 'prefix').split(path.sep).join('/')
const env = { ...process.env, PKG_CONFIG_LIBDIR: `${prefix}/lib/pkgconfig`, SOURCE_DATE_EPOCH: '1795132800' }
if (mac) env.MACOSX_DEPLOYMENT_TARGET = '12.0'
const executable = windows ? 'ffmpeg.exe' : 'ffmpeg'
const jobs = `-j${Math.min(os.availableParallelism(), 8)}`
try {
  const x264Root = await extract(x264, temporary)
  const ffmpegRoot = await extract(ffmpeg, temporary)
  const x264Target = []
  const ffmpegTarget = []
  if (windows) {
    const mingw = 'x86_64-w64-mingw32'
    x264Target.push(`--host=${mingw}`)
    ffmpegTarget.push('--target-os=mingw32', '--extra-ldexeflags=-static -Wl,--no-insert-timestamp')
    if (cross) {
      x264Target.push(`--cross-prefix=${mingw}-`)
      ffmpegTarget.push('--enable-cross-compile', '--arch=x86_64', `--cross-prefix=${mingw}-`)
    }
  }
  if (linux && cross) {
    // Zig supplies the Linux headers, static libc and linker when building from macOS.
    env.CC = 'zig cc -target x86_64-linux-musl'
    env.AR = 'zig ar'
    env.RANLIB = 'zig ranlib'
    x264Target.push('--host=x86_64-linux-musl')
    ffmpegTarget.push('--enable-cross-compile', '--arch=x86_64', '--target-os=linux',
      `--cc=${env.CC}`, '--ar=zig ar', '--ranlib=zig ranlib', '--disable-stripping')
  }
  if (linux) ffmpegTarget.push('--extra-ldexeflags=-static -Wl,-s')
  if (mac) ffmpegTarget.push('--enable-videotoolbox')

  await run('bash', ['./configure', `--prefix=${prefix}`, '--enable-static', '--disable-cli',
    '--disable-opencl', '--disable-asm', ...x264Target], { cwd: x264Root, env })
  await run('make', [jobs, 'install-lib-static'], { cwd: x264Root, env })
  await run('bash', ['./configure', '--disable-autodetect', '--disable-debug', '--disable-doc',
    '--disable-ffplay', '--disable-ffprobe', '--disable-x86asm', '--enable-gpl', '--enable-libx264',
    '--pkg-config=pkg-config', '--pkg-config-flags=--static', '--disable-encoders', '--disable-decoders', '--disable-filters',
    '--disable-muxers', '--disable-demuxers',
    '--enable-muxer=adts,apng,avi,flac,gif,h264,hevc,hls,image2,matroska,mov,mp3,mp4,mpegts,null,ogg,opus,segment,stream_segment,wav,webm',
    '--enable-demuxer=aac,apng,avi,concat,flac,gif,h264,hevc,hls,image2,image2pipe,matroska,mov,mp3,mpegts,mpegvideo,ogg,wav,webvtt',
    '--enable-filter=aformat,amix,anull,anullsrc,aresample,asetpts,atempo,atrim,color,concat,crop,fade,fps,format,hflip,loudnorm,null,overlay,pad,pan,rotate,scale,setdar,setpts,setsar,silencedetect,sine,split,testsrc,testsrc2,thumbnail,transpose,trim,vflip,volume',
    '--enable-encoder=libx264,libx264rgb,aac,alac,flac,mjpeg,mpeg2video,mpeg4,png,gif,apng,pcm_s16le,pcm_s24le,pcm_f32le,opus,vorbis',
    '--enable-encoder=libx264,libx264rgb,rawvideo,wrapped_avframe',
    '--enable-decoder=wrapped_avframe,h264,hevc,av1,vp8,vp9,aac,aac_latm,ac3,eac3,alac,flac,mp2,mp3,mp3float,opus,vorbis,mjpeg,mpeg1video,mpeg2video,mpeg4,prores,dnxhd,rawvideo,png,gif,apng,bmp,tiff,webp,pcm_*,srt,ass,mov_text,webvtt',
    ...ffmpegTarget], { cwd: ffmpegRoot, env })
  await run('make', [jobs, executable], { cwd: ffmpegRoot, env })

  const result = path.join(ffmpegRoot, executable)
  if (!cross) {
    await run(result, ['-version'])
    await run(result, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:d=1',
      '-c:v', 'libx264', '-f', 'null', '-'])
  }
  const bin = path.join(appRoot, 'dist', 'bin')
  const licenses = path.join(appRoot, 'dist', 'licenses')
  const upstream = path.join(licenses, 'source')
  await fs.mkdir(bin, { recursive: true })
  await fs.mkdir(upstream, { recursive: true })
  for (const { archiveName } of [ffmpeg, x264]) {
    await fs.copyFile(path.join(temporary, archiveName), path.join(upstream, archiveName))
  }
  await fs.copyFile(result, path.join(bin, executable))
  await fs.chmod(path.join(bin, executable), 0o755)
  await fs.copyFile(path.join(ffmpegRoot, 'COPYING.GPLv2'), path.join(licenses, 'FFmpeg-COPYING.GPLv2'))
  await fs.copyFile(path.join(x264Root, 'COPYING'), path.join(licenses, 'x264-COPYING'))
} finally {
  await fs.rm(temporary, { recursive: true, force: true })
}
