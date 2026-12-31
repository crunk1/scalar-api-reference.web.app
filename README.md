# <a href="https://scalar-api-reference.web.app" target="_blank" rel="noopener noreferrer">scalar-api-reference.web.app</a>
A publicly hosted [Scalar API Reference](https://github.com/scalar/scalar) that renders any OpenAPI or Swagger document by URL. It is a community-run site, not affiliated with or endorsed by Scalar.

`@scalar/api-reference version 1.89.0`

## Usage
Pass the URL of an OpenAPI or Swagger document in the `url` query parameter, or paste it into the Explore bar at the top of the page:

https://scalar-api-reference.web.app/?url=https://galaxy.scalar.com/openapi.json

A few display options can be set the same way, for example `&theme=moon&layout=classic&darkMode=true`. The [landing page](https://scalar-api-reference.web.app) lists them all.

Your browser fetches the document and sends test requests directly, so the server hosting the document, and the API itself, must send CORS headers. Browsers block plain `http://` documents on an HTTPS page; in Chrome, `http://localhost` and private network IP addresses are the exception once you allow the local network access prompt.

## Details
Hosted on Firebase. The site is static files only: there is no proxy and no telemetry, and the page loads nothing except its own files, the document you point it at, and what that document refers to (its images and its API).

`make deploy` will fetch the release from npm, copy its self-contained browser bundle next to the page in `site/`, smoke test the result, then deploy to Firebase.

- `site/init.js` mounts Scalar. It accepts only `http(s)` document URLs and a fixed list of display options from the query string. Options that take URLs, CSS or code, such as `proxyUrl` and `customCss`, cannot be set by a link.
- `firebase.json` sets a Content-Security-Policy that only allows scripts served by the site itself.
- `make test` loads the built site in headless Chrome, with those headers, and fails if the page does not render a document, breaks the policy, contacts any other host, or sends a test request anywhere but straight to the API. It needs Node 22+ and Chrome or Chromium.

## Updating
`make bump TO=X.Y.Z` then `make deploy`.

`make latest_version` prints the newest stable release that is at least `MIN_AGE_DAYS` (3) old. The wait is deliberate: a compromised or broken npm release is usually pulled within hours, so it never gets deployed.

The `Update Scalar API Reference` GitHub workflow bumps, tests and deploys daily when there is such a release. A release that fails the smoke test is not deployed. The workflow authenticates with Workload Identity Federation, so there is no key or secret; forks need their own pool, provider and service account in the workflow file.

Any forks of this repo will need to modify `.firebaserc` to point to their own Firebase project.
