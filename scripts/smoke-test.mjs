// Loads the built site in headless Chrome, served with the response headers from
// firebase.json, and fails if it does not behave the way the README says it does.
//
// This is what makes the unattended update safe: a new Scalar release is deployed
// only if the page still renders documents, stays inside the
// Content-Security-Policy, and talks to nothing but the document and the API it
// was pointed at.
//
// No dependencies: Node 22+ and Chrome or Chromium (set CHROME to pick a binary).
// The browser cannot reach the network. Every hostname except the test's own
// stand-in API resolves to nothing.

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PUBLIC = path.join(ROOT, 'public')
const SITE_TITLE = 'Scalar API Reference'
const API_HOST = 'api.example.com'
const TIMEOUT = 30_000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
  })

// --- The site, with the headers Firebase Hosting will send ------------------

const firebase = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'))
const siteHeaders = Object.fromEntries(
  firebase.hosting.headers
    .filter(({ source }) => source === '**')
    .flatMap(({ headers }) => headers)
    .map(({ key, value }) => [key, value]),
)
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.yaml': 'text/yaml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}
const sitePort = await listen(
  http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://site')
    const file = path.join(PUBLIC, pathname === '/' ? 'index.html' : path.normalize(pathname))
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file)) {
      response.writeHead(404, siteHeaders).end('Not found')
      return
    }
    const contentType = CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream'
    response.writeHead(200, { ...siteHeaders, 'Content-Type': contentType }).end(fs.readFileSync(file))
  }),
)
const SITE = `http://127.0.0.1:${sitePort}`

// --- A stand-in for somebody's API, on another origin -----------------------

let pings = 0
const apiPort = await listen(
  http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://api')
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }
    const json = (status, body) =>
      response.writeHead(status, { ...cors, 'Content-Type': 'application/json' }).end(JSON.stringify(body))
    if (request.method === 'OPTIONS') {
      response.writeHead(204, cors).end()
    } else if (pathname === '/openapi.json') {
      json(200, {
        openapi: '3.1.0',
        info: { title: 'Smoke Test API', version: '1.0.0' },
        servers: [{ url: API }],
        paths: { '/ping': { get: { summary: 'Ping', responses: { 200: { description: 'Pong' } } } } },
      })
    } else if (pathname === '/ping') {
      pings += 1
      json(200, { pong: true })
    } else {
      json(404, { error: 'Not found' })
    }
  }),
)
// Chrome is told below that this name is 127.0.0.1. The name matters: Scalar never
// proxies requests to hosts it considers local (localhost, 127.0.0.1, *.test,
// *.example, ...), so only a public-looking name lets the test notice if Scalar
// ever started sending requests for remote APIs through a proxy by default.
const API = `http://${API_HOST}:${apiPort}`

// --- Headless Chrome, driven over the DevTools protocol ---------------------

