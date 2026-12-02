import { spawn } from 'node:child_process'
import process from 'node:process'
import { chromium } from 'playwright'

const PORT = '4175'
const externalBaseUrl = process.env.JOIN_QUEST_BASE_URL
const BASE_URL = externalBaseUrl || `http://127.0.0.1:${PORT}`

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForServer(url, timeoutMs = 30000) {
  const startedAt = Date.now()

  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url)
      if (response.ok) {
        return
      }
    } catch {
      // keep waiting
    }

    await sleep(500)
  }

  throw new Error(`Timed out waiting for ${url}`)
}

async function isServerReachable(url) {
  try {
    const response = await fetch(url)
    return response.ok
  } catch {
    return false
  }
}

function startPreviewServer() {
  return spawn(`npm run dev -- --host 127.0.0.1 --port ${PORT} --strictPort`, [], {
    cwd: process.cwd(),
    stdio: 'pipe',
    shell: true,
  })
}

async function main() {
  const useExistingServer = externalBaseUrl || (await isServerReachable(BASE_URL))
  const server = useExistingServer ? null : startPreviewServer()
  let browser

  server?.stdout.on('data', (chunk) => process.stdout.write(chunk))
  server?.stderr.on('data', (chunk) => process.stderr.write(chunk))

  try {
    await waitForServer(BASE_URL)

    browser = await chromium.launch()
    const page = await browser.newPage()
    await page.goto(new URL('/missions/sql-load-warehouse', BASE_URL).href)
    await page.getByText(/Boot the Warehouse Feed/i).waitFor({ timeout: 15000 })
    await page.getByText(/^ready$/).waitFor({ timeout: 60000 })
    await page.getByRole('button', { name: /Run Python/i }).click()
    const result = page.locator('.result-meta')
    const pythonError = page.locator('.error-box pre')
    try {
      await result.or(pythonError).first().waitFor({ timeout: 15000 })
    } catch (cause) {
      const [status = 'unavailable'] = await page.locator('.runtime-badge').allTextContents()
      throw new Error(`SQL smoke test produced no result or Python error (runtime: ${status}).`, { cause })
    }

    if (await pythonError.isVisible()) {
      throw new Error(`SQL smoke test failed: ${await pythonError.textContent()}`)
    }

    if (!(await result.getByText('3 row(s) in the captured output', { exact: true }).isVisible())) {
      throw new Error(`SQL smoke test expected 3 rows, received: ${await result.innerText()}`)
    }
    await page.getByRole('radio', { name: 'conn' }).check()
    await page.getByRole('radio', { name: 'pd.read_sql(...)' }).check()
    await page
      .getByRole('radio', {
        name: /Because analysts often pull data from SQL first, then manipulate it with pandas/i,
      })
      .check()
    await page
      .getByPlaceholder(
        'Example: We queried the operational tables into pandas so we could join and summarize them in Python.',
      )
      .fill('We query SQL tables into pandas DataFrames so we can merge and summarize them in Python.')
    await page.getByRole('button', { name: /Grade mission/i }).click()
    await page.getByText('Output matches the hidden answer key.', { exact: true }).waitFor({ timeout: 15000 })
    await page.goto(new URL('/progress', BASE_URL).href)
    await page.getByRole('heading', { name: 'Mission summary' }).waitFor({ timeout: 15000 })
    await page.locator('.hero-stat').filter({ hasText: 'Completed' })
      .getByText('1', { exact: true }).waitFor({ timeout: 15000 })
    console.log('Chromium smoke passed: onboarding ran, graded, and saved a completed mission.')
  } finally {
    server?.kill()
    await browser?.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
