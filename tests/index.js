// Integration + unit tests for hyperlytics.
//
// Run with: bare tests/index.js

import test from 'brittle'
import createTestnet from '@hyperswarm/testnet'
import Corestore from 'corestore'
import Hyperswarm from 'hyperswarm'
import { tmpdir } from 'bare-os'
import path from 'bare-path'
import crypto from 'bare-crypto'

import {
  createCollector,
  createWriter,
  Collector,
  Writer
} from '../index.js'

// ─── helpers ─────────────────────────────────────────────────────────────────

function tmpStorePath(label) {
  const dir = path.join(tmpdir(), 'hyperlytics-test-' + label + '-' + Date.now())
  return dir  // return path string, not Corestore instance
}

function tmpStore(label) {
  const dir = path.join(tmpdir(), 'hyperlytics-test-' + label + '-' + Date.now())
  return new Corestore(dir)
}

async function makeSwarm(bootstrap) {
  return new Hyperswarm({ bootstrap })
}

// ─── unit: collector/writer basic creation ──────────────────────────────────────

test('createCollector creates a valid collector', async (t) => {
  const storagePath = tmpStorePath('collector-create')
  // no explicit cleanup needed for standalone collector
  t.teardown(() => {})
  const collector = await createCollector(storagePath, { autoAuthorize: true })
  t.ok(collector instanceof Collector, 'collector is a Collector instance')
  t.ok(typeof collector.pubkey === 'string', 'collector has pubkey')
  t.ok(typeof collector.dbKey === 'string', 'collector has dbKey')
  await collector.close()
})

test('createWriter creates a valid writer', async (t) => {
  const storagePath = tmpStorePath('writer-create')
  // Use a valid 32-byte Hex Hypercore key for dbKey
  const dbKey = 'c187a9c8e5d6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2'
  const pubkey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  const writer = await createWriter(storagePath, { dbKey, pubkey, autoAuthorize: true })
  t.ok(writer instanceof Writer, 'writer is a Writer instance')
  t.ok(typeof writer.id === 'string', 'writer has id')
  await writer.close()
})

// ─── unit: collector/writer with embedded infra ──────────────────────────────────

test('createCollector with explicit swarm', async (t) => {
  const storagePath = tmpStorePath('collector-swarm')
  const store = tmpStore('collector-swarm-store')
  t.teardown(() => store.close())
  const swarm = new Hyperswarm()
  const collector = await createCollector(storagePath, { store, swarm, autoAuthorize: true })
  t.ok(collector instanceof Collector, 'collector is a Collector instance')
  await collector.close()
  await swarm.destroy()
})

test('createWriter with explicit swarm', async (t) => {
  const storagePath = tmpStorePath('writer-swarm')
  const store = tmpStore('writer-swarm-store')
  t.teardown(() => store.close())
  const swarm = new Hyperswarm()
  // Use fixed dbKey and pubkey (createWriter only checks truthiness, Autobee validates key format)
  const dbKey = 'c187a9c8e5d6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2'
  const pubkey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  const writer = await createWriter(storagePath, { dbKey, pubkey, store, swarm })
  t.ok(writer instanceof Writer, 'writer is a Writer instance')
  await writer.close()
  await swarm.destroy()
  await store.close()
})

// ─── unit: writer send and collector receive ───────────────────────────────────

test('writer sends message, collector receives it', { timeout: 60000 }, async (t) => {
  const testnet = await createTestnet(3)
  const { bootstrap } = testnet
  t.teardown(() => testnet.destroy())

  // ── collector setup ──
  const collectorStoragePath = tmpStorePath('writer-collector-pub')
  const collectorStore = tmpStore('writer-collector-pub-store')
  const pubSwarm = await makeSwarm(bootstrap)
  t.teardown(() => Promise.all([pubSwarm.destroy(), collectorStore.close()]))

  const collector = await createCollector(collectorStoragePath, { autoAuthorize: true, swarm: pubSwarm })
  t.teardown(() => collector.close())

  // ── writer setup ──
  const writerStoragePath = tmpStorePath('writer-collector-writer')
  const writerSwarm = await makeSwarm(bootstrap)
  t.teardown(() => Promise.all([writerSwarm.destroy()]))

  // Use fixed dbKey and pubkey (createWriter only checks truthiness)
  const dbKey = 'c187a9c8e5d6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2'
  const pubkey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  const writer = await createWriter(writerStoragePath, { dbKey, pubkey, swarm: writerSwarm })
  t.teardown(() => writer.close())

  // Wait for writer to connect and be authorized
  await writer.waitWritable()

  // Send a message
  const ts = await writer.send('hello hyperlytics')
  t.ok(typeof ts === 'string', 'send returns a timestamp string')

  // Collector should receive the message
  const messages = []
  await new Promise((resolve) => {
    const unsubscribe = collector.on('message', (msg, from, ts) => {
      messages.push({ msg, from, ts })
    })
    // Wait a bit for message to arrive
    setTimeout(() => {
      unsubscribe()
      resolve()
    }, 3000)
  })

  t.is(messages.length, 1, 'collector received 1 message')
  t.is(messages[0].msg, 'hello hyperlytics', 'message content matches')
})

