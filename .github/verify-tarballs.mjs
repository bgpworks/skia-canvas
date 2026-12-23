// verify-tarballs.mjs DIR : install the packed tarballs in DIR the way a user would & check that they work
// (the release they point to doesn't exist yet, so its URLs are replaced with a local server's)
import {execFile} from 'node:child_process'
import {createServer} from 'node:http'
import {cp, mkdir, mkdtemp, readFile, readdir, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {basename, join, resolve} from 'node:path'
import {promisify} from 'node:util'

const run = async (cwd, cmd, ...args) => {
  let {stdout} = await promisify(execFile)(cmd, args, {cwd})
  console.log(`$ ${cmd} ${args[0]}\n${stdout}`)
}

const work = await mkdtemp(join(tmpdir(), 'verify-')),
      dist = join(work, 'dist'),
      app = join(work, 'app')
await cp(resolve(process.argv[2]), dist, {recursive:true})
await mkdir(app)

const server = createServer(async (req, res) => {
  try{ res.end(await readFile(join(dist, basename(req.url)))) }
  catch{ res.writeHead(404).end() }
})
await new Promise(ready => server.listen(0, '127.0.0.1', ready))
const host = `http://127.0.0.1:${server.address().port}`

const main = (await readdir(dist)).find(name => /^skia-canvas-\d/.test(name))
await run(work, 'tar', '-xzf', join(dist, main))
const manifest = JSON.parse(await readFile(join(work, 'package/package.json'), 'utf8')),
      deps = manifest.optionalDependencies
for (const name in deps) deps[name] = `${host}/${basename(deps[name])}`
await writeFile(join(work, 'package/package.json'), JSON.stringify(manifest))
await run(work, 'npm', 'pack', './package', '--pack-destination', dist)

await writeFile(join(app, 'package.json'), '{"private":true}')
await writeFile(join(app, 'probe.cjs'), `
  const {Canvas, FontLibrary} = require('skia-canvas'),
        assert = require('assert'),
        font = ${JSON.stringify(resolve(import.meta.dirname, '../tests/assets/fonts/Oswald-Medium.ttf'))},
        draw = format => {
          let canvas = new Canvas(200, 50), ctx = canvas.getContext('2d')
          ctx.font = '20px Probe'
          ctx.fillText('Wavy Text', 10, 30)
          return canvas.toBufferSync(format)
        }
  let fallback = draw('png')
  FontLibrary.use('Probe', [font])
  let png = draw('png'), pdf = draw('pdf')
  assert.equal(png.readUInt32BE(0), 0x89504e47)
  assert(!png.equals(fallback))
  assert(pdf.includes('%PDF-') && pdf.includes('/FontFile'))
  assert.equal(FontLibrary.unuse('Probe'), true)
  assert(draw('png').equals(fallback))
  console.log('ok', process.platform, process.arch, process.version)
`)
await run(app, 'npm', 'install', `${host}/${main}`)
await run(app, 'node', 'probe.cjs')
await run(app, 'npm', 'ci')
await run(app, 'node', 'probe.cjs')
server.close()
