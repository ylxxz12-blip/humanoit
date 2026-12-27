import test from 'node:test'
import assert from 'node:assert/strict'
import {createOverrides,textureSlots} from '../../src/studio/overrides.js'
import {faceMapControls,regionalSlots,validateRegions} from '../../src/skin/face-map-controls.js'

const maps=Object.fromEntries(regionalSlots.map((key,i)=>[key,{name:key+'.png',
  id:String(i+1).repeat(64),width:64,height:64,chart:'petite-v1'}]))

test('regional skin validates the UV pair and only exposes controls for complete maps',()=>{
  assert.ok(regionalSlots.every(id=>textureSlots.includes(id)))
  validateRegions({})
  validateRegions(maps)
  const partial={mapFaceOptics:maps.mapFaceOptics}
  assert.deepEqual(faceMapControls(partial),faceMapControls({}))
  assert.equal(faceMapControls(maps).length-faceMapControls({}).length,5)
  for(const other of [undefined,{...maps.mapFaceResponse,width:32},{...maps.mapFaceResponse,chart:'other'}]){
    assert.throws(()=>validateRegions({...partial,mapFaceResponse:other}),/Regional skin/)
  }
})

test('regional maps share the relief sampler, obey the master strength and never affect clay',async t=>{
  const slot=createOverrides(),u=slot.uniforms
  await assert.rejects(slot.restore({mapFaceOptics:maps.mapFaceOptics},()=>assert.fail()),/both maps/)
  const bitmap=globalThis.createImageBitmap,doc=globalThis.document
  t.after(()=>{globalThis.createImageBitmap=bitmap;globalThis.document=doc;slot.dispose()})
  globalThis.createImageBitmap=async()=>({width:64,height:64,close(){}})
  globalThis.document={createElement:()=>({getContext:()=>({
    fillRect(){},drawImage(){},putImageData(){},
    getImageData:(x,y,w,h)=>({data:new Uint8ClampedArray(w*h*4)})
  })})}
  const get=async()=>new Uint8Array([137,80,78,71,13,10,26,10])
  const look={shade:'studio',textureOverrides:true,mapFaceStrength:50,mapFaceCheekWeight:40,mapFaceFoldWeight:0}
  for(const keys of [[],['Normal'],['Roughness'],['Normal','Roughness']]){
    const extra=Object.fromEntries(keys.map(k=>['mapFace'+k,{id:k}]))
    await slot.restore({...maps,...extra},get)
    slot.update(look)
    assert.equal(u.customRelief.value.image.depth,keys.length+1)
    assert.deepEqual(u.customRegionMap.value.toArray(),[keys.length,0])
    assert.deepEqual(u.customRegion.value.toArray(),[.5,.5,.2,.5])
    if(keys.includes('Roughness'))assert.equal(u.customMaskIndex.value,keys.length-1)
  }
  for(const change of [{shade:'clay'},{textureOverrides:false},{mapFaceStrength:0}]){
    slot.update({...look,...change})
    assert.deepEqual(u.customRegion.value.toArray(),[0,0,0,0])
  }
  await slot.restore({},get)
  slot.update(look)
  assert.deepEqual(u.customRegionMap.value.toArray(),[-1,0])
  assert.equal(u.customRelief.value,null)
})
