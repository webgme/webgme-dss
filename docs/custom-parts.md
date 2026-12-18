# Plan: custom parts and a library store (Dec 17, 2026)

A user should be able to adjust a library part, or make a new part, from a dialog in the studio, use it like any library
part, and share a set of such parts as a library. This plan covers how such a part is written in Modelica, how it is kept in
the WebGME model, how the dialog works, how the server stores and serves libraries in several versions, and how a project
changes the version it uses. Nothing here is built yet; the facts about versions in section 5 were tried with OpenModelica 1.27.1.

**Decided:** a project only gains domains or hides them; nothing is taken out of it. The standard library and custom libraries are
kept the same way, in one store on the server, which the seed builder fills too. Libraries may exist in several versions. A user
can make a library of their own and add custom parts to it, so that others can reuse just that library.

## 1. How the studio holds a part today

| What | In Modelica | In the studio (`scripts/library/seed.js`) |
|---|---|---|
| Type of part | a `model` or `block` class, such as `Modelica.Electrical.Analog.Basic.Resistor` | a concept (meta node) based on `ComponentBase`, inside a `Domain` node; `ModelicaURI` names the class |
| Parameter | `parameter SI.Resistance R = 1` | an attribute with type, unit, description and default |
| Port | an instance of a connector, such as `PositivePin p` | a child of the concept, of a port concept such as `Electrical_Pin` |
| Picture | the `Icon` annotation | `SVGIcon`, `SVGPorts`, `SVGAttributes` in the registry |
| Part in a model | `Resistor R1(R = 100);` | an instance of the concept, with the values set on it |

Concepts get ids made from their names (`relid`), so a part has the same path in every project made from the same seed.
`ModelicaCodeGenerator` writes one `model` that declares the parts and connects them; `SystemSimulator` runs
`loadModel(Modelica); loadFile("M.mo"); simulate(M)`. So OpenModelica only knows what the standard library and that one file contain.

**Consequence:** a custom part needs two things: a concept in the project's metamodel (so it shows in the part browser, has
ports that can be wired and parameters that can be set), and its Modelica class in the file sent to the simulator.

## 2. The three kinds of custom part, in Modelica

**A. A library part with other values** ("customize"). Modelica has a one-line form for it:

```modelica
model Resistor100 = Modelica.Electrical.Analog.Basic.Resistor(R = 100, alpha = 0.004);
```

The longer form also allows parameters, parts and equations to be added:

```modelica
model HeatedResistor "Resistor that reports its losses"
  extends Modelica.Electrical.Analog.Basic.Resistor(R = 100);
  Modelica.Blocks.Interfaces.RealOutput loss;
equation
  loss = LossPower;
end HeatedResistor;
```

**B. A new part from equations.** Ports are instances of library connectors; the rest is ordinary Modelica:

```modelica
block Saturating "Gain with limits"
  parameter Real k = 1;
  parameter Real limit = 10;
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
equation
  y = max(-limit, min(limit, k * u));
end Saturating;
```

**C. A new part from a diagram.** A model drawn in the studio becomes a part when some of its inner ports are made its
outer ports. In Modelica this is a model that declares connectors at the top and connects them inside; it is the same text the code
generator writes today, plus those connectors. This is how Modelica users build large systems, and it gives the studio hierarchy.

A set of custom parts is a Modelica **package**: one file or a folder of `package.mo` files, with
`annotation(uses(Modelica(version = "4.1.0")))` naming the library version it builds on. Any Modelica tool can open it.

## 3. How a custom part is kept in the studio

**The Modelica text is the definition; the concept is made from it.** The concept is never edited by hand. This is how the
standard library gets into the studio today (OpenModelica reads it, `seed.js` makes concepts), and the same code can do it for one part.

- A custom concept is a meta node inside a `Domain` node named after its library (`Custom` for parts that belong to the project
  only), so the part browser lists it. Attributes: `ModelicaURI` (`Custom.Resistor100`), `definition` (the Modelica text, read-only on instances), `kind` (A, B or C).
- **Kind A uses WebGME inheritance:** its base is the library concept itself, not `ComponentBase`. It then gets the ports, picture and
  parameters of the original without copying them, and only the changed defaults are stored. Wires that fit the original fit it.
  This is exactly what `extends` means in Modelica. An added port becomes a new child.
