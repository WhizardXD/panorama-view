# Tests

Runs the add-on's background page (`src/background/`) in Node against a fake
Firefox WebExtension API (`fakebrowser.mjs`), including native tab group
behaviour (groups stay contiguous; Firefox removes a group once it's empty).

```bash
node --import ./test/register.mjs test/run.mjs                 # everything
node --import ./test/register.mjs test/run.mjs issue-149.mjs   # one file
node --import ./test/register.mjs test/run.mjs migrate         # one scenario
```

Add scenarios in `test/scenarios/<topic>.mjs`, exporting `scenarios`: an
object of async functions. Each starts with `setup()` (fresh fake browser),
arranges state with the helpers in `lib.mjs` and the `b._addWindow`,
`b._addTab`, `b._userGroup`... helpers of the fake, calls `boot()`, then
asserts. Each scenario runs in its own process.
