VERSION = 1.89.0

PACKAGE = @scalar/api-reference
REGISTRY_URL = https://registry.npmjs.org/$(PACKAGE)
TGZ_URL = $(REGISTRY_URL)/-/api-reference-$(VERSION).tgz
CACHE_DIR = /tmp/scalar-api-reference
TGZ_PATH = $(CACHE_DIR)/$(VERSION).tgz
# The self-contained browser build inside the npm package. It is served
# byte-for-byte as published.
BUNDLE = public/standalone.js
# latest_version ignores releases younger than this. See "Updating" in the README.
MIN_AGE_DAYS = 3

.PHONY: print_version latest_version bump clean build test deploy
# A failed download must not leave a truncated tarball behind as an up-to-date target.
.DELETE_ON_ERROR:

print_version:
	@echo $(VERSION)

# Newest stable release that is at least MIN_AGE_DAYS old.
latest_version:
	@curl -fsSL $(REGISTRY_URL) | jq -er --argjson days $(MIN_AGE_DAYS) -f scripts/latest-version.jq

# make bump TO=1.90.0
bump:
	@echo '$(TO)' | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+$$' || { echo 'usage: make bump TO=X.Y.Z' >&2; exit 1; }
	sed -i -E 's/^VERSION = .*/VERSION = $(TO)/' Makefile
	sed -i -E 's|`$(PACKAGE) version [^`]*`|`$(PACKAGE) version $(TO)`|' README.md

clean:
	rm -rf $(TGZ_PATH) public

# Always rebuilds public/ from site/ and the cached tarball (well under a second),
# so it can never be stale, half-built, or left over from another version.
build: $(TGZ_PATH)
	$(call PRINT_HEADER,Building public from site and $(PACKAGE) $(VERSION))
	rm -rf public
	cp -r site public
	tar -xzOf $(TGZ_PATH) package/dist/browser/standalone.js > $(BUNDLE)
	tar -xzOf $(TGZ_PATH) package/LICENSE > $(BUNDLE).LICENSE.txt
	tar -xzOf $(TGZ_PATH) package/THIRD_PARTY_NOTICES > $(BUNDLE).THIRD_PARTY_NOTICES.txt
	$(call ASSERT_IN,$(PACKAGE) $(VERSION),$(BUNDLE),the bundle in the tarball is not $(PACKAGE) $(VERSION))
	$(call ASSERT_IN,createApiReference,$(BUNDLE),the bundle no longer defines createApiReference - see site/init.js)
	sed -i 's/@VERSION@/$(VERSION)/' public/default-spec.yaml
	$(call ASSERT_IN,version: "$(VERSION)",public/default-spec.yaml,the version was not set in default-spec.yaml)

# Loads the built site in headless Chrome, with the headers from firebase.json.
test: build
	$(call PRINT_HEADER,Smoke testing public in headless Chrome)
	node scripts/smoke-test.mjs

deploy: test
	firebase deploy --only hosting

$(TGZ_PATH):
	mkdir -p $(CACHE_DIR)
	$(call PRINT_HEADER,Fetching $(PACKAGE) $(VERSION))
	curl -fsSL -o $(TGZ_PATH) $(TGZ_URL)

# $(call ASSERT_IN,<fixed string>,<file>,<what it means when the string is missing>)
# No commas or unbalanced parentheses in the arguments.
define ASSERT_IN
	@grep -qF '$(1)' $(2) || { echo 'ERROR: $(3)' >&2; exit 1; }
endef

define PRINT_HEADER
	$(eval LEN := $(shell printf '%s' '$(1)' | wc -c))
	$(eval BARLEN := $(shell expr $(LEN) + 8))
	$(eval BAR := $(shell printf '%0.s\#' $$(seq 1 $(BARLEN))))
	@printf '\n%s\n### %s ###\n%s\n\n' '$(BAR)' '$(1)' '$(BAR)'
endef
