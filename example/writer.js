import { createWriter } from '../index.js'
import process from 'bare-process'
import b4a from 'b4a'

const [dbKey, pubkey] = Bare.argv.slice(2)
if (!dbKey || !pubkey) throw new Error('usage: bare writer.js <dbKey> <pubkey>')

console.log('connecting...')
const writer = await createWriter('./writer-storage', { dbKey, pubkey })

console.log('ready! type a message and press enter:')

process.stdin.on('data', (data) => {
  const text = b4a.toString(data).trim()
  if (!text) return
  writer.send(text).catch(console.error)
})