- **Kinds B and C** are based on `ComponentBase`. Parameters and ports come from OpenModelica (`getModelInstance`, as in
  `export.js`). The picture is the class's `Icon` annotation if it has one (`icons.js` already turns these into SVG);
  otherwise a plain box with the name and the ports on the left and right sides by direction.
- Ids come from names, as in `seed.js`. Defining a part again, or importing a newer version of a library, changes the same concept
  in place, so existing parts in models keep working; a removed port removes the wires to it (WebGME does this), and the
  dialog says which models are affected before saving.
- **Code generator:** collects the custom classes the model uses (and the classes they extend, in order) and writes them
  in a `package Custom … end Custom;` before the model, in the same `.mo` file. `simulate.mos` needs no change.
- **webgme-lean:** a custom concept is a concept like any other, so rules over `ComponentBase` or a domain apply to it, and
  a rule can be written about it. Nothing to build.

## 4. The dialog

Opened from the part browser ("New part") or from a part's menu ("Make a custom part from this").

1. **Start from:** a library part (kind A), empty (kind B), or the open diagram (kind C, later).
2. **Name and description.** The name must be a Modelica name and not taken.
3. **Kind A:** the parameters of the original with their defaults; the user changes some. Optional: Modelica text to add (ports,
   equations), which turns the short form into `extends`.
   **Kind B:** a text editor with a template (two ports and one equation), the list of library connectors to insert ports from, and
   a **Check** button.
4. **Check** sends the text to the server, which runs OpenModelica (`checkModel` and `getModelInstance`) and returns errors with line
   numbers, or the parameters, ports and picture it found. The dialog shows the part as it will look in the browser.
5. **Save** makes or updates the concept in one commit, with a message such as "Custom part Resistor100".

Editing a custom part later opens the same dialog with its text.

## 5. Versions: what they are, and what OpenModelica checks

**The versions are those of the libraries, not of OpenModelica.** The Modelica Standard Library has its own releases (3.2.3 in
2019, 4.0.0 in 2020, 4.1.0 in 2025); OpenModelica is the tool that reads them, and one OpenModelica can read all of them. Its own
version matters only in that a newer one reads more, and the studio records it beside what it extracted. A domain such as
`Modelica.Electrical` has no version of its own: it is part of the library and has the library's version.

**A part says which versions it was written for.** A package ends with `annotation(uses(Modelica(version = "3.2.3")))`, and
may name other libraries the same way. The studio writes this annotation when a library is published.

**What was tried** (package `MyParts` with a resistor that extends the library's and uses `Modelica.SIunits`, written for 3.2.3; the
commands are in the appendix):

| Loaded | What OpenModelica said |
|---|---|
| 3.2.3 | Check passes. |
| 4.1.0 | *"MyParts requested package Modelica of version 3.2.3. Modelica 4.1.0 is used instead which states that it is only compatible with a conversion script. Use convertPackageToLibrary(…)"*, then the check fails: `Modelica.SIunits.Temperature` not found. |
| 4.1.0, after `convertPackageToLibrary(MyParts, Modelica, "4.1.0")` | Check passes. The text now says `Modelica.Units.SI.Temperature` and `uses(Modelica(version = "4.1.0"))`. |

So OpenModelica both **finds** the conflict (from the annotation, before anything fails) and **repairs** it upward: each version of
the standard library carries a conversion script from older ones (the one from 3.2.3 to 4.0.0 has 303 rules: classes renamed or
moved, parameters renamed). There is no script downward.

**One version per library in a project.** A Modelica session can hold only one package named `Modelica`, so a project cannot take
`Electrical` from 4.0.0 and `Mechanics` from 4.1.0, and two custom libraries in one project must agree on the version of the
standard library they use. The same holds for custom libraries that use other custom libraries.

## 6. The library store

**One store for everything.** A library version is: its name and version, the Modelica text (one `.mo` file or a zip of a package
folder), the libraries it uses with their versions, what OpenModelica found in it (parts, ports, wires, parameters, icons: the
`library.json` that `export.js` writes today, 4.9 MB for the standard library 4.1.0), the OpenModelica version that found it, who
published it and when. A published version never changes; a fix is a new version.

