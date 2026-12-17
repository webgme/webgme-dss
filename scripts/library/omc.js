'use strict';

/**
 * Runs an OpenModelica script in the official container, without network access. The library is a clone of the Modelica
 * Standard Library, mounted read-only.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const IMAGE = 'openmodelica/openmodelica:v1.27.1-minimal';
const LOAD = ['Complex.mo', 'ModelicaServices/package.mo', 'Modelica/package.mo']
    .map(file => `loadFile("/library/${file}");`).join('\n') + '\ngetErrorString();\n';

/** Runs the script in `dir` (seen as /work), where it may write files. Returns what it printed. */
module.exports = function omc(library, dir, script) {
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(path.join(dir, 'script.mos'), LOAD + script);
    const user = os.userInfo();
    const run = spawnSync('docker', ['run', '--rm', '--network', 'none', '--user', user.uid + ':' + user.gid, '-e', 'HOME=/tmp',
        '-v', path.resolve(library) + ':/library:ro', '-v', path.resolve(dir) + ':/work', '-w', '/work', IMAGE, 'omc', 'script.mos'],
    {encoding: 'utf8', maxBuffer: 1 << 30});
    if (run.status !== 0) {
        throw new Error(run.stderr || run.stdout || String(run.error));
    }
    return run.stdout;
};
