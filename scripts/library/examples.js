'use strict';

/**
 * Builds the example models of the Modelica Standard Library in the studio's project, and has OpenModelica compare what the
 * studio's code generator writes with the original. Both are expanded to single variables and equations, and these must be the same,
 * values included. An example that cannot be drawn is left out with the reason.
 *
 *   node scripts/library/examples.js <library> [part of a name]      writes out/Examples.webgmex and out/examples.json
 */
const fs = require('fs');
const path = require('path');
const omc = require('./omc');
const {open} = require('./project');
const {components, lineage, isConnector, sizeOf} = require('./instance');
const {still} = require('./icons');

const OUT = path.join(__dirname, 'out');

/** Modifiers as getModelInstance gives them, as Modelica text: (R = 2, v(start = 0)). */
function modifierText(modifiers) {
    return Object.entries(modifiers).filter(([key]) => !['$value', 'final', 'each', '$type'].includes(key)).map(([name, value]) => {
        const prefix = (value && value.each ? 'each ' : '') + (value && value.final ? 'final ' : '');
        if (typeof value !== 'object') {
            return /^\s*redeclare\b/.test(value) ? String(value) : name + ' = ' + value;
        }
        const inner = modifierText(value);
        return prefix + name + (inner ? '(' + inner + ')' : '') + (value.$value !== undefined ? ' = ' + value.$value : '');
    }).join(', ');
}

const typeName = type => (typeof type === 'string' ? type : type.name);

function declaration(component) {
    const prefixes = component.prefixes || {};
    const given = component.modifiers;
    const value = typeof given === 'object' ? given.$value : given;
    const inner = typeof given === 'object' ? modifierText(given) : '';
    return [prefixes.inner && 'inner', prefixes.outer && 'outer', prefixes.final && 'final', prefixes.variability, prefixes.direction, typeName(component.type),
        component.name + (sizeOf(component) && '[' + sizeOf(component) + ']') + (inner ? '(' + inner + ')' : '') +
        (value !== undefined ? ' = ' + value : '')].filter(Boolean).join(' ') + ';';
}

/** {parts, wires, declarations} of an example, or {refused}. */
function read(type, known) {
    const refuse = refused => ({name: type.name, refused});
    const result = {name: type.name, parts: [], wires: [], declarations: []};
    for (const layer of lineage(type)) {
        for (const element of layer.elements || []) {
            if (element.$kind === 'extends' && element.modifiers && Object.keys(element.modifiers).length) {
                return refuse('changes what it inherits');
            }
        }
        (layer.imports || []).forEach(item => result.declarations.push('import ' + (item.shortName ? item.shortName + ' = ' : '') + item.path + ';'));
    }
    for (const component of components(type)) {
        const name = typeName(component.type);
        if (known.has(name)) {
            if (component.condition !== undefined) {
                return refuse('has a part that is there only under a condition');
            }
            result.parts.push({
                type: name, name: component.name, size: sizeOf(component),
                prefixes: component.prefixes && component.prefixes.inner ? 'inner' : '', modifiers: component.modifiers || {},
                placement: component.annotation && component.annotation.Placement && component.annotation.Placement.transformation
            });
        } else if (typeof component.type === 'object' && (isConnector(component.type) || /^(model|block|class)$/.test(component.type.restriction))) {
            return refuse('has a part that is not in the library: ' + (isConnector(component.type) ? 'a port of its own' : name));
        } else {
            result.declarations.push(declaration(component));
        }
    }
    for (const layer of lineage(type)) {
        for (const {lhs, rhs} of layer.connections || []) {
            const ends = [lhs, rhs].map(({parts}) => parts.map(part => [part.name, part.subscripts ? '[' + part.subscripts.map(item => (typeof item === 'object' ?
                (item.$kind === 'cref' ? item.parts.map(one => one.name).join('.') : '?') : item)).join(', ') + ']' : '']));
            if (ends.some(end => end.length !== 2 || end[0][1] || end[1][1].includes('?'))) {
                return refuse('wires something other than a port of a part');
            }
            result.wires.push(ends.map(([part, port]) => ({part: part[0], port: port[0], index: port[1]})));
        }
    }
    result.declarations = [...new Set(result.declarations)];
    return result.parts.length ? result : refuse('has no parts');
}

