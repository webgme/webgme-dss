/*globals*/
/**
 * Takes the output from OpenModelica simulation and massages and puts into json.
 * Aliases have a time series in the csv but no entry in _info.json; they get a plain entry (kind 'alias').
 * @author pmeijer / https://github.com/pmeijer
 */
let parse = require('csv-parse/lib/sync');
let fs = require('fs');

// Kinds of variables that change over time and are worth plotting. OpenModelica 1.27 calls continuous states `state` and their
// derivatives `derivative`; Boolean, Integer and sampled signals are `discrete`, clocked ones `clocked state`.
const KINDS_TO_KEEP = {
    variable: true,
    state: true,
    derivative: true,
    discrete: true,
    'clocked state': true,
    'dummy state': true,
    'dummy derivative': true,
};

function reduceMetadata(inputData) {
    delete inputData.format;
    delete inputData.version;
    delete inputData.equations;
    delete inputData.functions;

    let vars = inputData.variables;

    Object.keys(vars)
        .sort()
        .forEach(varName => {
            if (KINDS_TO_KEEP[vars[varName].kind] && !varName.startsWith('$')) {
                delete vars[varName].source;
            } else {
                delete vars[varName];
            }
        });
}

function getTimeSeriesFromFile(filePath, data, listed) {
    listed = listed || new Set(Object.keys(data.variables));
    let csvLines = parse(fs.readFileSync(filePath, 'utf8'), {delimiter:','});
    let timeSeries = {};
    let buckets = [];
    let idxMap = {};

    csvLines.shift().forEach((variable, idx) => {
        // A column without an entry in _info.json is an alias of a variable that has one (such as the current of the
        // pin of a resistor and the resistor's current); it is kept, so that it can be plotted under its own name.
        if (variable !== 'time' && !listed.has(variable) && !variable.startsWith('$')) {
            data.variables[variable] = {kind: 'alias', comment: ''};
        }
        if (variable === 'time' || data.variables[variable]) {
            idxMap[idx] = buckets.length;
            timeSeries[variable] = [];
            buckets.push(timeSeries[variable]);
        }
    });

    csvLines.forEach(timeStamp => {
        timeStamp.forEach((value, idx) => {
            if (typeof idxMap[idx] === 'number') {
                buckets[idxMap[idx]].push(parseFloat(value));
            }
        });
    });

    return timeSeries;
}

/**
 * Generates a json file with variable data and time-series from an OpenModelica Simulation
 * @param {string} fileBasePath - Base name of simulation <directory>/<modelName>
 * @param {string} [outputFile=<fileBasePath>_res.json]
 * @returns {string}
 */
function generateInfoFile(fileBasePath, outputFile) {
    let data = JSON.parse(fs.readFileSync(`${fileBasePath}_info.json`, 'utf8'));
    const listed = new Set(Object.keys(data.variables));

    reduceMetadata(data);
    data.timeSeries = getTimeSeriesFromFile(`${fileBasePath}_res.csv`, data, listed);

    outputFile = outputFile || `${fileBasePath}_res.json`;
    fs.writeFileSync(outputFile, JSON.stringify(data));

    return outputFile;
}

if (typeof module !== 'undefined') {
    module.exports = {
        generateInfoFile: generateInfoFile,
        reduceMetadata: reduceMetadata,
        getTimeSeriesFromFile: getTimeSeriesFromFile,
    };

    if (require.main === module) {
        let PREFIX = 'Tes';
        generateInfoFile(`../scripts/${PREFIX}`);
    }
} else if (typeof define === 'function') {
    define([], function () {
        return {
            generateInfoFile: generateInfoFile,
            reduceMetadata: reduceMetadata,
            getTimeSeriesFromFile: getTimeSeriesFromFile,
        };
    });
}




