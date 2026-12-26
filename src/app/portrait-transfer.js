import {studio} from '../portrait-transfer/studio.js'
import {attachSkin,glbId,readHead} from '../portrait-transfer/source.js'
import '../portrait-transfer/studio.css'

export function openTransfer(parent,url,report,autoFit=false) {
  const dialog=document.createElement('dialog'),root=document.createElement('div')
  dialog.setAttribute('aria-label','VaM 1.x 头部形态')
  dialog.className='vam-lab'
  dialog.append(root)
  parent.append(dialog)
  dialog.showModal()
  const initial=url?fetch(url).then(async response=>{
    if(!response.ok)throw Error('精修模型已过期。可直接选择保存的 GLB。')
    const bytes=await response.arrayBuffer()
    const entry={mesh:readHead(bytes,report),id:await glbId(bytes),label:'V'+report.stage+' 白模'}
    if(report.stage>=15){
      try{
        const skin=await fetch(new URL('skin.glb',response.url))
        if(!skin.ok)throw Error('未找到对应版本的皮肤文件。')
        const bytes=await skin.arrayBuffer()
        entry.mesh=attachSkin(entry.mesh,readHead(bytes,report))
        entry.skinId=await glbId(bytes)
      }catch(error){entry.mesh.textureError=error.message}
    }
    return entry
  }):null
  const close=()=>dialog.close()
  const dispose=studio(root,{initial,close,autoFit,makeWorker:()=>new Worker(
    new URL('../portrait-transfer/worker.js',import.meta.url),{type:'module'})})
  dialog.onclose=()=>{dispose();dialog.remove()}
  return close
}
