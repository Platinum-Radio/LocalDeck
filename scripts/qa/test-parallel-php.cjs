// Run only on two disposable, stopped test runtimes, never on a user's installation.
const {RuntimeManager} = require('../../dist-electron/runtime.js');
const {realpathSync, readFileSync} = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

async function run() {
  const name = process.argv[2];
  assert.match(name || '', /^qa\d+-[a-f0-9]{8}$/);
  const base = path.join(realpathSync(path.resolve(__dirname, '../..')), '.validation', name);
  const apps = [];
  try {
    for (const [index, folder] of ['native', 'health'].entries()) {
      const dir = path.join(base, folder);
      assert.equal(realpathSync.native(dir), dir);
      const state = JSON.parse(readFileSync(path.join(dir, 'state.json'), 'utf8'));
      assert.equal(state.settings.runtimeMode, 'application');
      const app = new RuntimeManager(dir, {allowSimulation:false});
      assert.equal(app.snapshot().settings.simulationMode, false);
      apps.push(app);
      const ports = {mysql:25320+index, php:29100+index*20, phpmyadmin:28101+index};
      for (const [id,port] of Object.entries(ports)) {
        app.updateServicePort(id,port);
        await app.toggleService(id);
        const svc = app.snapshot().services.find(s=>s.id===id);
        assert.equal(svc.status,'running',folder+' / '+id);
        assert.equal(svc.health,'healthy',folder+' / '+id);
      }
    }
    for (const index of [0,1,0]) {
      const result = await fetch('http://127.0.0.1:'+(28101+index)+'/', {
        signal: AbortSignal.timeout(10000), redirect:'error'
      });
      assert.equal(result.status,200);
      const html = await result.text();
      assert.ok(/phpMyAdmin/i.test(html) && /server_databases|server\/databases|server-databases/i.test(html),
        'Expected logged-in phpMyAdmin on instance '+index);
      assert.ok(!/input_username|pma_username|mysqli::real_connect/i.test(html));
      assert.ok(html.includes(':'+(25320+index)), 'Expected the database port of instance '+index);
    }
    console.log('OK: 2 x MySQL + FastCGI + phpMyAdmin; checked A/B/A against independent SQL ports.');
  } finally {
    const results = await Promise.allSettled(apps.map(app=>app.shutdown()));
    for (const result of results) if(result.status==='rejected') throw result.reason;
  }
}
run().catch(error=>{console.error(error.message);process.exitCode=1;});
