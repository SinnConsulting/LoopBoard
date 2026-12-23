CONTAINER_ENGINE ?= $(shell command -v docker >/dev/null 2>&1 && echo docker || { command -v container >/dev/null 2>&1 && echo container; })
ifeq ($(strip $(CONTAINER_ENGINE)),)
$(error Install Docker or Apple Container to run the toolchain)
endif
DOCKER = $(CONTAINER_ENGINE) run --rm -v "$(CURDIR)":/app -v loopboard-npm-cache:/root/.npm -w /app docker.io/library/node:22

SHOWCASE_IMAGE = loopboard-showcase

.PHONY: install build test package check clean showcase readme

install:
	$(DOCKER) npm install

node_modules: package.json package-lock.json
	$(DOCKER) npm install
	@touch node_modules

build: | node_modules
	$(DOCKER) npx --no-install tsc -p ./

test: | node_modules
	$(DOCKER) npx --no-install tsc -p ./tsconfig.test.json
	$(DOCKER) node --test 'test/*.test.js'

package: | node_modules
	$(DOCKER) npx --yes @vscode/vsce package --no-dependencies
	$(DOCKER) sh scripts/assert-vsix-contents.sh

check: build test $(if $(PACKAGE),package)

showcase: | node_modules
	$(DOCKER) npx --no-install tsc -p ./tsconfig.test.json
	$(CONTAINER_ENGINE) build --progress plain -t $(SHOWCASE_IMAGE) docs/showcase/studio
	$(CONTAINER_ENGINE) run --rm --network none --shm-size=1g -v "$(CURDIR)":/app $(SHOWCASE_IMAGE) node record.js $(SCENES)
	$(MAKE) readme

readme:
	$(DOCKER) node .claude/skills/readme-regen/readme-tool.js generate
	$(DOCKER) node .claude/skills/readme-regen/readme-tool.js check

clean:
	rm -rf out out-test node_modules *.vsix docs/showcase/studio/.frames
