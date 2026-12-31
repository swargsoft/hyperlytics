import Hyperswarm from 'hyperswarm'
import Corestore from 'corestore'
import Autobee from 'autobee'
import Protomux from 'protomux'
import cenc from 'compact-encoding'
import b4a from 'b4a'
import sodium from 'sodium-native'

export class Writer {
  #db; #swarm; #collectorPk; #counter; #ownsInfra

  constructor(db, swarm, collectorPk, ownsInfra) {
    this.#db = db
    this.#swarm = swarm
    this.#collectorPk = collectorPk
    this.#counter = 0
    this.#ownsInfra = ownsInfra
  }

  get id() { return this.#db.local.id }
  get writable() { return this.#db.writable }

  // Resolves once the collector has authorized this writer.
  async waitWritable() {
    if (this.#db.writable) return
    await new Promise((resolve) => this.#db.once('writable', resolve))
  }

  async send(msg) {
    const ts = new Date().toLocaleString()
    const text = typeof msg === 'string' ? msg : JSON.stringify(msg)
    const plain = b4a.from(text)
    const ciphertext = b4a.allocUnsafe(plain.length + sodium.crypto_box_SEALBYTES)
    sodium.crypto_box_seal(ciphertext, plain, this.#collectorPk)
    const key = `${this.id.slice(0, 8)}/${String(this.#counter++).padStart(6, '0')}`
    await this.#db.append(b4a.from(JSON.stringify({ key, value: b4a.toString(ciphertext, 'hex') })))
    return ts
  }

  async close() {
    await this.#db.close()
    if (this.#ownsInfra) await this.#swarm.destroy()
  }
}

// createWriter(storagePath, { dbKey, pubkey })                    — standalone
// createWriter(storagePath, { dbKey, pubkey, store, swarm })      — embedded
//
// opts.store  — existing Corestore
// opts.swarm  — existing Hyperswarm
export async function createWriter(storagePath, { dbKey, pubkey, store: hostStore = null, swarm: hostSwarm = null }) {
  if (!dbKey || !pubkey) throw new Error('dbKey and pubkey are required')

  const ownsInfra = !hostSwarm
  const collectorPk = b4a.from(pubkey, 'hex')

  async function apply(nodes, view, host) {
    for (const node of nodes) {
      try {
        const op = JSON.parse(b4a.toString(node.value))
        if (op.addWriter) { await host.addWriter(op.addWriter); continue }
        const batch = view.write()
        batch.tryPut(b4a.from(op.key), b4a.from(op.value))
        await batch.flush()
      } catch { /* skip malformed nodes */ }
    }
  }

  const store = hostStore || new Corestore(storagePath)
  const swarm = hostSwarm || new Hyperswarm()
  const db = new Autobee(store, dbKey, { apply, optimistic: false })
  await db.ready()

  swarm.on('connection', (conn) => {
    db.replicate(conn)
    const mux = Protomux.from(conn)
    const channel = mux.createChannel({
      protocol: 'hyperlytics-auth',
      handshake: cenc.string
    })
    if (channel) channel.open(db.local.id)
  })

  // Always join the discovery key — ownsInfra only controls teardown.
  // When a host swarm is passed the caller may also join it, which is fine;
  // duplicate joins on the same topic are deduplicated by Hyperswarm.
  swarm.join(db.discoveryKey)

  await swarm.flush()
  await db.update()

  // Return immediately — caller can check writer.writable or await writer.waitWritable()
  // This avoids blocking when authorization happens out-of-band (e.g. hypersub bootstrap).
  return new Writer(db, swarm, collectorPk, ownsInfra)
}
