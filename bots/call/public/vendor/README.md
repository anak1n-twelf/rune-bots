# Voice libraries

The call page loads these from here, never from a CDN, and only when a call that needs them starts. They are the files
published on npm, taken from packages whose integrity hash matched the registry's.

| File | From | Used by |
| --- | --- | --- |
| `livekit-client.mjs` | `livekit-client@2.26.2`, `dist/livekit-client.esm.mjs`, unchanged | Fish Audio, ElevenLabs |
| `elevenlabs-client.mjs` | `@elevenlabs/client@0.16.0`, `dist/lib.modern.js`; its import of `livekit-client` points at the file above | ElevenLabs |

Package integrity:

- `livekit-client@2.26.2`: `sha512-SfY8Z/chzonpng1fyRxrzBOwJXeOMf2eDdlaTvKa8Bm8E35c8hPEzDCRT2YiUqQr1lWXPFiW3nWTlhrWWB2TjQ==`
- `@elevenlabs/client@0.16.0`: `sha512-OI+BM2x5FUH0TTlmRgbvdCKpYFWc8buRHHY/nm2KJ7xxKd9BS1Y9dpCcrrgU8p+jrORq+mgmTgYchBhcgOYj0A==`

SHA-256 of the files here (checked by `test/vendor.test.mjs`):

- `livekit-client.mjs`: `c4b7c368fd22a78658b8682b56e0c3c9d363aaa009191418a826c976f2ca6574`
- `elevenlabs-client.mjs`: `11fba07546293ebdebc67a8302548dafce2cd0fd592a92e5e2b57fba52ceeb56`

To update one, replace the file and both hashes. Licences of the libraries and of what they bundle: `LICENSES.txt`.
