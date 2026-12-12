# hyperlytics

Many writers, one reader. Encrypted one-way data channel built on Autobee + libsodium.

Writers can only send. Only the collector can read. Writers cannot read each other's data.

## Install

```sh
npm install hyperlytics
```

## API

### `createCollector(storagePath, [options])`

| Option | Default | Description |
|---|---|---|
| `autoAuthorize` | `true` | Automatically approve any writer that joins. Set to `false` to require explicit `collector.authorize(writerId)` calls. |

```js
import { createCollector } from 'hyperlytics'

const collector = await createCollector('./storage')

console.log(collector.pubkey)  // share with writers
console.log(collector.dbKey)   // share with writers

collector.on('message', (msg, from) => {
  console.log(`[${from}]`, msg)  // msg is string or parsed object
})

// only needed when autoAuthorize: false
await collector.authorize(writerId)
```

### `createWriter(storagePath, { dbKey, pubkey })`

```js
import { createWriter } from 'hyperlytics'

const writer = await createWriter('./storage', { dbKey, pubkey })

console.log(writer.id)  // give to collector if autoAuthorize is false

await writer.send('hello')                          // plain string
await writer.send({ event: 'click', ts: Date.now() }) // object — auto serialized
```

## Run the examples

```sh
# terminal 1
cd example && bare collector.js

# terminal 2
bare writer.js <dbKey> <pubkey>
```
