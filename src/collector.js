import fs from 'bare-fs'
import Hyperswarm from 'hyperswarm'
import Corestore from 'corestore'
import Autobee from 'autobee'
import Protomux from 'protomux'
import cenc from 'compact-encoding'
import b4a from 'b4a'
import sodium from 'sodium-native'
import EventEmitter from 'bare-events'

export class Collector extends EventEmitter {
  #pk; #sk; #db; #swarm; #ownsInfra

  constructor(pk, sk, db, swarm, ownsInfra) {
    super()
    this.#pk = pk
    this.#sk = sk
    this.#db = db
    this.#swarm = swarm
    this.#ownsInfra = ownsInfra
  }

  get pubkey() { return b4a.toString(this.#pk, 'hex') }
  get dbKey() { return this.#db.id }

  async authorize(writerId) {
    await this.#db.append(b4a.from(JSON.stringify({ addWriter: writerId })))
  }

  async close() {
    await this.#db.close()
    if (this.#ownsInfra) await this.#swarm.destroy()
  }
}

// createCollector(storagePath, opts)           — standalone, owns store + swarm
// createCollector(storagePath, { store, swarm, pk, sk, ... }) — embedded, borrows infra
//
// opts.store   — existing Corestore (namespacing is done internally)
// opts.swarm   — existing Hyperswarm
// opts.pk      — 32-byte Buffer, box public key  (skips keypair file when provided)
// opts.sk      — 32-byte Buffer, box secret key  (skips keypair file when provided)
// opts.autoAuthorize — boolean (default false)
export async function createCollector(storagePath, {
  autoAuthorize = false,
  store: hostStore = null,
  swarm: hostSwarm = null,
  pk: hostPk = null,
  sk: hostSk = null
} = {}) {
  const ownsInfra = !hostSwarm

  // ── keypair ───────────────────────────────────────────────────────────────
  // If caller supplies pk+sk (e.g. seed-derived), skip the file entirely.
  const pk = b4a.allocUnsafe(sodium.crypto_box_PUBLICKEYBYTES)
  const sk = b4a.allocUnsafe(sodium.crypto_box_SECRETKEYBYTES)

  if (hostPk && hostSk) {
    hostPk.copy(pk)
    hostSk.copy(sk)
  } else {
    const keypairFile = `${storagePath}-keypair.bin`
    if (fs.existsSync(keypairFile)) {
      const saved = fs.readFileSync(keypairFile)
      saved.copy(pk, 0, 0, sodium.crypto_box_PUBLICKEYBYTES)
      saved.copy(sk, 0, sodium.crypto_box_PUBLICKEYBYTES)
    } else {
      sodium.crypto_box_keypair(pk, sk)
      const buf = b4a.allocUnsafe(sodium.crypto_box_PUBLICKEYBYTES + sodium.crypto_box_SECRETKEYBYTES)
      pk.copy(buf, 0)
      sk.copy(buf, sodium.crypto_box_PUBLICKEYBYTES)
      fs.writeFileSync(keypairFile, buf)
    }
  }

  const lastKeyPerWriter = new Map()
  const ref = { collector: null }

  async function apply(nodes, view, host) {
    for (const node of nodes) {
      try {
        const op = JSON.parse(b4a.toString(node.value))
        if (op.addWriter) { await host.addWriter(op.addWriter); continue }
        if (op.requestWriter && autoAuthorize) { await host.addWriter(op.requestWriter); continue }
        const batch = view.write()
        batch.tryPut(b4a.from(op.key), b4a.from(op.value))
        await batch.flush()
      } catch { /* skip malformed nodes */ }
    }
  }

  async function update(view) {
    for await (const entry of view.createReadStream()) {
      const key = b4a.toString(entry.key)
      const prefix = key.slice(0, key.indexOf('/'))
      const last = lastKeyPerWriter.get(prefix)
      if (last !== undefined && key <= last) continue
      lastKeyPerWriter.set(prefix, key)

      const ciphertext = b4a.from(b4a.toString(entry.value), 'hex')
      const plaintext = b4a.allocUnsafe(ciphertext.length - sodium.crypto_box_SEALBYTES)
      if (!sodium.crypto_box_seal_open(plaintext, ciphertext, pk, sk)) continue

      let msg
      try { msg = JSON.parse(b4a.toString(plaintext)) }
      catch { msg = b4a.toString(plaintext) }

      ref.collector.emit('message', msg, prefix, new Date().toLocaleString())
    }
  }

  const store = hostStore || new Corestore(storagePath)
  const swarm = hostSwarm || new Hyperswarm()
  const db = new Autobee(store, null, { apply, update, optimistic: false })
  await db.ready()

  swarm.on('connection', (conn) => {
    db.replicate(conn)
    if (!autoAuthorize) return
    const mux = Protomux.from(conn)
    mux.pair({ protocol: 'hyperlytics-auth' }, async () => {
      const channel = mux.createChannel({
        protocol: 'hyperlytics-auth',
        handshake: cenc.string,
        onopen (writerId) {
          if (writerId) ref.collector.authorize(writerId).catch(() => {})
          channel.close()
        }
      })
      if (channel) channel.open('')
    })
  })

  // Only join the swarm topic when we own the swarm.
  // When embedded, the host app manages swarm joins.
  if (ownsInfra) await swarm.join(db.discoveryKey).flushed()

  ref.collector = new Collector(pk, sk, db, swarm, ownsInfra)
  return ref.collector
}
