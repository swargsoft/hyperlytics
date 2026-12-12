import { createCollector } from '../index.js'
import process from 'bare-process'
import b4a from 'b4a'

const collector = await createCollector('./collector-storage', { autoAuthorize: true })

console.log('pubkey:', collector.pubkey)
console.log('dbKey:', collector.dbKey)
console.log('autoAuthorize is ON — any writer that connects will be approved automatically')
console.log('to manually authorize: authorize <writerId>')

collector.on('message', (msg, from) => {
  console.log(`[${from}]`, msg)
})

process.stdin.on('data', (data) => {
  const line = b4a.toString(data).trim()
  if (!line.startsWith('authorize ')) return
  const id = line.slice(10).trim()
  collector.authorize(id).then(() => console.log('authorized:', id), console.error)
})
