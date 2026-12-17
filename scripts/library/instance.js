'use strict';

/** Reads what OpenModelica's getModelInstance says about a class (JSON). */

/** The components of a class, those of its bases first, as in the text of the class. */
function* components(type) {
    for (const element of type.elements || []) {
        if (element.$kind === 'extends' && typeof element.baseClass === 'object') {
            yield* components(element.baseClass);
        } else if (element.$kind === 'component' && element.type) {
            yield element;
        }
    }
}

/** The classes a class is built from, farthest base first, the class itself last. */
function* lineage(type) {
    for (const element of type.elements || []) {
        if (element.$kind === 'extends' && typeof element.baseClass === 'object') {
            yield* lineage(element.baseClass);
        }
    }
    yield type;
}

/** The built-in type that a type stands for: {name: 'Real', unit}, {name, literals} for an enumeration, or {name} of a record. */
function basic(type) {
    let unit = '';
    let current = type;
    while (typeof current === 'object') {
        if (current.restriction === 'enumeration') {
            return {name: current.name, literals: (current.elements || []).map(item => current.name + '.' + item.name)};
        }
        const base = (current.elements || []).find(item => item.$kind === 'extends');
        if (!base || [...components(current)].length) {
            return {name: current.name, record: true};
        }
        const given = base.modifiers && base.modifiers.unit;
        unit = unit || String(given && given.$value || given || '').replace(/"/g, '');
        current = base.baseClass;
    }
    return {name: current, unit};
}

/** An expression of getModelInstance as Modelica text, or undefined where this does not know how. */
function text(value) {
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value);
    }
    if (typeof value === 'string') {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        const items = value.map(text);
        return items.includes(undefined) ? undefined : '{' + items.join(', ') + '}';
    }
    return value && value.$kind === 'enum' ? value.name : undefined;
}

/** The size of an array as in the text of the class, such as 3 or nin; empty for a single component. */
const sizeOf = component => (component.dims ? (component.dims.absyn || component.dims.typed).join(', ') : '');

const isConnector = type => typeof type === 'object' && /connector$/.test(type.restriction || '');
const isPublic = component => !component.prefixes || component.prefixes.public !== false;

module.exports = {sizeOf, components, lineage, basic, text, isConnector, isPublic};