/**
 * An expanded model as a set of lines that does not depend on the order of parts, wires and terms: what is equal because of
 * a wire becomes one group, sums of flows have their terms in order, and OpenModelica's running numbers ($i12) are dropped.
 */
function normal(text, name) {
    const parent = new Map();
    const find = item => {
        while (parent.has(item) && parent.get(item) !== item) {
            item = parent.get(item);
        }
        return item;
    };
    const lines = text.replace(/\$i\d+/g, '$$i').replace(/ "(?:\\[^]|[^"\\])*";/g, ';').split('\n').map(line => line.trim().split(name + '.').join(''))
        .filter(line => line && !/^(class|model|end) \S+;?( |$)/.test(line)).filter(line => {
            const alias = /^([\w.[\],]+) = ([\w.[\],]*[A-Za-z_][\w.[\],]*);$/.exec(line);
            if (alias && !/^(true|false)$/.test(alias[2])) {
                const [a, b] = [find(alias[1]), find(alias[2])];
                parent.set(a, a).set(b, a);
                return false;
            }
            return true;
        }).map(line => (/^[^()]* = 0\.0;$/.test(line) ? line.replace(/^(.*) = 0\.0;$/, (match, sum) =>
            sum.replace(/ - /g, ' + -').split(' + ').sort().join(' + ') + ' = 0.0;') : line));
    const groups = new Map();
    [...parent.keys()].forEach(item => groups.set(find(item), (groups.get(find(item)) || []).concat(item)));
    return lines.concat([...groups.values()].map(group => [...new Set(group)].sort().join(' = '))).sort();
}

