# This will build the necessary webgme needed for plugin execution.
# Note! If you have any other dependencies (in addition to node-modules) make sure to
# add the neccessary steps to bundle these within the image.
#
# 1. Copy this file to the root of your webgme repository (a clean copy, no node_modules, blobstorage etc.)
# 2. Build the image
#     $ docker build -t webgme-server .

FROM node:24
MAINTAINER Patrik Meijer <patrik.meijer@vanderbilt.edu>

#RUN apt-get update \
#    && apt-get install -y git

RUN mkdir /usr/app

WORKDIR /usr/app

# copy app source
ADD . /usr/app/

RUN npm ci --no-audit --no-fund
RUN npm run webpack

CMD ["npm", "start"]
