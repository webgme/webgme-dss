'use strict';

/**
 * Exports every part of the Modelica Standard Library that can be put on a canvas: its ports, parameters and picture. The types
 * of ports, and of the wires between them, are worked out from the definitions of the connectors.
 *
 *   git clone --depth 1 --branch v4.1.0 https://github.com/modelica/ModelicaStandardLibrary.git <library>
 *   node scripts/library/export.js <library>      writes out/library.json
 */
const fs = require('fs');
const path = require('path');
const omc = require('./omc');
const {components, lineage, basic, text, isConnector, isPublic, sizeOf} = require('./instance');
const {draw, still} = require('./icons');

const OUT = path.join(__dirname, 'out');
const NO_PARTS = /\.(Examples|UsersGuide|Icons|BaseClasses|Utilities|Internal|Interfaces)(\.|$)|^Modelica\.(Units|Constants|Math|Media|ComplexMath|Utilities)\b/;
// Port types that the 2018 library had, so that projects and plugins which name them go on working.
const KNOWN = {
    'Modelica.Electrical.Analog.Interfaces.PositivePin': ['Pin', 'ElectricalConnection'],
    'Modelica.Mechanics.Rotational.Interfaces.Flange_a': ['Rotational_Flange', 'MechanicsRotationalConnection'],
    'Modelica.Mechanics.Translational.Interfaces.Flange_a': ['Translational_Flange', 'MechanicsTranslationalConnection'],
    'Modelica.Thermal.HeatTransfer.Interfaces.HeatPort_a': ['HeatPort', 'HeatFlow'],
    'Modelica.Thermal.FluidHeatFlow.Interfaces.FlowPort_a': ['FlowPort', 'FluidHeatFlow'],
    'Modelica.Blocks.Interfaces.RealInput': ['RealInput', ''], 'Modelica.Blocks.Interfaces.RealOutput': ['RealOutput', 'RealValueFlow'],
    'Modelica.Blocks.Interfaces.BooleanInput': ['BooleanInput', ''], 'Modelica.Blocks.Interfaces.BooleanOutput': ['BooleanOutput', 'BooleanValueFlow'],
    'Modelica.Blocks.Interfaces.IntegerInput': ['IntegerInput', ''], 'Modelica.Blocks.Interfaces.IntegerOutput': ['IntegerOutput', 'IntegerValueFlow'],
    'Modelica.ComplexBlocks.Interfaces.ComplexInput': ['ComplexInput', ''], 'Modelica.ComplexBlocks.Interfaces.ComplexOutput': ['ComplexOutput', 'ComplexValueFlow']
};

function listParts(library) {
    const all = [...new Set(omc(library, OUT, 'getClassNames(Modelica, recursive=true, qualified=true, sort=false);\n').match(/Modelica\.[^,}\s]+/g))]
        .filter(name => !NO_PARTS.test(name));
    const answer = omc(library, OUT, all.map(name => `print("${name} " + getClassRestriction(${name}) + (if isPartial(${name}) then " partial" else "") + "\\n");`).join('\n'));
    return answer.split('\n').filter(line => /^\S+ (model|block)$/.test(line)).map(line => line.split(' ')[0]);
}

/** The connectors that a class uses, also inside other connectors. */
function connectorNames(type, names) {
    for (const component of components(type)) {
        if (isConnector(component.type)) {
            names.add(component.type.name);
            connectorNames(component.type, names);
        }
    }
    return names;
}

/** Asks for each connector by itself, since inside a part OpenModelica shortens what it has described before. */
function readConnectors(library, types) {
    const connectors = new Map();
    const names = new Set();
    types.forEach(type => connectorNames(type, names));
    for (let open = [...names]; open.length; open = [...names].filter(name => !connectors.has(name))) {
        omc(library, OUT, open.map(name => `writeFile("raw/${name}.json", getModelInstance(${name}));`).join('\n') + '\n');
        open.forEach(name => {
            connectors.set(name, JSON.parse(fs.readFileSync(path.join(OUT, 'raw', name + '.json'), 'utf8')));
            connectorNames(connectors.get(name), names);
        });
    }
    return connectors;
}

