'use strict';

/**
 * Draws the Icon annotation of a Modelica class as SVG (language specification 3.7, section 18.9), in the form the studio keeps in
 * the registry: {base, bbox, ports, attributes}. Modelica's y axis points up, that of SVG down.
 */
const {lineage} = require('./instance');

const MARGIN = 5;
const FIELDS = {
    Line: ['points', 'color', 'pattern', 'thickness', 'arrow', 'arrowSize', 'smooth'],
    Polygon: ['lineColor', 'fillColor', 'pattern', 'fillPattern', 'lineThickness', 'points', 'smooth'],
    Rectangle: ['lineColor', 'fillColor', 'pattern', 'fillPattern', 'lineThickness', 'borderPattern', 'extent', 'radius'],
    Ellipse: ['lineColor', 'fillColor', 'pattern', 'fillPattern', 'lineThickness', 'extent', 'startAngle', 'endAngle', 'closure'],
    Text: ['lineColor', 'fillColor', 'pattern', 'fillPattern', 'lineThickness', 'extent', 'textString', 'fontSize', 'textColor',
        'fontName', 'textStyle', 'horizontalAlignment'],
    Bitmap: ['extent', 'fileName', 'imageSource']
};
const DASHES = {Dash: '4 2', Dot: '1 2', DashDot: '4 2 1 2', DashDotDot: '4 2 1 2 1 2'};