const binary = [process.env.CHROME, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']
  .filter(Boolean)
  .find((name) => spawnSync(name, ['--version'], { stdio: 'ignore' }).status === 0)
if (!binary) {
  console.error('ERROR: no Chrome or Chromium found. Install one, or set CHROME to its path.')
  process.exit(1)
}
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scalar-smoke-test-'))
const chrome = spawn(
  binary,
  [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    `--host-resolver-rules=MAP ${API_HOST} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
    // Chrome's sandbox is often unavailable on CI runners. Everything loaded here is local.
    ...(process.env.CI ? ['--no-sandbox'] : []),
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
)
const cleanUp = () => {
  chrome.kill()
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
// Never hang a build: if Chrome stops answering, give up.
setTimeout(() => {
  console.error('ERROR: the smoke test did not finish in time.')
  cleanUp()
  process.exit(1)
}, 5 * 60_000).unref()

const socket = new WebSocket(
  await new Promise((resolve, reject) => {
    let output = ''
    chrome.stderr.on('data', (chunk) => {
      output += chunk
      const match = output.match(/DevTools listening on (ws:\/\/\S+)/)
      if (match) {
        resolve(match[1])
      }
    })
    chrome.on('exit', (code) => reject(new Error(`${binary} exited with code ${code}\n${output}`)))
    setTimeout(() => reject(new Error(`${binary} did not start\n${output}`)), TIMEOUT)
  }),
)
await new Promise((resolve, reject) => {
  socket.onopen = resolve
  socket.onerror = reject
})
let lastId = 0
const pending = new Map()
const listeners = new Set()
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data)
  if (!message.id) {
    listeners.forEach((listener) => listener(message))
    return
  }
  const { resolve, reject } = pending.get(message.id)
  pending.delete(message.id)
  message.error ? reject(new Error(message.error.message)) : resolve(message.result)
}
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    lastId += 1
    pending.set(lastId, { resolve, reject })
    socket.send(JSON.stringify({ id: lastId, method, params, sessionId }))
  })

// Opens `url` in a fresh browser profile and returns helpers to inspect the page.
const open = async (url) => {
  const { browserContextId } = await send('Target.createBrowserContext')
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const requests = []
  const problems = []
  listeners.add(({ sessionId: from, method, params }) => {
    if (from !== sessionId) {
      return
    }
    if (method === 'Network.requestWillBeSent' && /^https?:/.test(params.request.url)) {
      requests.push(params.request.url)
    }
    if (method === 'Network.responseReceived' && params.response.url.startsWith(SITE) && params.response.status >= 400) {
      problems.push(`${params.response.url} responded with HTTP ${params.response.status}`)
    }
    if (method === 'Runtime.exceptionThrown') {
      const { exception, text } = params.exceptionDetails
      problems.push(`uncaught exception: ${exception?.description ?? text}`)
    }
  })
  for (const domain of ['Page', 'Runtime', 'Network']) {
    await send(`${domain}.enable`, {}, sessionId)
  }
  await send(
    'Page.addScriptToEvaluateOnNewDocument',
    {
      source: `window.__cspViolations = []
        document.addEventListener('securitypolicyviolation', (event) =>
          window.__cspViolations.push(event.effectiveDirective + ' blocked ' + (event.blockedURI || 'inline')))`,
    },
    sessionId,
  )
  await send('Page.navigate', { url }, sessionId)

  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true },
      sessionId,
    )
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    }
    return result.value
  }
  // Resolves with the first truthy value of `expression`, or null after TIMEOUT.
  const waitFor = async (expression) => {
    for (const deadline = Date.now() + TIMEOUT; Date.now() < deadline; await sleep(100)) {
      const value = await evaluate(expression).catch(() => null)
      if (value) {
        return value
      }
    }
    return null
  }
  return {
    evaluate,
    waitFor,
    waitForText: (text) => waitFor(`document.body?.innerText.includes(${JSON.stringify(text)})`),
    // Clicks the first visible button whose text matches. `scope` narrows the search.
    click: (pattern, scope = 'document') =>
      waitFor(`(() => {
        const button = [...(${scope})?.querySelectorAll('button') ?? []].find(
          (candidate) => candidate.offsetParent !== null && ${pattern}.test(candidate.innerText.trim()),
        )
        button?.click()
        return Boolean(button)
      })()`),
    message: () => evaluate(`document.getElementById('message').hidden ? '' : document.getElementById('message').innerText`),
    // Everything that went wrong on the page, whatever the check was looking for.
    problems: async () => {
      const allowed = new Set([new URL(SITE).host, new URL(API).host])
      const strangers = new Set(requests.map((request) => new URL(request).host).filter((host) => !allowed.has(host)))
      return [
        ...problems,
        ...(await evaluate('window.__cspViolations')).map((violation) => `Content-Security-Policy: ${violation}`),
        ...[...strangers].map((host) => `contacted ${host}`),
      ]
    },
    close: () => send('Target.disposeBrowserContext', { browserContextId }),
  }
}

// --- The checks -------------------------------------------------------------

let failures = 0
const check = (label, passed, detail = '') => {
  failures += passed ? 0 : 1
  console.log(`${passed ? 'ok  ' : 'FAIL'} ${label}${passed || !detail ? '' : `\n       ${detail}`}`)
}
// Runs one page's checks, then fails if anything at all went wrong on that page.
const scenario = async (name, url, checks) => {
  const page = await open(url)
  try {
    await checks(page)
    const problems = await page.problems()
    check(`${name}: no errors, policy violations or third-party requests`, problems.length === 0, problems.join('\n       '))
  } catch (error) {
    check(`${name}: ran to completion`, false, error.stack)
  } finally {
    await page.close()
  }
}

const version = fs.readFileSync(path.join(PUBLIC, 'default-spec.yaml'), 'utf8').match(/^ {2}version: "(.+)"$/m)[1]
const documentUrl = `${API}/openapi.json`

try {
  await scenario('landing page', `${SITE}/`, async (page) => {
    check('landing page: renders the default document', await page.waitForText('Open a document'))
    check(`landing page: shows version ${version}`, await page.waitForText(version))
    check('landing page: shows no message', (await page.message()) === '', await page.message())
  })

  await scenario('Explore bar', `${SITE}/?theme=moon`, async (page) => {
    await page.waitForText('Open a document')
    await page.evaluate(`document.getElementById('explore-url').value = ${JSON.stringify(documentUrl)}
      document.getElementById('explore').requestSubmit()`)
    check('Explore bar: opens the document', await page.waitForText('Smoke Test API'))
    const query = await page.evaluate('window.location.search')
    check('Explore bar: keeps the display options', new URLSearchParams(query).get('theme') === 'moon', `query is "${query}"`)
  })

  await scenario('document by URL', `${SITE}/?url=${encodeURIComponent(documentUrl)}`, async (page) => {
    check('document by URL: renders it', await page.waitForText('Smoke Test API'))
    const title = await page.waitFor(`document.title !== ${JSON.stringify(SITE_TITLE)} && document.title`)
    check('document by URL: names it in the page title', title === `Smoke Test API | ${SITE_TITLE}`, `title is "${title}"`)
    const shown = await page.evaluate(`document.getElementById('explore-url').value`)
    check('document by URL: shows its address in the Explore bar', shown === documentUrl, `shows "${shown}"`)
    check(
      'document by URL: asks search engines not to index it',
      (await page.evaluate(`document.querySelector('meta[name=robots]')?.content`)) === 'noindex',
    )

    // If this fails because a button was renamed, update the patterns here.
    check('test request: opens the API client', await page.click('/test request/i'))
    check('test request: sends', await page.click('/^send\\b/i', `document.querySelector('dialog[open]') ?? document`))
    check('test request: shows the response', await page.waitForText('pong'))
    check('test request: went straight to the API', pings === 1, `the API received ${pings} requests`)
  })

  const withOptions = `${SITE}/?url=${encodeURIComponent(documentUrl)}&darkMode=true&customCss=${encodeURIComponent('body { display: none }')}`
  await scenario('options', withOptions, async (page) => {
    await page.waitForText('Smoke Test API')
    check('options: applies an allowed one', await page.evaluate(`document.body.classList.contains('dark-mode')`))
    check('options: ignores one that is not allowed', (await page.evaluate(`getComputedStyle(document.body).display`)) !== 'none')
  })

  await scenario('unsupported address', `${SITE}/?url=${encodeURIComponent('javascript:alert(1)')}`, async (page) => {
    check('unsupported address: falls back to the default document', await page.waitForText('Open a document'))
    check('unsupported address: says why', (await page.message()).includes('only http:// and https://'), await page.message())
  })

  await scenario('missing document', `${SITE}/?url=${encodeURIComponent(`${API}/missing.json`)}`, async (page) => {
    const message = await page.waitFor(`!document.getElementById('message').hidden && document.getElementById('message').innerText`)
    check('missing document: says why', String(message).includes('HTTP 404'), `message is "${message}"`)
  })
} finally {
  cleanUp()
}

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.')
process.exit(failures ? 1 : 0)