/** What a connector carries. Modelica lets two connectors meet when this is the same, apart from input and output. */
function contents(type, connectors, turn) {
    const full = connectors.get(type.name) || type;
    const flip = direction => (turn ? {input: 'output', output: 'input'}[direction] || direction : direction) || '';
    const direction = [...lineage(full)].map(layer => layer.prefixes && layer.prefixes.direction).filter(Boolean).pop();
    const variables = [...components(full)].map(component => {
        const prefixes = component.prefixes || {};
        const inner = isConnector(component.type) ? contents(component.type, connectors, turn) : basic(component.type).name;
        return [component.name, flip(prefixes.direction), prefixes.connector || '', inner, sizeOf(component)].join(' ');
    });
    return flip(direction) + '(' + (variables.length ? variables.sort().join('; ') : basic(full).name) + ')' +
        (full.restriction.startsWith('expandable') ? ' expandable' : '');
}

function portTypes(connectors, used) {
    const groups = new Map();
    [...used].sort().forEach(name => {
        const type = connectors.get(name);
        const key = contents(type, connectors, false);
        if (!groups.has(key)) {
            groups.set(key, {key, other: contents(type, connectors, true), connectors: []});
        }
        groups.get(key).connectors.push(name);
    });
    const taken = new Set();
    groups.forEach(group => {
        const known = group.connectors.map(name => KNOWN[name]).find(Boolean);
        const parts = group.connectors[0].split('.').filter(part => !['Modelica', 'Interfaces', 'Electrical', 'Magnetic', 'Mechanics'].includes(part));
        let name = known ? known[0] : parts.join('_').replace(/_[ab]$/, '').replace(/(Negative|Positive)/, '').replace(/Vector/, '');
        while (taken.has(name)) {
            name += '_';
        }
        taken.add(name);
        Object.assign(group, {name, wire: known && known[1]});
    });
    const wires = [];
    groups.forEach(group => {
        // A signal goes from output to input. Where nothing has a direction, both ends are alike.
        const other = groups.get(group.other);
        const both = group.key.startsWith('output') || group.key.startsWith('input');
        if (group.other === group.key) {
            wires.push({name: group.wire || group.name + '_Connection', src: group.name, dst: group.name});
        } else if (other && (both ? group.key.startsWith('output') : group.key < group.other)) {
            wires.push({name: group.wire || group.name + '_Connection', src: group.name, dst: other.name});
        }
    });
    return {ports: [...groups.values()].map(({name, key, connectors: classes}) => ({name, carries: key, connectors: classes})), wires};
}

function parameterOf(component) {
    const prefixes = component.prefixes || {};
    if (prefixes.variability !== 'parameter' || prefixes.final || !isPublic(component) || isConnector(component.type)) {
        return null;
    }
    const type = basic(component.type);
    const value = component.value && component.value.binding;
    const given = component.modifiers && (typeof component.modifiers === 'object' ? component.modifiers.$value : component.modifiers);
    const parameter = {name: component.name, description: component.comment || '', unit: type.unit || '', type: 'string', value: given || ''};
    if (component.dims || type.record) {
        return parameter;
    }
    if (type.literals) {
        return {...parameter, enum: type.literals, value: value && value.$kind === 'enum' ? value.name : parameter.value};
    }
    const kind = {Real: 'float', Integer: 'integer', Boolean: 'boolean'}[type.name];
    if (!kind) {
        return parameter;
    }
    if (kind !== 'boolean' && given && Number.isFinite(Number(given))) {
        return {...parameter, type: kind, value: Number(given)};        // OpenModelica rounds to six digits in `binding`
    }
    // A default that is worked out from others stays text: it is for reading, and only changed values are written to the model.
    if (value === undefined && !given) {
        return {...parameter, type: kind, value: kind === 'boolean' ? false : 0, required: true};
    }
    return typeof value === (kind === 'boolean' ? 'boolean' : 'number') ? {...parameter, type: kind, value} : {...parameter, value: text(value) || parameter.value};
}

