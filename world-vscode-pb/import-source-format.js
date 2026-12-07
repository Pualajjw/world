export const sourceLimit = 16 * 1024 * 1024
export const sourceExtensions = '.sra,.srd,.srf,.srm,.srq,.srs,.sru,.srw,.srp,.srj,.srx'
export function sourceFilename(name) {
  return typeof name === 'string' && /^[^<>:"/\\|?*\x00-\x1f]+\.sr[adfmqsuwpjx]$/iu.test(name) &&
    !/^(?:\.| |(?:con|nul|prn|aux|com[1-9]|lpt[1-9])\.)/i.test(name)
}
export function importBody(name, text) {
  if (!sourceFilename(name)) throw Error('请选择 PowerBuilder 导出的 .sr* 对象源文件。')
  if (typeof text !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) throw Error('不是有效的文本源文件。')
  let body = text.replace(/^\uFEFF/, '').replace(/\r\n?/g,'\n')
  const header = /^\$PBExportHeader\$([^\n]*)\n?/i.exec(body)
  if (header) {
    if (header[1].trim().toLowerCase() !== name.toLowerCase()) throw Error('文件名与 $PBExportHeader$ 中的对象名不一致，未导入。')
    body = body.slice(header[0].length).replace(/^(?:\$PBExportComments\$[^\n]*(?:\n|$))+/i,'')
  }
  if (!body.trim()) throw Error('源文件没有对象定义。')
  return body
}
export function decodeImport(bytes, mode = 'auto') {
  if (bytes.length > sourceLimit) throw Error('源文件超过 16 MiB。')
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  if (bom && mode === 'gbk') throw Error('文件带有 UTF-8 BOM，请选择 UTF-8。')
  const decode = encoding => new TextDecoder(encoding,{fatal:true}).decode(bytes)
  if (mode !== 'gbk') {
    try { return {encoding:'UTF-8',text:decode('utf-8')} } catch {
      if (mode === 'utf-8' || bom) throw Error('源文件不是有效的 UTF-8。')
    }
  }
  try { return {encoding:'GBK',text:decode('gbk')} } catch { throw Error('源文件不是有效的 GBK。') }
}
