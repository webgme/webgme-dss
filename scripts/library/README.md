# The studio's library, from any version of the Modelica Standard Library

Replaces the exporter of 2018 (`scripts/py_modelica_exporter`, Python 2, OpenModelica 1.11). OpenModelica reads the library; its
JSON output has the parts, types, defaults and icons. Last built from 4.1.0 (May 2025): 1,244 parts, 46 types of ports, 36 of wires,
21 domains. Before: 3.2.2, 230 parts, 6 domains.

```bash
docker pull openmodelica/openmodelica:v1.27.1-minimal
git clone --depth 1 --branch v4.1.0 https://github.com/modelica/ModelicaStandardLibrary.git ../msl
npm install                                      # the studio's own dependencies (webgme-engine brings adm-zip)
node scripts/library/export.js ../msl            # out/library.json
node scripts/library/seed.js                     # out/Modelica.webgmex, out/metadata.json
node scripts/library/examples.js ../msl          # out/Examples.webgmex, out/examples.json
(cd scripts/library/out; cp Modelica.webgmex metadata.json ../../../src/seeds/Modelica/)
```

- **Ports and wires** are derived: connectors with the same contents get the same type; where input and output are swapped, a wire goes from one to
  the other. The names of 2018 are kept.
- **Arrays of ports** have a `size` (such as `nin`), a wire has `srcIndex` and `dstIndex`. Ports a parameter can switch off are `conditional`.
- **Parameters** have their unit and default. `ModelicaCodeGenerator` writes only those set on the part, plus `modifiers`, `prefixes`
  (such as `inner`) and the `declarations` of the model.
- **Starting values**: capacitors, inductors, inertias, masses and heat capacitors have `start_v`, `fixed_v` and the like, which are written as `v(start = 5, fixed = true)`.
- **Examples**: of 548 in the library, 240 come back from the studio's code generator the same as the original, compared by OpenModelica after expanding both to
  single equations, with all values. The others are left out: 181 use parts of their own, 37 differ (equations of their own,
  `final` values, or values that depend on the model's name), 47 change what they inherit, 27 use names relative to their package, 16 other.

## Simulation

`DockerfileOM` builds the worker with OpenModelica 1.27.1 and library 4.1.0 (OpenModelica's copy, `4.1.0+maint.om`, with its
patched `ModelicaServices`). OpenModelica 1.27 finds it through `OPENMODELICALIBRARY` (it ignores `MODELICAPATH` in the
environment), and `simulate.mos` loads exactly the version in `config.plugin.SystemSimulator.mslVersion`.

### The simulation sweep (Dec 17, 2026)

`sweep.js` ran the 240 examples that come back the same through the worker image, with the studio's default stop time of 1 s:

- **237 simulate and give results to plot.** One of them was also run through the whole path (server, worker container,
  results committed to the project).
- **3 write too much** (`Electrical.Spice3.Inverter`, `Spice3.Nand`, `Analog.Lines.CompareLosslessLines`: up to 15 GB): they
  are meant to run for nanoseconds. `SystemSimulator` now attaches such a result for download and says so, instead of running out of
  memory reading it (`config.plugin.SystemSimulator.maxResultSize`, 100 MB).
- **Before the result reader was fixed**, 30 of the first 192 gave nothing to plot, and the others lost signals: OpenModelica 1.27
  names continuous states `state` and their derivatives `derivative`, and Boolean, Integer and sampled signals are `discrete`;
  the reader kept none of these, nor aliases (a column in the CSV without an entry in `_info.json`). In `Mechanics.Rotational.First`
  that was 31 of 61 signals.

Not done: the studio still simulates every model for the stop time the user gives (1 s by default), not the `experiment`
annotation of an example; the size of files a run writes is not limited in the worker.

## Not done

- The web interface is unchanged and was not started with the new seed. Nothing in it lets a user set the index of a wire yet.
- Projects made with the old seed cannot be moved to the new one; `version` in `metadata.json` is 2 for this reason.
- Choices such as the medium of a fluid part (`redeclare package`) are text in `modifiers`.
