# @swargsoft/hyperlytics

Many writers, one reader. Encrypted one-way data channel built on Autobee + libsodium.

Writers can only send. Only the collector can read. Writers cannot read each other's data.

```
writer-1 ──┐
writer-2 ──┼──► Autobee (shared B-tree) ──► collector (only one who can decrypt)
writer-N ──┘
```

## Install

```sh
npm install @swargsoft/hyperlytics
```

## Collector

The collector is the single reader. It creates the database, holds the decryption key, and receives all messages.

```js
import { createCollector } from '@swargsoft/hyperlytics'

const collector = await createCollector('./collector-storage', { autoAuthorize: true })

// share these two with every writer
console.log('pubkey:', collector.pubkey)
console.log('dbKey:', collector.dbKey)

// fires for every decrypted message from any writer
collector.on('message', (msg, from, ts) => {
  console.log(`[${ts}] [${from}]`, msg)
})
```

### Options

| Option | Type | Default | Description |
|---|---|---|---|
| `autoAuthorize` | `boolean` | `false` | Automatically approve any writer that connects via protomux handshake. When `false`, call `collector.authorize(writerId)` manually. |
| `store` | `Corestore` | `null` | Existing Corestore to use. When provided, `close()` will not close it. |
| `swarm` | `Hyperswarm` | `null` | Existing Hyperswarm to use. When provided, `close()` will not destroy it and the caller is responsible for joining the Autobee discovery key. |
| `pk` | `Buffer` | `null` | 32-byte box public key. When provided together with `sk`, skips the keypair file entirely (useful for seed-derived keys). |
| `sk` | `Buffer` | `null` | 32-byte box secret key. See `pk`. |

### Methods

```js
// manually authorize a writer (when autoAuthorize: false)
await collector.authorize(writerId)

// shut down
await collector.close()
```

### Properties

```js
collector.pubkey  // hex string — share with writers
collector.dbKey   // z-base-32 string — share with writers
```

---

### Embedded mode

Pass an existing `Corestore` and `Hyperswarm` so hyperlytics shares connections with the rest of your app. The caller is responsible for joining the Autobee discovery key on the swarm.

```js
import Corestore from 'corestore'
import Hyperswarm from 'hyperswarm'
import { createCollector } from '@swargsoft/hyperlytics'

const store = new Corestore('./app-data')
const swarm = new Hyperswarm()
swarm.on('connection', (conn) => { conn.on('error', () => {}); store.replicate(conn) })

const collector = await createCollector('./app-data', { store, swarm, autoAuthorize: true })

// join the Autobee discovery key yourself
await swarm.join(collector.dbKey).flushed()
```

With seed-derived keys (no keypair file):

```js
const collector = await createCollector('./app-data', { store, swarm, pk, sk, autoAuthorize: true })
```

---

## Writer

Each writer joins the collector's database, waits to be authorized, then sends encrypted messages. Only the collector can decrypt them.

```js
import { createWriter } from '@swargsoft/hyperlytics'

// each writer needs its own unique storage path
const writer = await createWriter('./writer-storage-1', {
  dbKey: '<dbKey from collector>',
  pubkey: '<pubkey from collector>'
})

// resolves only after the writer is authorized — safe to send immediately
console.log('writer id:', writer.id)  // give this to collector if autoAuthorize is false

// send a plain string
await writer.send('hello from writer')

// send an object — auto serialized to JSON
await writer.send({ event: 'click', target: 'signup-btn', ts: Date.now() })

// shut down
await writer.close()
```

### Methods

```js
// accepts string or object
await writer.send(msg)

await writer.close()
```

### Properties

```js
writer.id  // z-base-32 writer id — give to collector for manual authorization
```

### Embedded mode

```js
const writer = await createWriter('./app-data', {
  dbKey,
  pubkey,
  store,   // existing Corestore
  swarm    // existing Hyperswarm
})
```

When `swarm` is provided, `close()` will not destroy it. The caller must join the Autobee discovery key on the swarm.

---

## Multiple writers

Every writer needs its own unique storage path. Run as many as you want against the same `dbKey` and `pubkey`:

```js
const writer1 = await createWriter('./storage-w1', { dbKey, pubkey })
const writer2 = await createWriter('./storage-w2', { dbKey, pubkey })

await writer1.send('from writer 1')
await writer2.send('from writer 2')
```

The collector receives all messages, each tagged with the sender's short id:

```
[a1b2c3d4] from writer 1
[e5f6g7h8] from writer 2
```

---

## Full example

**collector.js**
```js
import { createCollector } from '@swargsoft/hyperlytics'

const collector = await createCollector('./collector-storage', { autoAuthorize: true })

console.log('pubkey:', collector.pubkey)
console.log('dbKey:', collector.dbKey)

collector.on('message', (msg, from) => {
  console.log(`[${from}]`, msg)
})
```

**writer.js**
```js
import { createWriter } from '@swargsoft/hyperlytics'

const writer = await createWriter(`./writer-storage-${Date.now()}`, {
  dbKey: '<dbKey>',
  pubkey: '<pubkey>'
})

await writer.send('hello!')
await writer.send({ type: 'pageview', path: '/home', ts: Date.now() })
```

---

## How it works

- Each writer appends **libsodium sealed box** ciphertext to a shared Autobee
- The Autobee B-tree stores opaque ciphertext — writers relay each other's data but can't read it
- The collector holds the secret key and is the only one who can decrypt
- When `autoAuthorize: true`, writers send their id via a **protomux handshake channel** on connect — the collector calls `addWriter` automatically
- The collector keypair is **persisted to disk** so restarts don't lose the ability to decrypt old messages
- When `pk`/`sk` are passed directly (e.g. seed-derived), the keypair file is skipped entirely
- When `store`/`swarm` are passed, hyperlytics does not close them on `close()` — the caller owns them

## License

MIT © [SwargSoft](https://github.com/swargsoft)
