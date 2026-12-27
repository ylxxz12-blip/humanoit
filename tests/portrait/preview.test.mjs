import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import {portraitWeights,expressPortrait} from '../../src/portrait/preview-expressions.js'
import {previewLights,previewSurfaces} from '../../src/portrait/preview-studio.js'
import {portraitCamera,portraitRotation,setPortraitView} from '../../src/portrait/preview-camera.js'

function part(root,name,keys=[],weights=[],material=new THREE.MeshStandardMaterial()){
  const mesh=new THREE.Mesh(new THREE.SphereGeometry(.02),material)
  mesh.name=name
  mesh.morphTargetDictionary=Object.fromEntries(keys.map((key,i)=>[key,i]))
  mesh.morphTargetInfluences=weights
  root.add(mesh)
  return mesh
}

test('preview preserves the authored pose and links sparse keys by name in either layout',()=>{
  for(const primary of ['Skin','Portrait']){
    const root=new THREE.Group()
    const eye=part(root,'EyeL',['Side','Focus'],[.2,.05])
    const head=part(root,primary,['Smile','Focus','Ease','unrelated'],[.62,.3,.2,.8])
    const lip=part(root,'LipContact',['Ease','Smile'],[.2,.62])
    const initial=portraitWeights(root)
    assert.deepEqual(initial,{Smile:.62,Focus:.3,Ease:.2,Side:.2})
    assert.deepEqual(eye.morphTargetInfluences,[.2,.05])
    expressPortrait(root,{Smile:.1,Focus:0,Ease:.6,Side:.7})
    assert.deepEqual(head.morphTargetInfluences,[.1,0,.6,.8])
    assert.deepEqual(eye.morphTargetInfluences,[.7,0])
    assert.deepEqual(lip.morphTargetInfluences,[.6,.1])
  }
})

test('preview materials respect clay, share textures, and restore GLB materials and shadows',()=>{
  const root=new THREE.Group(),skin=new THREE.MeshPhysicalMaterial()
  skin.map=new THREE.Texture()
  skin.clearcoat=1
  skin.clearcoatMap=new THREE.Texture()
  skin.userData.portraitOptics='lip-scatter-cheek-specular-v1'
  const head=part(root,'Skin',[],[],skin)
  const clay=part(root,'Portrait'),original=clay.material
  const eye=part(root,'EyeR'),source=eye.material
  const lashes=part(root,'UpperLashesL')
  const parts=previewSurfaces(root)
  let disposed=0
  skin.map.addEventListener('dispose',()=>assert.fail('shared texture released by preview'))
  parts.show('soft')
  head.material.addEventListener('dispose',()=>disposed++)
  assert.equal(clay.material,original)
  assert.equal(head.material.defines.PORTRAIT_OPTICS,1)
  assert.notEqual(head.material,skin)
  assert.equal(head.material.map,skin.map)
  assert.equal(head.material.clearcoatMap,skin.clearcoatMap)
  assert.equal(head.receiveShadow,true)
  assert.notEqual(eye.material,source)
  parts.show('clay')
  assert.equal(lashes.visible,false)
  assert.equal(head.material.map,null)
  parts.show('base')
  assert.equal(lashes.visible,true)
  assert.equal(head.material,skin)
  assert.equal(head.receiveShadow,false)
  assert.equal(eye.material,source)
  parts.show('soft')
  parts.dispose()
  assert.equal(head.material,skin)
  assert.equal(disposed,1)
})

test('only one rig lights the head and the baseline has no shadow pass',()=>{
  const renderer={shadowMap:{}}
  const lights=previewLights(renderer)
  for(const mode of ['soft','studio','base','soft']){
    lights.show(mode)
    assert.deepEqual(['soft','studio','base'].filter(k=>lights[k].visible),[mode])
    assert.equal(renderer.shadowMap.enabled,mode!=='base')
  }
  lights.dispose()
})

test('reversing soft light moves only the lamps and resets on leaving the mode',()=>{
  const lights=previewLights({shadowMap:{}})
  const key=lights.soft.children.find(l=>l.isSpotLight),x=key.position.x
  for(const mode of ['soft-right','soft-right','clay','soft']){
    lights.show(mode)
    assert.equal(key.position.x,mode==='soft-right'?-x:x)
    assert.equal(lights.soft.visible,true)
    assert.equal(lights.studio.visible,false)
  }
  lights.dispose()
})

test('regional skin honours authored normal and tissue gains with legacy fallback',()=>{
  for(const gains of [{scatter:1.1,cheek:.6},undefined,{scatter:3,cheek:0}]){
    const root=new THREE.Group(),m=new THREE.MeshPhysicalMaterial()
    m.map=m.clearcoatMap=m.normalMap=m.roughnessMap=new THREE.Texture()
    m.normalScale.set(.9,-.9)
    m.clearcoat=.6
    m.userData={portraitOptics:'lip-scatter-cheek-specular-v1',regionCoefficients:gains}
    const face=part(root,'Portrait',[],[],m),parts=previewSurfaces(root)
    parts.show('soft-right')
    const shader={uniforms:{},fragmentShader:THREE.ShaderLib.physical.fragmentShader}
    face.material.onBeforeCompile(shader)
    const calibrated=gains?.scatter===1.1
    assert.deepEqual(shader.uniforms.portraitRegionGain.value.toArray(),calibrated?[1.1,.6]:[1,1])
    assert.match(shader.fragmentShader,/gb\*portraitRegionGain/)
    assert.equal(face.material.normalScale.y,calibrated?-.9:-.9*.78)
    assert.equal(face.material.roughnessMap,m.roughnessMap)
    parts.dispose()
    assert.equal(m.normalScale.y,-.9)
  }
})

test('review camera uses the inverse photo rotation, including pitch and roll',()=>{
  const frame=portraitCamera({centerY:-.004,orthoScale:.27,aspect:660/726})
  const camera=new THREE.OrthographicCamera(),target=new THREE.Vector3()
  const source=new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(.22,-.32,.15))
  const rows=[0,1,2].map(i=>[0,1,2].map(j=>source.elements[4*j+i]))
  const rotation=portraitRotation(rows)
  const close=(a,b)=>assert(a.distanceTo(new THREE.Vector3(...b))<1e-7)
  setPortraitView(camera,target,'photo',frame,rotation)
  close(camera.position,[0,-.004,1])
  for(const angle of [0,45,90]){
    setPortraitView(camera,target,angle,frame,rotation)
    const rad=angle*Math.PI/180
    close(camera.position.clone().applyMatrix4(source),[Math.sin(rad),-.004,Math.cos(rad)])
    close(camera.up.clone().applyMatrix4(source),[0,1,0])
    close(target.clone().applyMatrix4(source),[0,-.004,0])
  }
  assert.equal(portraitRotation([[1,0,0]]),null)
  assert.equal(portraitCamera({centerY:0,orthoScale:-1,aspect:1}),null)
})
