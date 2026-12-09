// Check the icon *embedded in the PE*, not just an adjacent .ico or a cached Explorer thumbnail.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const digest=buf=>createHash('sha256').update(buf).digest('hex')
export async function verifyIcon(exe,ico) {
  const b=await readFile(exe), reference=await readFile(ico), pe=b.readUInt32LE(60), optional=pe+24
  const sections=Array.from({length:b.readUInt16LE(pe+6)},(_,i)=>optional+b.readUInt16LE(pe+20)+40*i)
  const offset=rva=>{const s=sections.find(s=>rva>=b.readUInt32LE(s+12)&&rva<b.readUInt32LE(s+12)+Math.max(b.readUInt32LE(s+8),b.readUInt32LE(s+16)));assert.ok(s!==undefined);return rva-b.readUInt32LE(s+12)+b.readUInt32LE(s+20)}
  const resource=offset(b.readUInt32LE(optional+(b.readUInt16LE(optional)===0x10b?96:112)+16))
  const children=node=>Array.from({length:b.readUInt16LE(node+12)+b.readUInt16LE(node+14)},(_,i)=>{
    const p=node+16+i*8;return {id:b.readUInt32LE(p),node:resource+(b.readUInt32LE(p+4)&0x7fffffff)}
  })
  const type=id=>children(resource).find(n=>n.id===id).node
  const data=node=>{const e=children(node)[0].node, p=offset(b.readUInt32LE(e));return b.subarray(p,p+b.readUInt32LE(e+4))}
  const group=data(children(type(14))[0].node), icons=children(type(3));const actual=[]
  for(let i=0;i<group.readUInt16LE(4);i++){const id=group.readUInt16LE(6+14*i+12);actual.push(digest(data(icons.find(n=>n.id===id).node)))}
  const expected=[];for(let i=0;i<reference.readUInt16LE(4);i++){const p=6+16*i,start=reference.readUInt32LE(p+12);expected.push(digest(reference.subarray(start,start+reference.readUInt32LE(p+8))))}
  assert.deepEqual(actual.sort(),expected.sort(),`Icon mismatch: ${exe}`);return actual.length
}
