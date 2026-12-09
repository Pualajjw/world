import {execFile} from 'node:child_process'
import {stat} from 'node:fs/promises'
import {dirname, join} from 'node:path'
import {promisify} from 'node:util'
import seven from '7zip-bin'

const run = promisify(execFile)
export async function buildPortable({image, output, compiler, decoder, buildId}) {
  const payload = join(dirname(output), `payload-${buildId}.7z`)
  // Sort similar files together and filter x86 branch addresses before LZMA2.
  await run(seven.path7za, ['a','-t7z','-mx=9','-mqs=on','-mf=BCJ2','-md=64m','-mmt=2','-bso0',payload,'.\\*'], {cwd:image,windowsHide:true})
  await run(compiler, ['/V2',`/DBUILD_ID=${buildId}`,`/DPAYLOAD=${payload}`,`/DDECODER=${decoder}`,
    `/DICONFILE=${join(import.meta.dirname,'dist/app.ico')}`,`/DOUTPUT=${output}`,join(import.meta.dirname,'portable.nsi')], {windowsHide:true})
  const bytes = (await stat(output)).size
  if (bytes >= 100_000_000) throw Error(`Portable EXE: ${bytes} bytes; limit is < 100,000,000. Release not updated.`)
}
