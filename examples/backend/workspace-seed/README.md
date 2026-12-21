# theia-remote demo workspace

The demo's workspace **seed** — the deployer copies it ONCE into
`<data>/<id>/workspace/` while that directory is still empty
(`examples/backend/src/util.mjs` → `seedDemoWorkspace`). After the first copy it
is never read again, so your edits in the IDE survive restarts.

Search this token to see the demo's search work: DEMO-NEEDLE-7C21

Why a repo-local seed instead of an external fixture: the demo should be
self-sufficient — `git clone` + `make install` + `node examples/backend/src/host.mjs`
and every machine has something to open. The artifact itself ships NO demo
material (that is the deployer's job, not the product's).
