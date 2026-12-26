import assert from 'node:assert/strict'
import test from 'node:test'
import {unzipSync} from 'fflate'
import {characterFiles,checkSkinReferences} from '../../src/portrait-transfer/character.js'
import {reviewPath,reviewSource} from '../../src/portrait-transfer/portrait-review.js'
import {motionPath,motionSource} from '../../src/portrait-transfer/person-motion.js'
import {readMorph,writeMorph} from '../../src/portrait-transfer/g2.js'
import {buildPackage} from '../../src/portrait-transfer/package.js'

const name='测试 Head-01'
const path='Custom/Atom/Person/Morphs/female/Humanoit/'+name
const vap='Custom/Atom/Person/Appearance/Preset_'+name+'.vap'
const scene='Saves/scene/Humanoit/'+name+'.json'
const base={positions:new Float64Array(12),locked:new Uint8Array([1,0,0,1])}
const fitted=base.positions.slice()
fitted[3]=0.001
fitted[7]=-0.0002
const input={name,...writeMorph(base,fitted,name)}
const decode=bytes=>JSON.parse(new TextDecoder().decode(bytes))

test('the zipped preset is a head-only overlay and its UID resolves to the exact checked Morph',()=>{
  const report={morphDeltas:2,maxAxisRoundtripMm:1e-7}
  const {files,zip}=characterFiles({...input,report})
  assert.deepEqual({...unzipSync(zip)},{...files,[motionPath]:new TextEncoder().encode(motionSource)})
  for(const invalid of [null,{}, {...report,morphDeltas:1},{...report,maxAxisRoundtripMm:1}]){
    assert.throws(()=>characterFiles({...input,report:invalid}),/回读记录/)
  }
  assert.deepEqual(Object.keys(files).sort(),[path+'.vmi',path+'.vmb',vap,scene].sort())
  const preset=decode(files[vap])
  assert.deepEqual(preset,{setUnlistedParamsToDefault:'false',storables:[
    {id:'geometry',morphs:[{uid:path+'.vmi',name,value:'1'}]}
  ]})
  const [morph]=preset.storables[0].morphs
  const vmi=files[morph.uid],vmb=files[morph.uid.replace(/\.vmi$/,'.vmb')]
  assert.equal(decode(vmi).displayName,morph.name)
  assert.deepEqual(vmi,input.vmi)
  assert.deepEqual(vmb,input.vmb)
  assert.deepEqual(readMorph(base,vmi,vmb),readMorph(base,input.vmi,input.vmb))
})

test('the scene references the same Morph on one dressed stock Person without scripts or external assets',()=>{
  const files=buildPackage(input)
  const data=decode(files[scene])
  assert.equal(data.useSceneLoadPosition,'true')
  assert.deepEqual(data.atoms.map(a=>a.type).sort(),['InvisibleLight','Person','VRController'])
  const person=data.atoms.find(a=>a.type==='Person')
  assert.equal(person.id,'Person')
  const geometry=person.storables.find(s=>s.id==='geometry')
  assert.deepEqual(geometry.morphs,decode(files[vap]).storables[0].morphs)
  assert.equal(geometry.character,'Female 3')
  assert.deepEqual(geometry.clothing,[{id:'Tank Top',enabled:'true'},{id:'Shorts',enabled:'true'}])
  assert.doesNotMatch(JSON.stringify(data),/plugin|\.cs\b|:\/|textures|\.glb|\.dsf/i)
})

test('face diffuse and base character agree in the preset and scene, leaving other texture slots alone',()=>{
  // Synthetic marker stream. Actual image encoding and decoding run in the browser.
  const face=Uint8Array.of(255,216,255,192,0,11,8,0,2,0,2,1,1,17,0,255,217)
  const files=buildPackage({...input,skin:{face,original:'private.glb',faceDiffuseUrl:'outside.jpg'}})
  const faceDiffuseUrl='Custom/Atom/Person/Textures/Humanoit/'+name+'_FaceD.jpg'
  assert.deepEqual(Object.keys(files).sort(),[path+'.vmi',path+'.vmb',vap,scene,faceDiffuseUrl].sort())
  assert.deepEqual(files[faceDiffuseUrl],face)
  assert.deepEqual(files[path+'.vmi'],input.vmi)
  assert.deepEqual(files[path+'.vmb'],input.vmb)
  const preset=decode(files[vap])
  assert.equal(preset.setUnlistedParamsToDefault,'false')
  const person=decode(files[scene]).atoms.find(atom=>atom.type==='Person')
  for(const {storables} of [preset,person]){
    const geometry=storables.find(s=>s.id==='geometry')
    assert.equal(geometry.character,'Female 1')
    assert.deepEqual(geometry.morphs,[{uid:path+'.vmi',name,value:'1'}])
    assert.deepEqual(storables.filter(s=>s.id==='textures'),[{id:'textures',faceDiffuseUrl}])
    assert.doesNotMatch(JSON.stringify(storables),/outside|private|\.glb|\.dsf|\.cs\b/)
  }
  assert.deepEqual(person.storables.find(s=>s.id==='geometry').clothing,
    [{id:'Tank Top',enabled:'true'},{id:'Shorts',enabled:'true'}])
  assert.equal(preset.storables[0].clothing,undefined)
  for(const invalid of [undefined,'untrusted.jpg',new Uint8Array(48),face.slice(0,-2),face.slice(2)]){
    assert.throws(()=>buildPackage({...input,skin:{face:invalid}}),/JPEG/)
  }
})