// ─── integration: full writer ↔ collector handshake ────────────────────────────

test('writer ↔ collector completes handshake on testnet', { timeout: 60000 }, async (t) => {
  const testnet = await createTestnet(3)
  const { bootstrap } = testnet
  t.teardown(() => testnet.destroy())

  // ── collector setup ──
  const colStoragePath = tmpStorePath('collector')
  const colStore = tmpStore('collector-store')
  const colSwarm = await makeSwarm(bootstrap)
  t.teardown(() => Promise.all([colSwarm.destroy(), colStore.close()]))

  const collector = await createCollector(colStoragePath, { autoAuthorize: true, swarm: colSwarm })
  t.teardown(() => collector.close())

  // ── writer setup ──
  const writStoragePath = tmpStorePath('writer')
  const writStore = tmpStore('writer-store')
  const writSwarm = await makeSwarm(bootstrap)
  t.teardown(() => Promise.all([writSwarm.destroy(), writStore.close()]))

  const dbKey = writStore.id
  const pubkey = collector.pubkey
  const writer = await createWriter(writStoragePath, { dbKey, pubkey, swarm: writSwarm })
  t.teardown(() => writer.close())

  // Wait for writer to connect and be authorized
  await writer.waitWritable()

  // Send multiple messages
  const messages = ['message 1', 'message 2', 'message 3']
  for (const msg of messages) {
    await writer.send(msg)
  }

  // Collector should receive all messages
  const received = []
  await new Promise((resolve) => {
    const unsubscribe = collector.on('message', (msg, from, ts) => {
      received.push({ msg, from, ts })
    })
    // Wait for all messages
    setTimeout(() => {
      unsubscribe()
      resolve()
    }, 10000)
  })

  t.is(received.length, 3, 'collector received all 3 messages')
  received.forEach((r, i) => {
    t.is(r.msg, messages[i], `message ${i + 1} matches`)
  })
})

// ─── unit: writer waitWritable ────────────────────────────────────────────────

test('writer waitWritable resolves when collector authorizes', async (t) => {
  const testnet = await createTestnet(3)
  const { bootstrap } = testnet
  t.teardown(() => testnet.destroy())

  const colStoragePath = tmpStorePath('wait-collector')
  const colStore = tmpStore('wait-collector-store')
  const colSwarm = await makeSwarm(bootstrap)
  t.teardown(() => Promise.all([colSwarm.destroy(), colStore.close()]))

  const collector = await createCollector(colStoragePath, { autoAuthorize: true, swarm: colSwarm })
  t.teardown(() => collector.close())

  const writStoragePath = tmpStorePath('wait-writer')
  const writStore = tmpStore('wait-writer-store')
  const writSwarm = await makeSwarm(bootstrap)
  t.teardown(() => Promise.all([writSwarm.destroy(), writStore.close()]))

  const dbKey = writStore.id
  const pubkey = collector.pubkey
  const writer = await createWriter(writStoragePath, { dbKey, pubkey, swarm: writSwarm })
  t.teardown(() => writer.close())

  // waitWritable should resolve since autoAuthorize is true
  await writer.waitWritable()
  t.ok(true, 'waitWritable resolved successfully')
})

// ─── unit: collector auto-authorize ────────────────────────────────────────────

test('collector auto-authorizes writers when autoAuthorize true', async (t) => {
  const testnet = await createTestnet(3)
  const { bootstrap } = testnet
  t.teardown(() => testnet.destroy())

  const colStoragePath = tmpStorePath('auth-collector')
  const colStore = tmpStore('auth-collector-store')
  const colSwarm = await makeSwarm(bootstrap)
  t.teardown(() => Promise.all([colSwarm.destroy(), colStore.close()]))

  const collector = await createCollector(colStoragePath, { autoAuthorize: true, swarm: colSwarm })
  t.teardown(() => collector.close())

  const writStoragePath = tmpStorePath('auth-writer')
  const writStore = tmpStore('auth-writer-store')
  const writSwarm = await makeSwarm(bootstrap)
  t.teardown(() => Promise.all([writSwarm.destroy(), writStore.close()]))

  const dbKey = writStore.id
  const pubkey = collector.pubkey
  const writer = await createWriter(writStoragePath, { dbKey, pubkey, swarm: writSwarm })
  t.teardown(() => writer.close())

  // Wait for authorization
  await writer.waitWritable()

  // Writer should be able to send messages
  const ts = await writer.send('test message')
  t.ok(typeof ts === 'string', 'send succeeded after auto-authorization')
})