- **Where:** a MongoDB collection of the studio's own (`dss_libraries`, in the database WebGME already uses) holds the records; the
  Modelica text and the extracted JSON go to WebGME's blob storage, and the record keeps their hashes. Access: the owner (a user or
  an organization of WebGME), and who may read (named users, organizations, or everyone).
- **Router `Libraries`** (replaces the domain part of `DomainManager`):

| Request | What it does |
|---|---|
| `GET /libraries` | Libraries the user can read, with their versions and what each uses |
| `GET /libraries/:name/:version` | The record; `…/library.json` the extracted parts; `…/source` the Modelica text to download |
| `POST /libraries` | Make a new library (name, description, who may read) |
| `POST /libraries/:name/versions` | Publish a version: Modelica text in; the server checks it with OpenModelica, extracts, and stores it |
| `POST /check` | Modelica text and the libraries to load in; errors, or parameters, ports and picture out (for the dialog) |
| `POST /convert` | A library version and a target version of a library it uses in; the converted text and its check out |

- **The seed builder** publishes through the same router (or the same code, run by an admin from the command line):
  `export.js` stays as it is and its result becomes version 4.1.0 of library `Modelica`. Adding 4.0.0 or a later release is running it
  again on that release. `seed.js` no longer builds a `.webgmex` with every part in it.
- **Seed:** only `ModelicaBaseSeed` (the concepts every project has: `Model`, `ComponentBase`, `PortBase`, `ConnectionBase`,
  `Domain`). Ports and wires belong to a library version and come with it.

## 7. Projects and libraries

**A project records what it uses**: in the root's registry, `libraries: {Modelica: "4.1.0", MyParts: "1.2.0"}`, and on each
domain node the library and version it came from.

- **New project:** the user picks a version of the standard library (the newest by default) and the domains; the studio makes the
  project from the base seed and imports those domains.
- **Import** (one code, moved from `seed.js` to `src/common`, run in the browser or on the server) makes concepts from a library
  version's JSON. Ids come from names, so importing the same part again changes nothing, and a newer version changes concepts in place.
- **Add a domain:** import its concepts from the version the project already uses.
- **Hide a domain:** a flag on its domain node; the part browser leaves it out, and the dialog for domains shows it greyed with
  "Show". Nothing is deleted, so models that use its parts keep working. This replaces `DomainSelector` and `/updateProject`, which
  rebuilt the project from the seed and deleted the domains not chosen.
- **Add a custom library:** the studio works out every library it needs (what it uses, and what those use) and compares with the project:

| Case | What the studio does |
|---|---|
| Same versions, or the library needs nothing the project lacks | Imports it, and any domains of the standard library its parts need |
| The library was written for an **older** standard library than the project's | Offers to convert it (`POST /convert`); the result is kept as a new version of that library, such as `1.2.0` for 4.1.0, if the user may publish to it, otherwise only in the project |
| The library needs a **newer** standard library than the project's | Offers to move the project to that version (below) |
| Two custom libraries need versions that cannot both be met | Refuses, and says which libraries need what |

**Moving a project to a newer version of the standard library** ("change the domain version"). Every domain of the project moves
together, since they are one library. The studio:
1. reads the conversion script(s) between the two versions; for each part the project uses, `convertClass` gives its new name and
   `convertModifiers` the new names of its parameters;
2. imports the new version's concepts for the project's domains;
3. moves every part in every model to its new concept (WebGME can change the base of a node, so name, position, values and wires stay)
   and renames the values set on it;
4. converts the project's custom parts with `convertPackageToLibrary` and checks every model with OpenModelica;
5. lists what it could not move (a part removed from the library, a rule it does not read), and makes one commit only if the user agrees.

The old version's concepts are then unused and can be left out of the part browser. Going back is the commit before.

**Custom libraries.**
- **Make one:** name, description, who may read. It starts empty, using the project's version of the standard library.
- **Add a part to it:** from the project's `Custom` domain ("Add to library…"), or in the dialog when saving. The part's text moves
  into the library's package; parts it builds on must be in the library, in a library it uses, or in the standard library.
