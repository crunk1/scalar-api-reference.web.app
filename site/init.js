// Mounts the Scalar API Reference on the document named by ?url=, or on the
// bundled default document when there is none.

const SITE_TITLE = 'Scalar API Reference'
const DEFAULT_DOCUMENT = './default-spec.yaml'

// The only options a link may set. Every one is an enumeration or a boolean.
// Options that take URLs, CSS or code (proxyUrl, customCss, pluginUrls, ...) are
// deliberately left out: a crafted link must not be able to send a visitor's
// requests and credentials through someone else's server, or restyle the page.
// Keep this in step with the parameters documented in default-spec.yaml.
const BOOLEAN = ['true', 'false']
const QUERY_OPTIONS = {
  theme: [
    'default',
    'alternate',
    'moon',
    'purple',
    'solarized',
    'bluePlanet',
    'deepSpace',
    'saturn',
    'kepler',
    'elysiajs',
    'fastify',
    'mars',
    'laserwave',
    'none',
  ],
  layout: ['modern', 'classic'],
  forceDarkModeState: ['dark', 'light'],
  documentDownloadType: ['both', 'json', 'yaml', 'direct', 'none'],
  darkMode: BOOLEAN,
  hideDarkModeToggle: BOOLEAN,
  showSidebar: BOOLEAN,
  hideSearch: BOOLEAN,
  hideModels: BOOLEAN,
  hideTestRequestButton: BOOLEAN,
  hideClientButton: BOOLEAN,
  showOperationId: BOOLEAN,
  defaultOpenAllTags: BOOLEAN,
  expandAllResponses: BOOLEAN,
  expandAllModelSections: BOOLEAN,
}

const params = new URLSearchParams(window.location.search)
const form = document.getElementById('explore')
const input = document.getElementById('explore-url')
const message = document.getElementById('message')

const showMessage = (text) => {
  message.textContent = text
  message.hidden = false
}

// Only http(s) documents, so javascript:, data: and the like never reach fetch().
// Relative URLs resolve against this page.
const requested = params.get('url')
let url = new URL(DEFAULT_DOCUMENT, window.location.href).href
if (requested) {
  let parsed = null
  try {
    parsed = new URL(requested, window.location.href)
  } catch {
    // Handled below.
  }
  if (parsed && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
    url = parsed.href
    input.value = requested

    // Keep other people's documents out of search results under this site's name.
    const robots = document.createElement('meta')
    robots.name = 'robots'
    robots.content = 'noindex'
    document.head.append(robots)
  } else {
    showMessage(`Cannot load "${requested}": only http:// and https:// document URLs are supported.`)
  }
}

const options = {}
for (const [name, allowed] of Object.entries(QUERY_OPTIONS)) {
  const value = params.get(name)
  if (value === null || !allowed.includes(value)) {
    continue
  }
  options[name] = allowed === BOOLEAN ? value === 'true' : value

  // Carry the option over when another document is opened from the Explore bar.
  const hidden = document.createElement('input')
  hidden.type = 'hidden'
  hidden.name = name
  hidden.value = value
  form.append(hidden)
}

// Scalar reports a document it cannot fetch as "Document 'api-1' could not be
// loaded". Say what the browser lets us know about why. Scalar uses the same
// function for test requests, which pass straight through.
const requestUrl = (resource) =>
  typeof resource === 'string' ? resource : resource instanceof URL ? resource.href : resource.url

const customFetch = async (resource, init) => {
  const isDocument = requestUrl(resource) === url
  let response
  try {
    response = await window.fetch(resource, init)
  } catch (error) {
    if (isDocument) {
      const mixedContent = window.location.protocol === 'https:' && url.startsWith('http:')
      showMessage(
        `Could not fetch ${url}. Check that the address is right, that your browser can reach the server, ` +
          'and that the server sends CORS headers (Access-Control-Allow-Origin).' +
          (mixedContent
            ? ' This page is served over HTTPS, so browsers block http:// documents. Chrome makes an exception for localhost and private network addresses once you allow local network access.'
            : ''),
      )
    }
    throw error
  }
  if (isDocument && !response.ok) {
    showMessage(`Could not load ${url}: the server responded with HTTP ${response.status}.`)
  }
  return response
}

if (window.Scalar) {
  window.Scalar.createApiReference('#app', {
    ...options,
    url,
    customFetch,
    setPageTitle: ({ document: apiDocument }) =>
      apiDocument.title && apiDocument.title !== SITE_TITLE ? `${apiDocument.title} | ${SITE_TITLE}` : SITE_TITLE,
    // Keep the page self-contained: nothing is sent to services run by Scalar.
    telemetry: false,
    agent: { disabled: true },
    showDeveloperTools: 'never',
  })
} else {
  showMessage('The Scalar API Reference script did not load. Reload the page to try again.')
}