function placementOf(component) {
    const given = component.annotation && component.annotation.Placement;
    const at = given && {...given.transformation, ...given.iconTransformation};
    const extent = at && still(at.extent);
    const point = value => Array.isArray(value) && value.every(Number.isFinite);
    return {
        extent: Array.isArray(extent) && extent.every(point) ? extent : [[-10, -10], [10, 10]],
        origin: at && point(at.origin) ? at.origin : [0, 0], rotation: at && Number.isFinite(at.rotation) ? at.rotation : 0, given: !!at
    };
}

function main() {
    const library = process.argv[2];
    const raw = path.join(OUT, 'raw');
    fs.rmSync(OUT, {recursive: true, force: true});
    fs.mkdirSync(raw, {recursive: true});
    const names = listParts(library);
    console.log(names.length + ' parts');
    omc(library, OUT, names.map(name => `writeFile("raw/${name}.json", getModelInstance(${name}));`).join('\n') + '\n');

    const types = [];
    const failed = [];
    names.forEach(name => {
        try {
            types.push(JSON.parse(fs.readFileSync(path.join(raw, name + '.json'), 'utf8')));
        } catch (err) {
            failed.push(name);
        }
    });
    const connectors = readConnectors(library, types);
    const used = new Set();
    // By name: two bases may bring the same port, which is then one port.
    const portsOf = type => [...new Map([...components(type)].filter(component => isConnector(component.type) && isPublic(component))
        .map(component => [component.name, component])).values()];
    const parts = types.filter(type => ![...lineage(type)].some(layer => layer.annotation && layer.annotation.obsolete));
    parts.forEach(type => portsOf(type).forEach(port => used.add(port.type.name)));
    const kinds = portTypes(connectors, used);
    const kindOf = new Map(kinds.ports.flatMap(port => port.connectors.map(name => [name, port.name])));

    const result = parts.map(type => {
        const short = type.name.split('.').pop();
        const ports = portsOf(type).map(component => ({
            name: component.name, type: kindOf.get(component.type.name), connector: component.type.name, description: component.comment || '',
            // Text as in the library, such as nin; empty for a single connector.
            size: sizeOf(component), conditional: component.condition !== undefined, placement: placementOf(component)
        }));
        const seen = new Map();
        [...components(type)].map(parameterOf).filter(Boolean).forEach(parameter => seen.set(parameter.name, parameter));
        const parameters = [...seen.values()];
        const svg = draw(type, ports.map(port => ({...port, type: connectors.get(port.connector)})), {short, parameters: parameters.map(item => item.name)});
        return {
            name: type.name, short, domain: type.name.split('.').slice(0, /^Modelica\.(Electrical|Magnetic|Mechanics|Thermal)\./.test(type.name) ? 3 : 2).join('.'),
            description: type.comment || '', prefixes: String(type.annotation && type.annotation.defaultComponentPrefixes || ''),
            ports: ports.map(({placement, ...port}) => port), parameters, svg
        };
    }).filter(part => part.ports.length || part.prefixes.includes('inner'));
    const version = /version\s*=\s*"([^"]+)"/.exec(fs.readFileSync(path.join(library, 'Modelica/package.mo'), 'utf8'))[1];
    fs.writeFileSync(path.join(OUT, 'library.json'), JSON.stringify({version, ...kinds, parts: result}));
    console.log(`Modelica Standard Library ${version}: ${result.length} parts, ${kinds.ports.length} types of ports, ${kinds.wires.length} of wires` +
        (failed.length ? '; not read: ' + failed.join(', ') : ''));
    kinds.ports.forEach(port => console.log('  ' + port.name.padEnd(45) + port.carries.slice(0, 150)));
    console.log(kinds.wires.map(wire => `  ${wire.name}: ${wire.src} - ${wire.dst}`).join('\n'));
}

main();