- **Publish:** makes the next version from what was added and changed (the studio suggests the number: a removed part or port, or a
  renamed parameter, is a major change). The server checks the whole package before storing it.
- **Use it elsewhere:** any user who may read it adds it to their project as above, and gets told when a newer version exists.
- **Outside the studio:** a library downloads as a Modelica package that any Modelica tool opens; a package written elsewhere can be
  published if it passes the check.

## 8. Things to settle or check

- **OpenModelica on the server.** Checking, extracting and converting need `omc` where the server runs. The exporter's image
  (`openmodelica/openmodelica:v1.27.1-minimal`) works; the simulation images are of 2018 and must be renewed too, with the same
  library versions as the store. Text from users runs through a compiler: one request at a time, a time limit, no network, a
  temporary folder only (as `scripts/library/omc.js` already does).
- **The standard library's own `ModelicaServices`.** OpenModelica warns that the one from the release is not patched for it; the store
  should keep the copy OpenModelica distributes for each version.
- **Simulation** must load the project's version: `simulate.mos` loads the files of that version, and the custom libraries' text,
  before the model.
- **Projects made with the current seed** have all 21 domains as plain nodes and no `libraries` record: the studio can add the record
  (`Modelica: 4.1.0`) when it opens one. Projects from the 2018 seed stay as they are (see `scripts/library/README.md`).
- **Size.** Every domain a project ever used stays in it. The whole 4.1.0 library is 865 kB as a `.webgmex`, so this is acceptable.
- **Kind C** (parts from diagrams) needs a way to mark a port of the diagram as an outer port, and the studio to show a part's inside.
- **Not covered:** new kinds of connectors, `replaceable` and `redeclare` (such as the medium of a fluid), moving a project to an
  older version, libraries other than the standard one that come with their own conversion scripts.

## 9. Steps

| Step | What | Size |
|---|---|---|
| 1 | Move the import code of `seed.js` to `src/common`; test that importing every domain gives the same concepts as today's seed | small |
| 2 | Library store and router; `export.js`'s result published as `Modelica 4.1.0`; new projects from base seed plus imported domains; hide and add domains | medium |
| 3 | Kind A parts in the project's `Custom` domain; code generator writes them; simulate a circuit with `Resistor100` | medium |
| 4 | `POST /check` with OpenModelica; kind B parts | medium |
| 5 | Custom libraries: make, add parts, publish, import with the version check | medium |
| 6 | Standard library 4.0.0 in the store; `POST /convert`; moving a project from 4.0.0 to 4.1.0, tested on the library's own examples | large |
| 7 | Kind C: parts from diagrams | largest |

After step 3 users can adjust parts and simulate them; after step 5 they can share them.

## Appendix: the version test

Two clones of the standard library (`git clone --depth 1 --branch v3.2.3 …` and `v4.1.0`) mounted at `/msl`, and `MyParts.mo`:

```modelica
package MyParts
  model HotResistor "Resistor with losses as output"
    extends Modelica.Electrical.Analog.Basic.Resistor(R = 100);
    parameter Modelica.SIunits.Temperature Tmax = 400;
    Modelica.Blocks.Interfaces.RealOutput loss;
  equation
    loss = LossPower;
  end HotResistor;
  model Test
    HotResistor r;
    Modelica.Electrical.Analog.Basic.Ground g;
    Modelica.Electrical.Analog.Sources.ConstantVoltage v(V = 10);
  equation
    connect(v.p, r.p); connect(r.n, v.n); connect(v.n, g.p);
  end Test;
  annotation(uses(Modelica(version = "3.2.3")));
end MyParts;
```

```
docker run --rm --network none -v $MSL:/msl:ro -v $PWD:/work -w /work openmodelica/openmodelica:v1.27.1-minimal omc s.mos
```

with `s.mos` loading `Complex.mo`, `ModelicaServices/package.mo` and `Modelica/package.mo` of one version, then
`loadFile("MyParts.mo"); getUses(MyParts); checkModel(MyParts.Test);` and, for the third row,
`convertPackageToLibrary(MyParts, Modelica, "4.1.0");` before the check. (Do not mount at `/lib`: it hides the container's own files.)
