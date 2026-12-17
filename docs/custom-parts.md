# Plan: custom parts (Dec 17, 2026)

A user should be able to adjust a library part, or make a new part, from a dialog in the studio, use it like any library
part, and share a set of such parts as a library. This plan covers how such a part is written in Modelica, how it is kept in
the WebGME model, how the dialog works, and how the server stores and serves libraries. Nothing here is built yet.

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

- A custom concept is a meta node inside a new node `Custom` (or a library's name) that is a `Domain`, so the part browser lists
  it. Attributes: `ModelicaURI` (`Custom.Resistor100`), `definition` (the Modelica text, read-only on instances), `kind` (A, B or C).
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

## 5. Libraries: storing and serving

**Inside a project (first step):** custom parts live in the project's `Custom` domain. Nothing else on the server changes.

**Shared libraries (second step).** A library is a versioned Modelica package plus what OpenModelica found in it.

- **Where the server keeps it:** a WebGME project of its own (kind `DSS-Library`), with one node per part holding its text.
  WebGME then gives versions (commits, tags such as `v1.2.0`), history, owners, and read/write rights by user and organization,
  with no new storage. The server keeps the extracted JSON (as `library.json` from `export.js`) as a blob for each tag.
- **New router `PartLibrary`:**
  - `GET /libraries`: the libraries the user can read, with their tags.
  - `GET /libraries/:id/:tag`: the JSON for one version (what the import needs), or the package as a `.mo` file to download.
  - `POST /check`: Modelica text in, errors or parameters, ports and picture out (used by the dialog).
  - `POST /libraries/:id/publish`: checks every part and tags a new version (owners only).
- **Import into a project:** `seed.js`'s code, moved into `src/common`, makes concepts from that JSON inside a `Domain`
  named after the library, and records the library and tag on it. **Update** runs the same code with a newer tag; ids from names
  keep existing parts. **Upload** of a `.mo` package written in another tool goes through `POST /check` and becomes a library.

**Why not WebGME's own libraries** (`core.addLibrary`): a WebGME library must contain everything it refers to. Custom parts
refer to `ComponentBase`, the port concepts and library parts, so each library would carry its own copy of the standard library,
and its `Pin` would not be the project's `Pin`: wires between the two would be refused. Making concepts from the JSON inside the
project avoids this, and it is what the studio already does for the standard library.

## 6. Things to settle or check

- **Domain selection deletes them.** `DomainSelector` deletes every `Domain` node not chosen, and `updateProject` starts again from
  the seed. Custom and imported domains must be left alone (a flag on the node, or a concept `CustomDomain` based on `Domain`).
- **A library part needs its domains.** A part that extends a part from `Modelica.Thermal` needs that domain in the project; import
  should add it or refuse, saying why.
- **Standard library version:** a library is made for one version (`uses` annotation). Import into a project of another version is refused for now.
- **OpenModelica on the server:** `POST /check` needs `omc` where the server runs. The simulation images have it but are of 2018
  (see `scripts/library/README.md`); the exporter's image (`openmodelica/openmodelica:v1.27.1-minimal`) is the one to use.
  Checking untrusted Modelica text runs a compiler on the server: one request at a time, a time limit, no file access outside a temporary folder.
- **Who may change the metamodel:** any user who can write to the project can then add concepts. That matches today's rights; a
  read-only library keeps shared parts from being changed by importers.
- **Kind C** needs a way to mark a port of the diagram as an outer port, and the studio to show a part's inside. It is the largest step.
- **Not covered:** new kinds of connectors, `replaceable` and `redeclare` (such as the medium of a fluid), arrays of custom parts with
  different values.

## 7. Steps

| Step | What | Size |
|---|---|---|
| 1 | Move the concept-making code of `seed.js` to `src/common`, used by both the seed script and the studio; test that the seed comes out the same | small |
| 2 | Kind A: dialog with parameters only, concept by inheritance, code generator writes the package; test by simulating a circuit with `Resistor100` | medium |
| 3 | `POST /check` with OpenModelica; kind B in the dialog, plain box picture | medium |
| 4 | Domain selection leaves custom domains alone; edit and delete a custom part | small |
| 5 | Libraries: `DSS-Library` projects, the router, publish, import, update, `.mo` upload and download | large |
| 6 | Kind C: parts from diagrams | largest |

Steps 1–2 alone already give a useful result: adjusted parts that simulate, with no compiler on the server.
