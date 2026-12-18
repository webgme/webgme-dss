'use strict';
/**
 * Simulates the examples in the worker image, the way SystemSimulator does: its simulate.mos template, omc, and the
 * result reader (src/common/parseSimulationData.js). Keeps only each model's _info.json and omc.log.
 *
 *   mkdir -p sweep/models sweep/run && cp $(models you want).mo sweep/models/
 *   docker run --rm --network none --user $(id -u):$(id -g) -e HOME=/tmp -v $PWD/sweep/models:/models:ro \
 *     -v $PWD/sweep/run:/run -v $PWD/scripts/library/sweep.js:/sweep.js:ro webgme-dss-worker node /sweep.js
 *
 * The models are those examples.js writes to out/mo (the ones with `same: true` in out/examples.json). Each run is
 * stopped after 2 minutes and its files limited to about 500 MB; results above 100 MB are not read.
 */
const fs = require('fs'), path = require('path'), cp = require('child_process');
const ejs = require('/usr/app/node_modules/ejs');
const {generateInfoFile} = require('/usr/app/src/common/parseSimulationData');
const tpl = fs.readFileSync('/usr/app/src/plugins/SystemSimulator/simulate.mos.ejs', 'utf8');
const out = [];
for (const file of fs.readdirSync('/models').sort()) {
    const modelName = file.replace(/\.mo$/, ''), dir = path.join('/run', modelName);
    if (fs.existsSync(path.join(dir, 'done'))) { continue; }
    fs.mkdirSync(dir, {recursive: true});
    fs.copyFileSync(path.join('/models', file), path.join(dir, file));
    fs.writeFileSync(path.join(dir, 'simulate.mos'), ejs.render(tpl, {modelName, stopTime: 1, mslVersion: '4.1.0'}));
    const t = Date.now();
    const r = cp.spawnSync('sh', ['-c', 'ulimit -f 1000000; exec omc simulate.mos'], {cwd: dir, encoding: 'utf8', timeout: 120000});
    fs.writeFileSync(path.join(dir, 'omc.log'), (r.stdout || '') + (r.stderr || ''));
    let status, vars = 0;
    let big = 0; try { big = fs.statSync(path.join(dir, modelName + '_res.csv')).size; } catch (e) {}
    try {
        if (big > 100e6) { throw new Error('too large: ' + (big / 1e6).toFixed(0) + ' MB'); }
        const json = JSON.parse(fs.readFileSync(generateInfoFile(path.join(dir, modelName)), 'utf8'));
        vars = Object.keys(json.timeSeries).length;
        status = vars > 1 ? 'ok' : 'no series';
    } catch (e) { status = r.error ? 'timeout' : /too large/.test(e.message) ? e.message.replace(/ /g, '_') : 'failed: ' + e.message.slice(0, 80); }
    let csvSize = 0; try { csvSize = fs.statSync(path.join(dir, modelName + '_res.csv')).size; } catch (e) {}
    for (const f of fs.readdirSync(dir)) { if (!/(_info\.json|omc\.log)$/.test(f)) { fs.unlinkSync(path.join(dir, f)); } }
    fs.writeFileSync(path.join(dir, 'done'), '');
    out.push({modelName, status, vars, s: (Date.now() - t) / 1000});
    console.log(status.padEnd(10), modelName, vars, (csvSize / 1e6).toFixed(1) + 'MB', ((Date.now() - t) / 1000).toFixed(1));
}
fs.writeFileSync('/run/summary.json', JSON.stringify(out, null, 1));
