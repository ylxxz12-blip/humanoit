import {zipSync,unzipSync} from 'fflate'
import {openHead} from './model.js'

const numbered=/(?:^|\/)Reference\/(0[1-8])[^/]*\.(png|jpe?g)$/i
const model=/(?:^|\/)(?:model|portrait[^/]*)\.glb$/i
export const maxUpload=280*1024*1024
export const maxPhoto=12*1024*1024

export async function readProject(bytes){
  if(bytes.length>maxUpload)throw Error('工程文件超过 280 MiB。')
  const photos=new Map()
  if(bytes[0]===80&&bytes[1]===75){
    let total=0,models=0
    const entries=unzipSync(bytes,{filter:info=>{
      const isModel=model.test(info.name)
      if(!isModel&&!numbered.test(info.name))return false
      if(isModel)models++
      total+=info.originalSize
      if(total>maxUpload||info.originalSize>(isModel?160*1024*1024:maxPhoto))throw Error('工程内容过大。')
      return true
    }})
    if(models!==1)throw Error('工程包中应只有一个 model.glb 或 Portrait 头模。')
    for(const [file,data] of Object.entries(entries)){
      if(model.test(file))bytes=data
      else{
        const [,number,ext]=numbered.exec(file)
        photos.set(Number(number)-1,{bytes:data,type:/png/i.test(ext)?'image/png':'image/jpeg'})
      }
    }
  }
  // Do not retain the entire archive in a view of a stored entry.
  const head=await openHead(bytes.byteLength===bytes.buffer.byteLength?bytes:new Uint8Array(bytes),photos)
  return {head,photos}
}

export function writeProject(glb,photos){
  const files={'model.glb':glb}
  for(const [i,{type,bytes}] of photos){
    files['Reference/0'+(i+1)+(type==='image/png'?'.png':'.jpg')]=bytes
  }
  return zipSync(files,{level:0})
}
