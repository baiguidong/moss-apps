import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { executable, inspect, nativePlayer } from '../src/backend/native.mjs'

const dir = await mkdtemp(join(tmpdir(),'player-tracks-'))
const player = nativePlayer(dir,()=>{})
try {
  const sample = {path:join(dir,'tracks.mkv'),mime:'video/x-matroska',id:'test'}
  await writeFile(join(dir,'sample.ass'), '[Script Info]\nScriptType: v4.00+\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:05.00,Default,,0,0,0,,Sample')
  execFileSync(await executable(dir,'ffmpeg'),['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=12',
    '-f','lavfi','-i','anullsrc','-f','lavfi','-i','anullsrc','-i',join(dir,'sample.ass'),
    '-map','0:v','-map','1:a','-map','2:a','-map','3:s','-c:v','mpeg4','-c:a','aac','-c:s','ass','-t','7',sample.path])
  const info = await inspect(dir,sample)
  assert.equal(info.audio.length,2)
  assert.equal(info.subtitles[0].codec,'ass')
  await player.play(sample,{audio:2,subtitle:1,time:1})
  for(let i=0;i<50 && player.status().time<=1.2 && player.status().running;i++) await delay(200)
  console.log(player.status())
  assert.ok(player.status().time>1.2)
  assert.equal(player.status().audio,2)
  assert.equal(player.status().subtitle,1)
  const {session} = player.status()
  assert.equal(player.status().tracks.length,3)
  for (const [command,value] of Object.entries({speed:1.25,volume:45,delay:0.5,scale:1.2,audio:1,subtitle:0})) {
    player.control({session,command,value})
  }
  await delay(350)
  for (const [prop,value] of Object.entries({speed:1.25,volume:45,delay:0.5,scale:1.2,audio:1,subtitle:false})) {
    assert.equal(player.status()[prop],value,prop)
  }
  assert.equal(player.control({session:'stale',command:'stop'}).running,false)
  assert.equal(player.status().running,true)
} finally {
  player.stop()
  await delay(300)
  await rm(dir,{recursive:true,force:true})
}
