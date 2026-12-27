import {Matrix3,MathUtils} from 'three'

export function portraitCamera(data){
  if(!data||!Number.isFinite(data.orthoScale)||!Number.isFinite(data.centerY)||
    !Number.isFinite(data.aspect)||data.orthoScale<=0||data.aspect<=0)return null
  return data
}

export function portraitRotation(rows){
  if(!Array.isArray(rows)||rows.length!==3||
    !rows.every(row=>Array.isArray(row)&&row.length===3&&row.every(Number.isFinite)))return null
  // R maps the GLB head to upright. As in Cycles, rotate the camera by
  // its inverse so the relationship between the face and lights is fixed.
  const inverse=new Matrix3().set(...rows.flat()).transpose()
  return Math.abs(inverse.determinant()-1)<.001?inverse:null
}

export function setPortraitView(camera,target,view,frame,rotation){
  const photo=view==='photo'
  const radians=MathUtils.degToRad(photo?0:view)
  target.set((photo&&!frame) ? .005 : 0,frame?.centerY??.007,0)
  camera.position.set(Math.sin(radians),0,Math.cos(radians)).multiplyScalar(frame?1:.65).add(target)
  camera.up.set(0,1,0)
  if(!photo&&rotation){
    target.applyMatrix3(rotation)
    camera.position.applyMatrix3(rotation)
    camera.up.applyMatrix3(rotation)
  }
  camera.zoom=1
  camera.lookAt(target)
  camera.updateProjectionMatrix()
}