test('packaging rejects unsafe Windows filenames and mismatched or damaged shape pairs',()=>{
  for(const bad of ['../file','a\\b','aux','COM²','Lpt3','a:b','trailing ','','a'.repeat(65),null])
    assert.throws(()=>buildPackage({...input,name:bad}),/角色包名称/)
  assert.throws(()=>buildPackage({...input,name:'different'}),/不匹配/)
  assert.throws(()=>buildPackage({...input,vmb:input.vmb.slice(0,-1)}),/尺寸/)
  const vmb=input.vmb.slice()
  const view=new DataView(vmb.buffer)
  view.setUint32(4,21556,true)
  assert.throws(()=>buildPackage({...input,vmb}),/越界/)
  view.setUint32(4,1,true)
  view.setFloat32(8,NaN,true)
  assert.throws(()=>buildPackage({...input,vmb}),/非有限/)
})

test('a requested skin cannot silently downgrade to a stock character, and decoded references must agree',()=>{
  const report={morphDeltas:2,maxAxisRoundtripMm:1e-7,skinRequested:true}
  for(const state of [report,{...report,skinRequested:false,skinError:'failed'},{...report,skin:{}}]){
    assert.throws(()=>characterFiles({...input,report:state}),/面部贴图未通过回读/)
  }
  const face=Uint8Array.of(255,216,255,192,0,11,8,0,2,0,2,1,1,17,0,255,217)
  const {zip,files}=characterFiles({...input,report,skin:{face}})
  const read=unzipSync(zip)
  assert(!(reviewPath in files))
  assert.equal(new TextDecoder().decode(read[reviewPath]),reviewSource)
  checkSkinReferences(read,name,face)
  for(const key of [vap,scene])for(const corrupt of [
    s=>{s.find(x=>x.id==='geometry').character='Female 3'},
    s=>{s.find(x=>x.id==='geometry').morphs[0].value='0'},
    s=>{s.find(x=>x.id==='textures').faceDiffuseUrl='other.jpg'},
    s=>{s.push(s.find(x=>x.id==='textures'))}
  ]){
    const data=decode(read[key])
    corrupt((key===vap?data:data.atoms.find(a=>a.type==='Person')).storables)
    const changed={...read,[key]:new TextEncoder().encode(JSON.stringify(data))}
    assert.throws(()=>checkSkinReferences(changed,name,face),/引用错误/)
  }
  assert.throws(()=>checkSkinReferences(read,name,face.slice(2)),/贴图与回读结果不符/)
})

test('transparent neck overlay travels with both references and leaves torso diffuse alone',()=>{
  const report={morphDeltas:2,maxAxisRoundtripMm:1e-7,skinRequested:true}
  const face=Uint8Array.of(255,216,255,192,0,11,8,0,2,0,2,1,1,17,0,255,217)
  // Two synthetic 2x2 swatches, with and without an alpha channel.
  const decal=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP4zwAE/xlA1P//9Z5HIgA2lwbgQN6osgAAAABJRU5ErkJggg==','base64'))
  const rgb=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP4z8DAAMIM/+s9jwAAHMcEin8ZBGoAAAAASUVORK5CYII=','base64'))
  const prefix='Custom/Atom/Person/Textures/Humanoit/'+name
  const neck=prefix+'_Neck.png'
  const skin={face,decal,torsoDiffuseUrl:'ignored.jpg',torsoDecalUrl:'ignored.png'}
  const {zip,files}=characterFiles({...input,report,skin})
  const read=unzipSync(zip)
  assert.deepEqual(read[neck],decal)
  assert.deepEqual(files[neck],decal)
  checkSkinReferences(read,name,face)
  checkSkinReferences(read,name,face,decal)
  for(const key of [vap,scene]){
    const data=decode(read[key])
    const target=key===vap?data:data.atoms.find(a=>a.type==='Person')
    const textures=target.storables.find(s=>s.id==='textures')
    assert.deepEqual(textures,{id:'textures',faceDiffuseUrl:prefix+'_FaceD.jpg',torsoDecalUrl:neck})
    for(const change of [{torsoDecalUrl:'elsewhere.png'},{torsoDecalUrl:undefined},
      {torsoDecalUrl:neck,torsoDiffuseUrl:neck}]){
      Object.assign(textures,change)
      const changed={...read,[key]:new TextEncoder().encode(JSON.stringify(data))}
      assert.throws(()=>checkSkinReferences(changed,name,face,decal),/引用错误/)
    }
  }
  const corrupt=decal.slice()
  corrupt[44]^=1
  for(const invalid of ['private.png',new Uint8Array(),decal.slice(0,-12),decal.slice(1),corrupt,rgb]){
    assert.throws(()=>buildPackage({...input,skin:{face,decal:invalid}}),/PNG/)
  }
  for(const invalid of [undefined,rgb,corrupt]){
    assert.throws(()=>checkSkinReferences({...read,[neck]:invalid},name,face,decal),/头颈贴图与回读结果不符/)
  }
  assert.throws(()=>checkSkinReferences(read,name,face,null),/未请求/)
})