async function main() {
    const [,, library, only = ''] = process.argv;
    const {core, root, project, config, logger, save, write} = await open(path.join(OUT, 'Modelica.webgmex'));
    const concept = {};
    const known = new Map();
    const wires = new Map();
    for (const node of Object.values(core.getAllMetaNodes(root))) {
        const name = core.getAttribute(node, 'name');
        concept[name] = node;
        if (core.getAttribute(node, 'ModelicaURI')) {
            known.set(name, node);
        }
        ['src', 'dst'].forEach(end => Object.keys(core.getPointerMeta(node, end) || {}).filter(key => key.startsWith('/')).forEach(target => {
            wires.set(end + target, (wires.get(end + target) || []).concat(name));
        }));
    }

    const names = [...new Set(omc(library, OUT, 'getClassNames(Modelica, recursive=true, qualified=true, sort=false);\n').match(/Modelica\.[^,}\s]+/g))]
        .filter(name => /\.Examples\./.test(name) && !/\.(Utilities|BaseClasses|ExampleTemplates|Internal|Components)\./.test(name) && name.includes(only));
    const raw = path.join(OUT, 'examples');
    fs.rmSync(raw, {recursive: true, force: true});
    fs.mkdirSync(raw);
    omc(library, OUT, names.map(name => `if (isModel(${name}) or isBlock(${name})) and not isPartial(${name}) then\n` +
        `  writeFile("examples/${name}.json", getModelInstance(${name}));\nend if;`).join('\n') + '\n');
    const examples = names.filter(name => fs.existsSync(path.join(raw, name + '.json')))
        .map(name => read(JSON.parse(fs.readFileSync(path.join(raw, name + '.json'), 'utf8')), known));

    for (const example of examples.filter(item => !item.refused)) {
        const ports = new Map();
        const model = core.createNode({parent: root, base: concept.Model});
        core.setAttribute(model, 'name', example.name.split('.').slice(1).filter(part => part !== 'Examples').join('_'));
        core.setAttribute(model, 'declarations', example.declarations.join('\n'));
        for (const [i, part] of example.parts.entries()) {
            const node = core.createNode({parent: model, base: known.get(part.type)});
            const own = {};
            const other = {};
            Object.entries(typeof part.modifiers === 'object' ? part.modifiers : {}).forEach(([name, value]) => {
                const start = value && value.start !== undefined && Number.isFinite(Number(value.start)) && core.getAttributeMeta(node, 'start_' + name) &&
                    Object.keys(value).every(key => key === 'start' || key === 'fixed') && /^(true|false|undefined)$/.test(value.fixed);
                if (start) {
                    own['start_' + name] = Number(value.start);
                    if (value.fixed !== undefined) {
                        own['fixed_' + name] = value.fixed === 'true';
                    }
                    return;
                }
                const meta = !['name', 'size', 'prefixes', 'modifiers', 'description'].includes(name) && core.getAttributeMeta(node, name);
                const plain = typeof value !== 'object' ? String(value) : undefined;
                const typed = !meta || plain === undefined ? undefined : (meta.type === 'boolean' ? {true: true, false: false}[plain] :
                    meta.type === 'string' ? (!meta.enum || meta.enum.includes(plain) ? plain : undefined) : Number.isFinite(Number(plain)) ? Number(plain) : undefined);
                if (meta && typed !== undefined && !/^\s*redeclare/.test(plain)) {
                    own[name] = typed;
                } else {
                    other[name] = value;
                }
            });
            core.setAttribute(node, 'name', part.name);
            Object.entries(own).forEach(([name, value]) => core.setAttribute(node, name, value));
            core.setAttribute(node, 'modifiers', modifierText(other));
            core.setAttribute(node, 'size', part.size);
            core.setAttribute(node, 'prefixes', part.prefixes);
            const extent = part.placement && still(part.placement.extent);
            const origin = part.placement && still(part.placement.origin) || [0, 0];
            core.setRegistry(node, 'position', Array.isArray(extent) && extent.flat().every(Number.isFinite) ?
                {x: Math.round(400 + 4 * (origin[0] + Math.min(extent[0][0], extent[1][0]))), y: Math.round(400 - 4 * (origin[1] + Math.max(extent[0][1], extent[1][1])))} :
                {x: 100 + 160 * (i % 5), y: 100 + 130 * Math.floor(i / 5)});
            for (const child of await core.loadChildren(node)) {
                ports.set(part.name + '.' + core.getAttribute(child, 'name'), child);
            }
        }
        // Modelica may chain inputs: the source, then input to input. Here each input gets a wire from the source.
        const key = end => end.part + '.' + end.port + end.index;
        const kindOf = end => (ports.has(end.part + '.' + end.port) ? core.getAttribute(core.getMetaType(ports.get(end.part + '.' + end.port)), 'name') : '');
        const isChain = wire => wire.every(end => /Input$/.test(kindOf(end)));
        const source = new Map();
        const follow = (from, to) => {
            const origin = /Output$/.test(kindOf(from)) ? from : source.get(key(from));
            if (origin && /Input$/.test(kindOf(to)) && !source.has(key(to))) {
                source.set(key(to), origin);
                return true;
            }
            return false;
        };
        while (example.wires.filter(([a, b]) => follow(a, b) || follow(b, a)).length) { /* until nothing new */ }
        const driven = new Set(example.wires.filter(wire => !isChain(wire)).flat().map(key));
        const chained = example.wires.filter(isChain).flat().filter(end => source.has(key(end)) && !driven.has(key(end)) && driven.add(key(end)));
        example.wires = example.wires.filter(wire => !isChain(wire) || !wire.every(end => source.has(key(end))))
            .concat(chained.map(end => [source.get(key(end)), end]));
        for (const wire of example.wires) {
            const ends = wire.map(end => ports.get(end.part + '.' + end.port));
            const fit = ends.every(Boolean) && [[0, 1], [1, 0]].map(([a, b]) => {
                const [from, to] = [ends[a], ends[b]].map(end => core.getPath(core.getMetaType(end)));
                return [a, b, (wires.get('src' + from) || []).find(name => (wires.get('dst' + to) || []).includes(name))];
            }).find(item => item[2]);
            if (!fit) {
                example.refused = 'no wire fits: ' + wire.map((end, i) => end.part + '.' + end.port + (ends[i] ? '' : ' (no such port)')).join(' - ');
                break;
            }
            const node = core.createNode({parent: model, base: concept[fit[2]]});
            [['src', fit[0]], ['dst', fit[1]]].forEach(([end, at]) => {
                core.setPointer(node, end, ends[at]);
                core.setAttribute(node, end + 'Index', wire[at].index);
            });
        }
        if (example.refused) {
            core.deleteNode(model);
        } else {
            example.path = core.getPath(model);
            example.model = core.getAttribute(model, 'name');
        }
    }

    // The studio's generator writes each model; OpenModelica checks it beside the original.
    const built = examples.filter(item => item.path);
    let commitHash = await save('Examples of the Modelica Standard Library');
    await project.createBranch('master', commitHash);
    config.plugin.allowServerExecution = true;
    const PluginCliManager = require('webgme-engine/src/plugin/climanager');
    const manager = new PluginCliManager(project, logger, config);
    const mo = path.join(OUT, 'mo');
    fs.rmSync(mo, {recursive: true, force: true});
    fs.mkdirSync(mo);
    for (const example of built) {
        const result = await new Promise((resolve, reject) => manager.executePlugin('ModelicaCodeGenerator', {},
            {project, commitHash, branchName: 'master', activeNode: example.path, activeSelection: []}, (err, done) => (err ? reject(err) : resolve(done))));
        fs.writeFileSync(path.join(mo, example.model + '.mo'), Buffer.from(await manager.blobClient.getObject(result.artifacts[0])));
    }
    const answer = omc(library, OUT, built.map(({name, model}) => [['original', name], ['ours', model]].map(([which, type]) =>
        (which === 'ours' ? `loadFile("mo/${model}.mo"); ` : '') + `writeFile("mo/${model}.${which}", instantiateModel(${type})); ` +
        `print("\\n@@ ${model} ${which}\\n" + getErrorString());`).join('\n')).join('\n') + '\n');
    const expanded = (model, which) => {
        const said = (answer.split(`@@ ${model} ${which}\n`)[1] || '').split('@@ ')[0];
        const lines = normal(fs.readFileSync(path.join(mo, model + '.' + which), 'utf8'), which === 'ours' ? model : built.find(item => item.model === model).name);
        return {lines, error: (/Error:[^\n]*/.exec(said) || [''])[0]};
    };
    built.forEach(example => {
        const [original, ours] = ['original', 'ours'].map(which => expanded(example.model, which));
        const [missing, added] = [[original, ours], [ours, original]].map(([a, b]) => a.lines.filter(line => !b.lines.includes(line)));
        example.lines = original.lines.length;
        example.same = original.lines.length > 0 && !missing.length && !added.length && original.lines.length === ours.lines.length;
        if (!example.same) {
            example.refused = !original.lines.length ? 'OpenModelica does not expand the original either' :
                !ours.lines.length ? 'OpenModelica refuses the copy: ' + ours.error.slice(0, 160) :
                    `differs when expanded: ${missing.length} lines missing, ${added.length} added, such as ` + [missing[0], added[0]].map(line => String(line).slice(0, 90)).join('  /  ');
        }
    });
    for (const example of built.filter(item => !item.same)) {
        core.deleteNode(await core.loadByPath(root, example.path));
    }
    await write(path.join(OUT, 'Examples.webgmex'), await save('Examples of the Modelica Standard Library'));
    fs.writeFileSync(path.join(OUT, 'examples.json'), JSON.stringify(examples.map(({name, refused, parts, wires: drawn, same, lines, model}) =>
        ({name, model, refused, parts: parts && parts.length, wires: drawn && drawn.length, same, lines})), null, 1));
    const reasons = {};
    examples.filter(item => item.refused).forEach(({refused, name}) => {
        const reason = refused.split(':')[0];
        (reasons[reason] = reasons[reason] || []).push(name + ': ' + refused.split(':').slice(1).join(':'));
    });
    console.log(`${examples.length} examples, ${built.length} drawn, ${examples.filter(item => item.same).length} the same as the original for OpenModelica`);
    Object.entries(reasons).sort((a, b) => b[1].length - a[1].length).forEach(([reason, list]) =>
        console.log('## ' + list.length + ' ' + reason + '\n     ' + list.slice(0, process.env.ALL ? 400 : 6).join('\n     ')));
}

main().then(() => process.exit(0), err => {
    console.error(err.stack);
    process.exit(1);
});
