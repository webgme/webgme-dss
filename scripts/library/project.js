'use strict';

/** A WebGME project in memory: opened from a seed file, changed, and written to another. */
const AdmZip = require('adm-zip');
const webgme = require('webgme-engine');
const config = require('../../config');

// Nothing here is served to anyone: no users, no database.
config.authentication.enable = false;

async function open(file) {
    const quiet = () => {};
    const logger = {debug: quiet, info: quiet, log: quiet, warn: quiet, error: console.error, fork: () => logger, forkWithOptions: () => logger};
    webgme.addToRequireJsPaths(config);
    const Core = webgme.requirejs('common/core/coreQ');
    const storageUtils = webgme.requirejs('common/storage/util');
    const Auth = require('webgme-engine/src/server/middleware/auth/memorygmeauth');
    const Memory = require('webgme-engine/src/server/storage/memory');
    const Storage = require('webgme-engine/src/server/storage/safestorage');
    const username = config.authentication.guestAccount;
    const auth = new Auth(null, config);
    await auth.connect();
    const storage = new Storage(new Memory(logger, config), logger, config, auth);
    await storage.openDatabase();
    const seed = JSON.parse(new AdmZip(file).readAsText('project.json'));
    const project = await storage.createProject({projectName: 'Library', username});
    project.setUser(username);
    const {hash} = await storageUtils.insertProjectJson(project, seed, {commitMessage: 'seed'});
    const core = new Core(project, {globConf: config, logger});
    const root = await core.loadRoot(seed.rootHash);
    return {
        core, root, project, config, logger,
        async save(message) {
            const {rootHash, objects} = core.persist(root);
            return (await project.makeCommit(null, [hash], rootHash, objects, message)).hash;
        },
        async write(target, commitHash) {
            const zip = new AdmZip();
            zip.addFile('project.json', Buffer.from(JSON.stringify(await storageUtils.getProjectJson(project, {commitHash}))));
            zip.writeZip(target);
        }
    };
}

module.exports = {open};
