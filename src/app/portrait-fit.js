import {commitConform} from '../conform/apply.js'
import {customFaceCurves,customKeypoints,fitCustom,releaseCustomFit} from '../conform/custom/index.js'
import {applyIrises,guardPortrait,nativeChart,portraitPins} from '../portrait-transfer/native.js'
import {fitExpression,previewMotion} from '../portrait-transfer/native-expression.js'
import {regionalSlots,validateRegions} from '../skin/face-map-controls.js'
import {saveAsset} from './storage.js'

function bake(data,signal,progress){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('../portrait-transfer/native-worker.js',import.meta.url),{type:'module'})
    const stop=()=>{
      worker.terminate()
      signal.removeEventListener('abort',cancel)
    }
    const cancel=()=>{stop();reject(signal.reason)}
    signal.addEventListener('abort',cancel,{once:true})
    worker.onmessage=({data})=>{
      if(data.progress!=null)return progress('投射面部材质 · '+Math.round(data.progress*100)+'%')
      stop()
      if(data.error)reject(Error(data.error))
      else resolve(data.result)
    }
    worker.onerror=e=>{stop();reject(Error(e.message||'皮肤投射失败。'))}
    try{worker.postMessage(data)}catch(e){stop();reject(e)}
  })
}

export async function portraitMaterials(body,fit,source,skin,signal,progress,directX=false){
  if(!source.texture)return {}
  const target=nativeChart(body,fit,customFaceCurves)
  const {maps,stats}=await bake({target,source,skin,directX},signal,progress)
  const attachments={}
  for(const [slot,bytes] of Object.entries(maps)){
    signal.throwIfAborted()
    const dimensions={width:stats.size,height:stats.size}
    if(body.nativeOnly)dimensions.chart='petite-v1'
    attachments[slot]=await saveAsset(bytes,slot+'.png',dimensions)
  }
  return {attachments,stats}
}

export function applyPortrait(state,materials,source,fit){
  applyIrises(state.look,source.irises,fit.scale)
  if(materials.attachments){
    validateRegions(materials.attachments)
    // A classic portrait must not inherit another face's optical regions.
    for(const slot of regionalSlots)delete state.attachments[slot]
    Object.assign(state.attachments,materials.attachments)
    Object.assign(state.look,{textureOverrides:true,shade:'studio',mapFaceStrength:90,mapFaceDetail:75})
  }
}

export async function fitPortrait(ctx,{head,source},signal,progress,usePose=false){
  const body=ctx.runtime.root,original=ctx.s,saveId=ctx.saveId
  const keypoints=portraitPins(source.landmarks,customKeypoints)
  const motion=usePose?previewMotion(head):null
  signal.throwIfAborted()
  let fit
  try{
    fit=await fitCustom(body,Float32Array.from(source.positions,x=>x*100),source.index,{
      variant:'head',keypoints,partialHead:true,fitFace:true,signal,
      onProgress:({stage,iteration,total})=>progress('拟合中性脸 · '+stage+' '+iteration+'/'+total)
    })
  }finally{await releaseCustomFit(body)}
  fit=guardPortrait(body,fit)
  const materials=await portraitMaterials(body,fit,source,original.look.skin,signal,progress,original.look.textureDirectX===true)
  function check(){
    signal.throwIfAborted()
    if(ctx.s!==original||ctx.saveId!==saveId)throw Error('角色已变更，请重新拟合。')
  }
  check()
  return commitConform(ctx,{head:{customFace:fit.face}},{isolate:true,headScale:1},progress,state=>{
    check()
    applyPortrait(state,materials,source,fit)
    if(usePose){
      const result=motion&&fitExpression(body,state.head,fit,customKeypoints,motion)
      state.head.expression=result?.expression??{}
      state.head.rawExpression={}
    }
  })
}
