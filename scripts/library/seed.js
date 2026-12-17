'use strict';

/**
 * Builds the seed project from out/library.json (export.js), starting from ModelicaBaseSeed.webgmex: one concept per type of port,
 * per type of wire and per part. Ids come from names, so that a later version of the library keeps them.
 *
 *   node scripts/library/seed.js [target.webgmex]
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {open} = require('./project');
const library = require('./out/library.json');

const SEED = path.join(__dirname, '../../src/seeds/Modelica/ModelicaBaseSeed.webgmex');
// Concepts of the base seed that the library now describes in another way: arrays of ports have a size instead.
const DROPPED = ['RealVectorInput', 'IntegerVectorInput', 'BooleanVectorInput', 'Mechanical_Frame', 'MechanicalConnection', 'Mechanical_FlangeWithBearing'];
// Quantities whose value at the start can be set on the part. Others can still be set in `modifiers`.
const STARTS = {
    'Modelica.Electrical.Analog.Basic.Capacitor': ['v'], 'Modelica.Electrical.Analog.Basic.Inductor': ['i'],
    'Modelica.Mechanics.Rotational.Components.Inertia': ['phi', 'w'], 'Modelica.Mechanics.Translational.Components.Mass': ['s', 'v'],
    'Modelica.Thermal.HeatTransfer.Components.HeatCapacitor': ['T']
};
const digest = name => crypto.createHash('sha1').update(name).digest();
const relid = name => digest(name).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 7);
const guid = name => digest('guid ' + name).toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*/, '$1-$2-$3-$4-$5');

