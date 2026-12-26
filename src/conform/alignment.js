import {Matrix4,Vector3} from 'three'
import {solveAlignment} from './similarity.js'

// Keep the standalone similarity solver free of the editor's dynamic asset loaders.
export {addRotation,covarianceRotation,principalQuaternion,solveAlignment} from './similarity.js'

export async function alignParts(input,base,{translation=true,rotation=true,scale=true,alignLoose=false}={}){
  const names=Object.keys(input)
  if(!names.length)throw Error('Select a head, eyes or teeth.')
  for(const name of names){
    if(!['head','teeth','eyeLeft','eyeRight'].includes(name)||!base[name]||base[name].length!==input[name]?.length||input[name].length>24049*3||input[name].length%3!==0)throw Error('Invalid facial template.')
  }
  const options={translation,rotation,scale}
  if(input.head?.length===24049*3&&translation){
    const {faceFitMask}=await import('./face-fit-model.js')
    options.mask=await faceFitMask()
  }
  const parts={},transforms={}
  // One head fit carries all attached surfaces. Loose eyes and teeth each
  // receive their own registration against the current neutral pose.
  for(const part of input.head?['head']:names){
    const settings=input.head||alignLoose?options:{}
    const fit=solveAlignment(input[part],base[part],part==='teeth'&&base.teethMask?
      {...settings,mask:base.teethMask}:settings)
    transforms[part]=fit
    const matrix=new Matrix4().fromArray(fit.matrix).scale(new Vector3().setScalar(fit.scale))
    for(const name of input.head?names:[part]){
      const points=Float32Array.from(input[name]),v=new Vector3()
      if(!input.head||translation){
        for(let i=0;i<points.length;i+=3)v.fromArray(points,i).applyMatrix4(matrix).toArray(points,i)
      }
      if(!points.every(Number.isFinite))throw Error('Invalid aligned points.')
      // A legacy template can contain a different tongue in these slots.
      // Never save it as a sculpt on the generated surface.
      if(name==='teeth'&&base.teethMask)for(let id=0;id<base.teethMask.length;id++){
        if(!base.teethMask[id])points.set(base.teeth.subarray(3*id,3*id+3),3*id)
      }
      parts[name]=points
    }
  }
  return {parts,transforms}
}
