import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {basename,dirname,join} from 'node:path'
import seven from '7zip-bin'

// ZIP/Deflate (not ZIP/LZMA): even Explorer on Windows 10 can extract it.
export async function buildZip(image) {
  const zip = join(dirname(image),'world vscode.zip'), run = promisify(execFile)
  const options={cwd:dirname(image),windowsHide:true}
  await run(seven.path7za,['a','-tzip','-mm=Deflate','-mx=9','-mfb=258','-mpass=15','-mmt=4','-bso0',zip,basename(image)],options)
  await run(seven.path7za,['t','-bso0',zip],options)
  return zip
}