async function main() {
    const {core, root, save, write} = await open(SEED);
    const concept = {};
    Object.values(core.getAllMetaNodes(root)).forEach(node => { concept[core.getAttribute(node, 'name')] = node; });
    DROPPED.forEach(name => {
        core.deleteNode(concept[name]);
        delete concept[name];
    });
    const sheets = core.getRegistry(root, 'MetaSheets').slice();
    const used = new Set();

    function addSheet(title) {
        const SetID = 'MetaAspectSet_' + guid('sheet ' + title);
        sheets.push({SetID, order: sheets.length, title});
        core.createSet(root, SetID);
        return {SetID, count: 0};
    }
    function addConcept(name, base, parent, sheet) {
        const id = relid(name);
        if (used.has(id)) {
            throw new Error('Two concepts with the same id: ' + name);
        }
        used.add(id);
        const node = core.createNode({parent, base, relid: id, guid: guid(name)});
        const position = {x: 100 + 350 * (sheet.count % 4), y: 100 + 100 * Math.floor(sheet.count / 4)};
        sheet.count += 1;
        core.setAttribute(node, 'name', name);
        core.setRegistry(node, 'position', position);
        core.setRegistry(node, 'isAbstract', false);
        core.addMember(root, 'MetaAspectSet', node);
        core.addMember(root, sheet.SetID, node);
        core.setMemberRegistry(root, sheet.SetID, core.getPath(node), 'position', position);
        concept[name] = node;
        return node;
    }
    function declare(node, name, meta, value) {
        core.setAttributeMeta(node, name, meta);
        core.setAttribute(node, name, value);
    }

    const note = (description, more) => Object.assign({type: 'string', description}, more);
    const fixed = {readonly: true};
    declare(concept.Model, 'declarations', note('Modelica declarations at the top of the model, such as parameters and imports', {multiline: true, multilineType: 'plaintext'}), '');
    declare(concept.ComponentBase, 'Library', note('The library and version the part comes from', fixed), '');
    declare(concept.ComponentBase, 'description', note('What the part is', fixed), '');
    declare(concept.ComponentBase, 'modifiers', note('Other values in Modelica notation, such as v(start = 0, fixed = true)'), '');
    declare(concept.ComponentBase, 'prefixes', note('Modelica prefixes of the declaration, such as inner'), '');
    declare(concept.ComponentBase, 'size', note('For an array of parts: its size, such as 3 or m'), '');
    declare(concept.PortBase, 'size', note('For an array of ports: its size in terms of the parameters of the part', fixed), '');
    declare(concept.PortBase, 'conditional', {type: 'boolean', description: 'Whether a parameter of the part switches the port on', readonly: true}, false);
    declare(concept.ConnectionBase, 'srcIndex', note('For an array of ports: which one, such as [1]'), '');
    declare(concept.ConnectionBase, 'dstIndex', note('For an array of ports: which one, such as [1]'), '');

    const ports = addSheet('Ports and wires, ' + library.version);
    library.ports.forEach(port => {
        const node = concept[port.name] || addConcept(port.name, concept.PortBase, root, ports);
        core.setRegistry(node, 'connectors', port.connectors);
    });
    library.wires.forEach(wire => {
        const node = concept[wire.name] || addConcept(wire.name, concept.ConnectionBase, root, ports);
        ['src', 'dst'].forEach(end => {
            core.setPointerMetaTarget(node, end, concept[wire[end]], -1, 1);
            core.setPointerMetaLimits(node, end, 1, 1);
        });
    });

    const domains = {};
    for (const part of library.parts) {
        if (!domains[part.domain]) {
            const node = core.createNode({parent: root, base: concept.Domain, relid: relid('domain ' + part.domain), guid: guid('domain ' + part.domain)});
            core.setAttribute(node, 'name', part.domain);
            core.setRegistry(node, 'position', {x: 600, y: 100 + 60 * Object.keys(domains).length});
            domains[part.domain] = {node, sheet: addSheet(part.domain)};
        }
        const {node: domain, sheet} = domains[part.domain];
        const node = addConcept(part.name, concept.ComponentBase, domain, sheet);
        core.setAttribute(node, 'ModelicaURI', part.name);
        core.setAttribute(node, 'ShortName', part.short);
        core.setAttribute(node, 'Library', 'Modelica ' + library.version);
        core.setAttribute(node, 'description', part.description);
        if (part.prefixes) {
            core.setAttribute(node, 'prefixes', part.prefixes);
        }
        part.parameters.forEach(parameter => {
            // A parameter that has the name of an attribute every part has would hide it; it can still be set in `modifiers`.
            if (core.getAttributeNames(concept.ComponentBase).includes(parameter.name)) {
                return;
            }
            const {name, type, description, unit, value} = parameter;
            declare(node, name, Object.assign({type, description, unit}, parameter.enum && parameter.enum.includes(value) ? {enum: parameter.enum} : {}), value);
        });
        (STARTS[part.name] || []).forEach(name => {
            declare(node, 'start_' + name, {type: 'float', description: 'Value of ' + name + ' at the start'}, 0);
            declare(node, 'fixed_' + name, {type: 'boolean', description: 'Whether ' + name + ' has exactly this value at the start; otherwise it is a guess'}, false);
        });
        part.ports.forEach((port, i) => {
            const child = core.createNode({parent: node, base: concept[port.type], relid: relid(port.name), guid: guid(part.name + ' ' + port.name)});
            core.setAttribute(child, 'name', port.name);
            core.setRegistry(child, 'isAbstract', false);
            core.setRegistry(child, 'position', {x: 100 + 200 * (i % 2), y: 100 + 60 * i});
            if (port.size) {
                core.setAttribute(child, 'size', port.size);
            }
            if (port.conditional) {
                core.setAttribute(child, 'conditional', true);
            }
        });
        core.setRegistry(node, 'SVGIcon', part.svg.base);
        core.setRegistry(node, 'SVGBbox', part.svg.bbox);
        core.setRegistry(node, 'SVGPorts', part.svg.ports);
        core.setRegistry(node, 'SVGAttributes', part.svg.attributes);
    }
    core.setRegistry(root, 'MetaSheets', sheets);
    const target = process.argv[2] || path.join(__dirname, 'out/Modelica.webgmex');
    await write(target, await save('Modelica Standard Library ' + library.version));
    const metadata = {
        version: 2, MSL_version: library.version, domains: Object.keys(domains),
        portMap: Object.assign({}, ...library.ports.map(port => Object.assign({}, ...port.connectors.map(connector => ({[connector]: port.name}))))),
        canvasId: '/Z'
    };
    fs.writeFileSync(path.join(path.dirname(target), 'metadata.json'), JSON.stringify(metadata, null, 2) + '\n');
    console.log(target + ': ' + Object.keys(concept).length + ' concepts, ' + Object.keys(domains).length + ' domains');
}

main().then(() => process.exit(0), err => {
    console.error(err.stack);
    process.exit(1);
});