const escape = value => String(value).replace(/[&<>"]/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[char]));
const round = value => Math.round(value * 100) / 100;
const last = value => String(value && value.name || '').split('.').pop();
const rgb = color => (Array.isArray(color) && color.every(Number.isFinite) ? 'rgb(' + color.map(Math.round).join(',') + ')' : 'rgb(0,0,0)');

// The value to draw where a graphic depends on a variable: the static one of DynamicSelect(static, dynamic).
function still(value) {
    if (value && value.$kind === 'call' && value.name === 'DynamicSelect') {
        return still(value.arguments[0]);
    }
    return Array.isArray(value) ? value.map(still) : value;
}

/** The graphics of a class with those of its bases below. */
function graphicsOf(type) {
    const layers = [];
    for (const layer of lineage(type)) {
        const icon = layer.annotation && layer.annotation.Icon;
        for (const item of icon && icon.graphics || []) {
            const fields = FIELDS[item.name];
            if (fields && Array.isArray(item.elements)) {
                const [visible, origin, rotation, ...rest] = item.elements.map(still);
                const drawn = {kind: item.name, visible, origin: Array.isArray(origin) ? origin : [0, 0], rotation: Number(rotation) || 0};
                fields.forEach((field, i) => { drawn[field] = rest[i]; });
                layers.push(drawn);
            }
        }
    }
    return layers.filter(item => item.visible !== false);
}

function extentOf(type) {
    let extent = [[-100, -100], [100, 100]];
    for (const layer of lineage(type)) {
        const system = layer.annotation && layer.annotation.Icon && layer.annotation.Icon.coordinateSystem;
        const given = system && still(system.extent);
        extent = Array.isArray(given) && given.flat().every(Number.isFinite) ? given : extent;
    }
    return extent;
}

const box = ([[x1, y1], [x2, y2]]) => ({x: Math.min(x1, x2), y: -Math.max(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1)});

function strokeAndFill(item, defs) {
    const pattern = last(item.pattern);
    const fill = last(item.fillPattern);
    const stroke = pattern === 'None' ? 'stroke="none"' : 'stroke="' + rgb(item.lineColor || item.color) + '" stroke-width="' +
        round(Math.max(1, 4 * (item.lineThickness || item.thickness || 0.25))) + '"' + (DASHES[pattern] ? ' stroke-dasharray="' + DASHES[pattern] + '"' : '');
    let paint = 'none';
    if (fill === 'Solid') {
        paint = rgb(item.fillColor);
    } else if (/Cylinder|Sphere/.test(fill)) {
        // A shade from the line color at the edge to the fill color in the middle.
        const id = 'g' + fill + [item.lineColor, item.fillColor].flat().join('-');
        const stops = fill === 'Sphere' ? [[0, item.fillColor], [1, item.lineColor]] : [[0, item.lineColor], [0.5, item.fillColor], [1, item.lineColor]];
        const body = stops.map(([at, color]) => `<stop offset="${at}" stop-color="${rgb(color)}"/>`).join('');
        defs.set(id, fill === 'Sphere' ? `<radialGradient id="${id}">${body}</radialGradient>` :
            `<linearGradient id="${id}" x1="0" y1="0" x2="${fill === 'VerticalCylinder' ? 1 : 0}" y2="${fill === 'VerticalCylinder' ? 0 : 1}">${body}</linearGradient>`);
        paint = `url(#${id})`;
    } else if (fill && fill !== 'None') {
        const id = 'h' + fill + [item.lineColor, item.fillColor].flat().join('-');
        const lines = {Horizontal: 'M0 4H8', Vertical: 'M4 0V8', Cross: 'M0 4H8M4 0V8', Forward: 'M0 8L8 0', Backward: 'M0 0L8 8', CrossDiag: 'M0 8L8 0M0 0L8 8'}[fill] || '';
        defs.set(id, `<pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="${rgb(item.fillColor)}"/>` +
            `<path d="${lines}" stroke="${rgb(item.lineColor)}" stroke-width="1"/></pattern>`);
        paint = `url(#${id})`;
    }
    return stroke + ' fill="' + paint + '"';
}

// Smooth.Bezier: through the middle of each section, with the given points as control points.
function outline(points, smooth, closed) {
    const at = points.map(([x, y]) => [round(x), round(-y)]);
    if (last(smooth) !== 'Bezier' || at.length < 3) {
        return 'M' + at.map(point => point.join(' ')).join('L') + (closed ? 'Z' : '');
    }
    const middle = (a, b) => [round((a[0] + b[0]) / 2), round((a[1] + b[1]) / 2)];
    let path = 'M' + at[0].join(' ') + 'L' + middle(at[0], at[1]).join(' ');
    for (let i = 1; i < at.length - 1; i += 1) {
        path += 'Q' + at[i].join(' ') + ' ' + middle(at[i], at[i + 1]).join(' ');
    }
    return path + 'L' + at[at.length - 1].join(' ') + (closed ? 'Z' : '');
}

function arrowHead(points, size, atStart) {
    const [[x, y], [fromX, fromY]] = atStart ? [points[0], points[1]] : [points[points.length - 1], points[points.length - 2]];
    const angle = Math.atan2(y - fromY, x - fromX);
    const corner = turn => [x - size * 2 * Math.cos(angle + turn), y - size * 2 * Math.sin(angle + turn)];
    return outline([[x, y], corner(0.35), corner(-0.35)], null, true);
}

function shape(item, defs) {
    const style = strokeAndFill(item, defs);
    const valid = points => Array.isArray(points) && points.length > 0 && points.flat().every(Number.isFinite);
    if (item.kind === 'Line' && valid(item.points) && item.points.length > 1) {
        const heads = (Array.isArray(item.arrow) ? item.arrow : []).map((head, i) => (last(head) && last(head) !== 'None' ?
            `<path d="${arrowHead(item.points, item.arrowSize || 3, i === 0)}" fill="${rgb(item.color)}"/>` : '')).join('');
        return `<path d="${outline(item.points, item.smooth, false)}" ${style}/>` + heads;
    }
    if (item.kind === 'Polygon' && valid(item.points)) {
        return `<path d="${outline(item.points, item.smooth, true)}" ${style}/>`;
    }
    if (!valid(item.extent)) {
        return '';
    }
    const {x, y, width, height} = box(item.extent);
    if (item.kind === 'Rectangle') {
        return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${Number(item.radius) || 0}" ${style}/>`;
    }
    if (item.kind === 'Ellipse') {
        const [cx, cy, rx, ry] = [x + width / 2, y + height / 2, width / 2, height / 2];
        const [start, end] = [Number(item.startAngle) || 0, Number.isFinite(item.endAngle) ? item.endAngle : 360];
        if (Math.abs(end - start) >= 360) {
            return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" ${style}/>`;
        }
        const on = angle => round(cx + rx * Math.cos(angle * Math.PI / 180)) + ' ' + round(cy - ry * Math.sin(angle * Math.PI / 180));
        const closure = last(item.closure);
        const middle = closure === 'Radial' || !closure ? `L${cx} ${cy}Z` : closure === 'Chord' ? 'Z' : '';
        return `<path d="M${on(start)}A${rx} ${ry} 0 ${Math.abs(end - start) > 180 ? 1 : 0} ${end > start ? 0 : 1} ${on(end)}${middle}" ${style}/>`;
    }
    return '';
}

function turned(item, body) {
    return item.rotation || item.origin[0] || item.origin[1] ?
        `<g transform="translate(${round(item.origin[0])} ${round(-item.origin[1])}) rotate(${round(-item.rotation)})">${body}</g>` : body;
}

/** Where the text goes and in what size. Modelica's font size 0 means: as large as fits. */
function placeText(item, shown) {
    const {x, y, width, height} = box(item.extent);
    const fits = width ? Math.min(height, 1.7 * width / Math.max(shown.length, 1)) : height;
    const align = last(item.horizontalAlignment);
    return {
        x: item.origin[0] + (align === 'Left' ? x : align === 'Right' ? x + width : x + width / 2), y: y - item.origin[1] + height / 2,
        size: round(Math.max(6, Math.min(40, 0.8 * (item.fontSize ? item.fontSize * 1.4 : fits)))),
        anchor: align === 'Left' ? 'start' : align === 'Right' ? 'end' : 'middle',
        color: rgb(Array.isArray(item.textColor) && item.textColor[0] >= 0 ? item.textColor : item.lineColor)
    };
}

/** @param ports [{name, type, placement}], with `type` the full description of the connector. */
function draw(type, ports, names) {
    const defs = new Map();
    const frame = box(extentOf(type));
    const bodies = [];
    const texts = [];
    const portBodies = [];
    const portBoxes = {};
    graphicsOf(type).forEach(item => {
        if (item.kind !== 'Text') {
            bodies.push(turned(item, shape(item, defs)));
        } else if (typeof item.textString === 'string' && Array.isArray(item.extent) && item.extent.flat().every(Number.isFinite)) {
            texts.push(item);
        }
    });
    ports.forEach(port => {
        const extent = port.placement.extent;
        const at = box(extent);
        const own = box(extentOf(port.type));
        const mirrored = [extent[1][0] < extent[0][0] ? -1 : 1, extent[1][1] < extent[0][1] ? -1 : 1];
        const scale = [at.width / own.width * mirrored[0], at.height / own.height * mirrored[1]];
        // Lines keep their width, which would otherwise shrink with the port.
        const body = graphicsOf(port.type).filter(item => item.kind !== 'Text').map(item => turned(item, shape(item, defs))).join('')
            .replace(/stroke-width="([\d.]+)"/g, (match, width) => `stroke-width="${round(width / Math.min(...scale.map(Math.abs)))}"`);
        const [cx, cy] = [at.x + at.width / 2, at.y + at.height / 2];
        const {origin, rotation} = port.placement;
        portBodies.push(`<g id="${escape(port.name)}" transform="translate(${round(origin[0])} ${round(-origin[1])}) rotate(${round(-rotation)}) ` +
            `translate(${round(cx)} ${round(cy)}) scale(${scale.map(value => Math.round(value * 1e4) / 1e4).join(' ')}) ` +
            `translate(${round(-own.x - own.width / 2)} ${round(-own.y - own.height / 2)})">${body}</g>`);
        const angle = -rotation * Math.PI / 180;
        const [mx, my] = [origin[0] + cx * Math.cos(angle) - cy * Math.sin(angle), -origin[1] + cx * Math.sin(angle) + cy * Math.cos(angle)];
        const side = Math.abs(Math.sin(angle)) > 0.7 ? [at.height, at.width] : [at.width, at.height];
        portBoxes[port.name] = {id: port.name, x: mx - side[0] / 2, y: my - side[1] / 2, width: side[0], height: side[1]};
    });
    // The picture holds the icon, its ports, and the texts around it.
    const all = [frame, ...Object.values(portBoxes), ...texts.map(item => {
        const at = box(item.extent);
        return {...at, x: at.x + item.origin[0], y: at.y - item.origin[1]};
    })].filter(item => Math.abs(item.x) < 400 && Math.abs(item.y) < 400);
    const left = Math.min(...all.map(item => item.x)) - MARGIN;
    const top = Math.min(...all.map(item => item.y)) - MARGIN;
    const width = round(Math.max(...all.map(item => item.x + item.width)) + MARGIN - left);
    const height = round(Math.max(...all.map(item => item.y + item.height)) + MARGIN - top);

    // Texts about values are drawn by the studio, which knows the values; the others are part of the picture.
    const attributes = {};
    const fixed = [];
    texts.forEach(item => {
        // The studio fills in one value per text; a text with several would show the others as they are written here.
        if ((item.textString.match(/%\{?(?!class\b)[A-Za-z_]\w*/g) || []).length > 1) {
            return;
        }
        const value = /%%|%\{?([A-Za-z_]\w*)\}?/.exec(item.textString.replace(/%class/g, names.short));
        const at = placeText(item, item.textString);
        const name = value && value[1];
        if (name && (name === 'name' || names.parameters.includes(name)) && !attributes[name]) {
            const {x, y, width: w, height: h} = box(item.extent);
            attributes[name] = {
                name, position: item.textString.indexOf('%'), text: item.textString.replace(value[0], ''),
                bbox: {x: round(x + item.origin[0] - left), y: round(y - item.origin[1] - top), width: w, height: h},
                parameters: {'alignment-baseline': 'middle', fill: at.color, 'font-family': 'Verdana', 'font-size': String(at.size),
                    'text-anchor': at.anchor, x: String(round(at.x - left)), y: String(round(at.y - top))}
            };
        } else if (!name) {
            fixed.push(`<text x="${round(at.x)}" y="${round(at.y)}" fill="${at.color}" font-family="Verdana" font-size="${at.size}" ` +
                `text-anchor="${at.anchor}" dominant-baseline="middle">${escape(item.textString.replace(/%class/g, names.short).replace(/%%/g, '%'))}</text>`);
        }
    });
    Object.values(portBoxes).forEach(port => {
        Object.assign(port, {x: round(port.x - left), y: round(port.y - top), width: round(port.width), height: round(port.height)});
    });
    return {
        base: `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
            `<defs>${[...defs.values()].join('')}</defs><g transform="translate(${round(-left)} ${round(-top)})">${bodies.join('')}${fixed.join('')}` +
            `${portBodies.join('')}</g></svg>`,
        bbox: {x: 0, y: 0, width, height}, ports: portBoxes, attributes
    };
}

module.exports = {draw, still};
