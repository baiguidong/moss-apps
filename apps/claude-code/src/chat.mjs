import { chat } from '@moss/terminal-app/chat'
await chat('claude', import.meta.dirname).catch(error => { console.error(error.message); process.exitCode = 1 })
