# WebGME-DSS
WebGME Dynamic Systems Studio is a web-based collaborative framework for
composing and simulating cyber-physical systems expressed as
[Modelica](https://www.modelica.org/) models. The framework is built on
top [WebGME](https://webgme.org) that provides a git-like centralized model storage where each
change is efficiently stored as commit inside a [mongodb database](https://www.mongodb.com/).

In the current stage it supports simulation of the Modelica models using
[OpenModelica](https://openmodelica.org/) (1.27.1, with the Modelica Standard Library 4.1.0; see `DockerfileOM`).

For more details about the application a paper was published under [Modelica on the Web](https://www.modelica.org/events/modelica2018Americas/preliminary-program/166522_Modelica_Proceedings_v2.pdf)
(page 220).

## Some features
* Leveraging the metamodeling capabilities of WebGME, the models are constrained to only allow (and indicate to end-user) compatible constructs.

    ![constraints](images/constraints.PNG "At connection creatation only compatible connections can be wired")

* Each system constitutes a project which can be viewed as a git repository where the evolution of the models are stored as commits inside a mongo database.

    ![projects](images/projects.PNG "Easy navigation between a users projects")

* In the same way authorization of git-repositories can be managed via github, WebGME provides a basic user-management system with users and organizations.

    ![users](images/users.PNG "Manage collaborators using the provided web-interface")

* Each state of the model can be retrieved at any time and versions can be compared.

    ![repository](images/repository.PNG "The history log of a project with all details exposed")

* Simulate the Modelica models using the open source tool [OpenModelica](https://openmodelica.org/). As the simulation progresses on the server the output is transmitted to the end-user via websockets.

    ![simulation_feedback](images/simulation_feedback.PNG "Instance simulation feedback from the server")

* For each simulation the simulation artifacts are stored inside the model repository together with a snap-shot of the exact model that was simulated. This enables graphical feedback from the same context the model was composed when viewing the time-series.

    ![simulation_results](images/simulation_results.PNG "Time series variables are mapped back to the original models")

* Only domains requested are loaded into the browser and can later on be updated from the user interface.

    ![domains](images/domains.PNG "Add more domains as needed")

### Disclaimer
In its current state this application only supports a subset of Modelica: the parts of 21 domains of the
[Modelica Standard Library](https://github.com/modelica/ModelicaStandardLibrary) 4.1.0 (see [scripts/library](scripts/library/README.md)).
Modification of some parameter types such as `packages`, `maps`, `tables`, etc. are not supported.
The current support is however more than sufficient for getting familiar with the component-based
features of Modelica and to compose actual cyber-physical systems from the curated domains.

## Starting the application using docker-compose
With a single command (granted docker and docker-compose are installed)
you can try out the application with [OpenModelica](https://openmodelica.org/)
 as simulation backend. The worker image (`DockerfileOM`) has OpenModelica 1.27.1 and OpenModelica's copy of the
Modelica Standard Library 4.1.0, the version the seed is made from; simulations load that version
(`config.plugin.SystemSimulator.mslVersion`, read from `src/seeds/Modelica/metadata.json`). `DockerfileJMod` is no longer
maintained (JModelica.org has not been open source since 2019, and its image has library 3.2.2).

Clone this repo:
```
git clone https://github.com/webgme/webgme-dss.git
```

Build images and start containers:
```
docker-compose up -d
```

The compose file uses MongoDB 8; the driver supports MongoDB 4.4 to 9.0.
Note that with the supplied compose files database files and artifacts are persisted
inside the containers, so launching a new container will wipe out the files.

## Developers

#### Dependencies
To run the server application on a local machine first install nodejs and mongodb
 - Node 24 (`nvm install 24`, see `.nvmrc`). Node 26 does not work yet: webgme-engine 2.34 loads `buffer-equal-constant-time`,
   which needs `SlowBuffer`, removed in Node 25.
 - `npm install` runs only the install scripts listed in `allowScripts` of `package.json` (npm 11): webgme-engine's is needed.
 - For windows downloading the LTS from [nodejs.org](https://nodejs.org/en/) is a viable solution for linux [nvm](https://github.com/creationix/nvm) is recommended.
 - WebGME uses mongodb as model storage and works well with the [community-edition](https://www.mongodb.com/download-center#community).
 - In addition you'll need [git](https://git-scm.com/) to clone this repo and for installing some of the node_modules.

#### Build and start the application
##### Installing node_modules and building app
Clone this repo:
```
git clone https://github.com/webgme/webgme-dss.git
```

Next install the node_modules (defined as dependencies in `package.json`).
```
npm install
```

Secondly build the front-end application
```
npm run webpack
```
Use `npm run webpack`, not `npx webpack`: the script turns off webpack-cli 3's compile cache, which cannot load the `.mjs`
files of some current dependencies.

Start mongod locally at the default port (27017) by default the models will be put inside `multi` you can configure this
in `./config/config.default.js` which is the [configuration for webgme](https://github.com/webgme/webgme-engine/blob/master/config/README.md).

windows (example)
```
"C:\Program Files\<mongodb>\bin\mongod" --dbpath "C:\dirToStoreFiles"
```

linux/macOS
```
mongodb --dbpath <dirToStoreFiles>
```

With mongodb running start the webgme-server
```
npm start
```

It will print out the url (by default localhost:8888)

### Creating the Modelica Seed
See [scripts/library/README.md](scripts/library/README.md): the seed is made from a release of the Modelica Standard Library
with OpenModelica. (The steps with `scripts/py_modelica_exporter` and `SeedCreator` are those of 2018.)
