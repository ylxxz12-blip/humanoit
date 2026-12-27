import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempDisposable,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {zipSync} from 'fflate'
import {chunks,writeGlb} from '../../src/rig/sparse.js'
import {openHead} from '../../src/portrait/retouch/model.js'
import {readProject,writeProject} from '../../src/portrait/retouch/project.js'
import {adopt,describe,record,restore} from '../../src/portrait/retouch/history.js'
import {blankCamera,forms} from '../../src/portrait/retouch/parameters.js'
import {calibrate,calibratedView,projection} from '../../src/portrait/retouch/calibration.js'
import {fitDepth} from '../../src/portrait/retouch/depth-fit.js'
import {Vector3} from 'three'
import {linearPng} from '../../src/platform/linear-png.js'
import {readPNG} from '../../src/portrait/retouch/texture.js'
import {regions,setDepth,setMirror} from '../../src/portrait/retouch/shape.js'

// Synthetic, metre-scale grid with a split seam, two named eye attachments,
// a mock expression delta and an opaque image payload. No subject data.
const front=[.14,.05,1.2]
function fixture({skin=false,modify=()=>{}}={}){
  const xyz=[-.03,-.05,.122, 0,-.039,.126, .03,-.05,.122, -.03,.005,.092, 0,.005,.104, .03,.005,.092, 0,-.039,.126]
  const normals=new Float32Array(21)
  for(let i=2;i<21;i+=3)normals[i]=1
  const data=[
    new Float32Array(xyz),normals,new Uint16Array([0,1,3,3,1,4,6,2,5,6,5,4]),
    new Float32Array(14),new Float32Array(21).fill(.0001),new Uint8Array([12,35,156,43]),
    new Float32Array([0,1,0,0,0,0,1])
  ]
  const bytes=new Uint8Array(data.reduce((n,a)=>n+a.byteLength,0))
  let offset=0
  const bufferViews=data.map(a=>{
    const q={buffer:0,byteOffset:offset,byteLength:a.byteLength}
    bytes.set(new Uint8Array(a.buffer),offset)
    offset+=a.byteLength
    return q
  })
  const primitive={indices:2,attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:3},targets:[{POSITION:4}]}
  const mesh={name:skin?'Skin':'Portrait',primitives:[primitive],weights:[0],extras:{targetNames:['smile']}}
  const eye={name:'eye',primitives:[{attributes:{POSITION:0},indices:2}]}
  const nodes=[{mesh:0,weights:[0]},{name:'Eye.L',mesh:1,translation:[.031,0,.081]},
    {name:'Eye.R',mesh:1,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,-.031,0,.081,1]},
    {name:'Enamel.Upper',mesh:1},{name:'world',children:[0,1,2,3]}]
  const camera={pos:front,up:[0,1,0],target:[0,0,0],aspect:1,fov:14}
  const json={asset:{version:'2.0'},scene:0,scenes:[{nodes:[4]}],nodes,meshes:[mesh,eye],
    buffers:[{byteLength:bytes.length}],bufferViews,images:[{bufferView:5,mimeType:'image/png'}],
    extras:skin?{}:{referenceCameras:Array(8).fill(camera),humanoitDepthFields:{noseTip:6}},
    accessors:['VEC3','VEC3','SCALAR','VEC2','VEC3'].map((type,i)=>({
      type,bufferView:i,count:i===2?12:7,componentType:i===2?5123:5126
    }))}
  modify(json,bytes)
  return writeGlb(json,bytes)
}

test('mirroring, independent sides and strict per-head parameter import',async()=>{
  const head=await openHead(fixture()),s=structuredClone(head.state)
  const malar=regions.find(r=>r.id==='malar')
  setDepth(s,malar,1,1.37)
  assert.deepEqual(s.values.malar,[1,1])
  setMirror(s,false,0)
  setDepth(s,malar,1,-.223)
  assert.deepEqual(s.values.malar,[1,-.22])
  assert.throws(()=>head.check({...s,mirror:true}))
  setMirror(s,true,1)
  assert.deepEqual(s.values.malar,[-.22,-.22])
  for(const invalid of [{strength:NaN},{lock:1},{pose:2},{pose:.5},{extra:true},{model:'other'},
    {values:{...s.values,noseTip:1.1}},{values:{...s.values,brow:[0]}}]){
    assert.throws(()=>head.check({...s,...invalid}))
  }
  const other=await openHead(fixture({modify:json=>delete json.extras.humanoitDepthFields}))
  assert.throws(()=>other.check(s),/不匹配/)
})

test('locked, calibrated displacement follows the frontal ray, preserves seam and respects the per-vertex mask',async()=>{
  const h=await openHead(fixture()),s=structuredClone(h.initial)
  assert.deepEqual(h.deform(s).positions,h.base)
  s.values.noseTip=.7
  const {positions:v,normals}=h.deform(s)
  assert.deepEqual(v.slice(3,6),v.slice(18,21))
  assert.deepEqual(normals.slice(3,6),normals.slice(18,21))
  assert.deepEqual(v.slice(6,18),h.base.slice(6,18))
  assert.equal(h.pick(1).region.id,'noseTip')
  const delta=Array.from(v.slice(3,6),(x,i)=>x-h.base[3+i])
  assert.ok(Math.abs(Math.hypot(...delta)-.0007)<1e-8)
  for(const k of [0,1]){
    const project=p=>(p[3+k]-front[k])/(p[5]-front[2])
    assert.ok(Math.abs(project(v)-project(h.base))<1e-8)
  }
  s.lock=false
  assert.equal(h.deform(s).positions[3],h.base[3])
  assert.notEqual(v[3],h.base[3])
})

test('bake, reopen and reset keep mesh topology, UVs, texture bytes, expression deltas and original nodes',async()=>{
  const original=Buffer.from(fixture()),copy=Buffer.from(original)
  const h=await openHead(original),s=structuredClone(h.initial)
  s.values.eyeDepth=[.5,.5];s.values.mouthDepth=-.2
  s.pose=1;s.strength=.8
  const baked=h.bake(s),b=chunks(baked),a=chunks(original)
  assert.deepEqual(original,copy)
  assert.deepEqual(b.json.meshes[0].weights,[.8])
  assert.deepEqual(b.json.nodes[0].weights,[.8])
  assert.equal(b.json.meshes[0].primitives[0].targets.length,1)
  assert.ok(b.json.nodes[1].translation[2]>.081)
  assert.ok(b.json.nodes[2].matrix[14]>.081)
  assert.ok(b.json.nodes[3].translation[2]<0)
  const from=a.json.bufferViews[2].byteOffset
  assert.equal(Buffer.compare(a.bin.subarray(from),b.bin.subarray(from,a.bin.length)),0)
  const reopened=await openHead(baked)
  assert.deepEqual(reopened.state,s)
  assert.deepEqual(reopened.bake(reopened.state),baked)
  const reset=chunks(reopened.bake(reopened.initial))
  assert.deepEqual(reset.json.nodes,a.json.nodes)
  assert.equal(Buffer.compare(a.bin,reset.bin.subarray(0,a.bin.length)),0)
})

test('uncalibrated Skin with identity parent has eight standard views and optional normals',async()=>{
  const h=await openHead(fixture({skin:true,modify:json=>delete json.meshes[0].primitives[0].attributes.NORMAL}))
  assert.equal(h.calibrated,false)
  assert.equal(h.views.length,8)
  assert.ok(h.views.every(v=>v.ortho))
  const s=structuredClone(h.initial)
  s.mirror=false;s.values.eyeDepth=[0,-.58]
  const v=h.deform(s).positions
  for(let i=0;i<v.length;i++)if(i%3!==2)assert.equal(v[i],h.base[i])
  const b=h.bake(s),nodes=chunks(b).json.nodes
  assert.deepEqual(nodes[1].translation,[.031,0,.081])
  assert.ok(nodes[2].matrix[14]<.081)
  assert.deepEqual((await openHead(b)).state,s)
})

test('invalid cameras, foreign rigs, malformed streams and external URLs are rejected',async()=>{
  for(const modify of [
    j=>j.extras.referenceCameras.pop(),
    j=>j.nodes[4].translation=[1,0,0],
    j=>j.images[0].uri='other.png',
    j=>j.meshes[0].name='Body',
    j=>j.bufferViews[0].byteLength=8,
    j=>j.accessors[0].sparse={},
    j=>j.skins=[{}],
    (j,b)=>new Float32Array(b.buffer)[0]=NaN,
    (j,b)=>new Uint16Array(b.buffer,j.bufferViews[2].byteOffset,1)[0]=500
  ])await assert.rejects(openHead(fixture({modify})))
  await assert.rejects(readProject(zipSync({'model.glb':fixture(),'Portrait.glb':fixture()})))
})

test('CLI and browser kernel agree, ZIP photos remain separate and old outputs are never overwritten',async t=>{
  const temp=await mkdtempDisposable(join(tmpdir(),'retouch-fixture-'))
  t.after(()=>temp.remove())
  const dir=temp.path
  const input=join(dir,'base.zip'),params=join(dir,'edit.json'),out=join(dir,'new.glb')
  const photos=new Map([[7,{type:'image/jpeg',bytes:new Uint8Array([32,117,20])}]])
  const archive=writeProject(fixture(),photos)
  const p=await readProject(archive)
  assert.deepEqual(p.photos,photos)
  await writeFile(input,archive)
  const run=(...flags)=>execFileSync(process.execPath,['scripts/portrait-retouch.mjs',input,...flags],{stdio:'pipe'})
  run('--params',params)
  const state=JSON.parse(await readFile(params,'utf8'))
  state.values.noseTip=-.3
  await writeFile(params,JSON.stringify(state))
  run('--apply',params,'--out',out)
  const result=await readProject(await readFile(out))
  assert.equal(result.head.state.history[0].author,'脚本')
  assert.equal(result.head.state.values.noseTip,-.3)
  assert.equal(Buffer.compare(await readFile(out),p.head.bake(result.head.state)),0)
  assert.equal(result.photos.size,0)
  const edited=join(dir,'authored.json')
  run('--set','lock=false','--set','form.eyeSpacing=0.4','--author','AI','--note','test','--params',edited)
  const changes=JSON.parse(await readFile(edited))
  assert.deepEqual(changes.form.eyeSpacing,[.4,.4])
  assert.equal(changes.history[0].changes.length,3)
  assert.equal(changes.history[0].note,'test')
  assert.throws(()=>run('--set','form.eyeSize=1','--out',join(dir,'locked.glb')))
  assert.throws(()=>run('--out',out))
})

test('v1 sidecars migrate with zeros, v2 validates every control and brush limit',async()=>{
  const h=await openHead(fixture())
  const {model,values,lock,mirror,pose,strength}=h.initial
  assert.deepEqual(h.check({model,values,lock,mirror,pose,strength,format:'humanoit.portrait/1'}),h.initial)
  assert.equal(forms.length,19)
  for(const f of forms){
    const s=structuredClone(h.initial),bad=f.max+.01
    s.form[f.id]=f.pair?[bad,bad]:bad
    assert.throws(()=>h.check(s))
  }
  for(const patch of [s=>s.form.irisSize=[3,4],s=>s.cameras[5].yaw=28,s=>s.blend[1]=101,
    s=>s.sculpt.push({vertex:7,pair:false,dx:0,dy:0,dz:1,radius:8}),
    s=>s.paint.push({vertex:3,pair:false,light:0,warm:2,heal:5,saturation:0,radius:1}),
    s=>s.history.push({author:'AI',note:'',time:'',changes:[{path:'__proto__.polluted',from:3,to:7}]})]){
    const s=structuredClone(h.initial)
    patch(s)
    assert.throws(()=>h.check(s))
  }
})

test('sparse per-action history distinguishes sides, preserves authors, restores and detects hand edits',async()=>{
  const h=await openHead(fixture()),base=h.initial
  const draft=structuredClone(base)
  draft.mirror=false;draft.lock=false
  draft.form.eyeSpacing[1]=.35
  const first=record(base,draft,'AI','distance')
  const d=structuredClone(first)
  d.sculpt.push({vertex:1,pair:false,dx:0,dy:0,dz:.4,radius:12})
  d.cameras[2].pitch=3
  const next=record(first,d,'鼠标')
  const edited=(await openHead(h.bake(next))).state
  assert.equal(edited.history.length,2)
  assert.ok(describe(edited.history[0].changes.at(-1))[0].label.includes('右'))
  assert.deepEqual(restore(edited,1,h.check),first)
  assert.deepEqual(restore(edited,0,h.check),base)
  assert.deepEqual(adopt(base,edited,h.check),edited)
  edited.form.eyeSpacing[1]=.23
  assert.throws(()=>restore(edited,0,h.check))
  assert.equal(adopt(base,edited,h.check).history[0].author,'导入参数')
})

test('local sculpt has bounded falloff, welded seams and depth-only projection',async()=>{
  const h=await openHead(fixture())
  const s=structuredClone(h.initial)
  s.sculpt.push({vertex:1,pair:false,dx:0,dy:0,dz:.9,radius:4})
  const {positions:v}=h.deform(s)
  assert.notDeepEqual(v,h.base)
  assert.deepEqual(v.slice(3,6),v.slice(18,21))
  assert.deepEqual(v.slice(6,18),h.base.slice(6,18))
  assert.ok(Math.abs((v[3]-front[0])/(v[5]-front[2])-(h.base[3]-front[0])/(h.base[5]-front[2]))<1e-8)
})

test('landmark calibration recovers synthetic camera without moving the head and resets native nodes',async()=>{
  const bytes=fixture({modify:j=>{
    // The cameras deliberately share a name, with just one native node.
    j.extras.referenceCameras[0].name='A'
    j.nodes.push({camera:0,translation:front,rotation:[0,0,0,1]})
    j.cameras=[{name:'A',type:'perspective',perspective:{yfov:.24,znear:.005}}]
  }})
  const h=await openHead(bytes),s=structuredClone(h.initial)
  const m=projection(calibratedView(h.views[0],{...blankCamera(),yaw:4,pitch:-2,pan:3,zoom:5,roll:.8}))
  const pairs=[[-.04,0,.08],[.04,0,.08],[0,.04,.09],[0,-.06,.11],[0,0,.126],[.03,-.04,.09]].map(xyz=>{
    const v=new Vector3(...xyz).applyMatrix4(m)
    return {xyz,x:(1+v.x)*.5,y:(1-v.y)*.5}
  })
  const fit=calibrate(h.views[0],blankCamera(),pairs)
  assert.ok(fit.after<.08&&fit.before>10)
  assert.throws(()=>calibrate(h.views[0],blankCamera(),pairs.slice(0,3)))
  s.cameras[0]=fit.offset
  const baked=h.bake(s),again=await openHead(baked)
  assert.notDeepEqual(chunks(baked).json.nodes[5].translation,front)
  assert.deepEqual(again.deform(again.state).positions,h.base)
  assert.deepEqual(again.bake(again.state),baked)
  assert.deepEqual(chunks(again.bake(again.initial)).json.cameras,chunks(bytes).json.cameras)
})

test('shared atlas receives occlusion-aware photos and local color, survives GLB reload and reset',async()=>{
  const src=chunks(fixture())
  const j=src.json,tex=linearPng(new Uint8Array(64*64*3).fill(145),64,64,3)
  const uv=new Float32Array(src.bin.buffer,src.bin.byteOffset+j.bufferViews[3].byteOffset,14)
  uv.set([.1,.85,.5,.85,.9,.85,.1,.1,.5,.1,.9,.1,.5,.85])
  const bytes=new Uint8Array(src.bin.length+tex.length)
  bytes.set(src.bin);bytes.set(tex,src.bin.length)
  j.images[0].bufferView=j.bufferViews.push({buffer:0,byteOffset:src.bin.length,byteLength:tex.length})-1
  j.buffers[0].byteLength=bytes.length
  j.materials=[{pbrMetallicRoughness:{baseColorTexture:{index:0}}}];j.textures=[{source:0}]
  j.meshes[0].primitives[0].material=0
  const glb=writeGlb(j,bytes)
  const photos=new Map([[0,{type:'image/png',bytes:linearPng(new Uint8Array(16*16*3).fill(175),16,16,3)}]])
  const h=await openHead(glb,photos),s=structuredClone(h.initial)
  s.blend[0]=50
  assert.ok(h.tex.render(s).changed>0)
  s.paint.push({vertex:1,pair:false,light:22,warm:5,saturation:5,radius:15,heal:10})
  const {pixels}=h.tex.render(s)
  assert.ok(pixels.some(v=>v>168))
  const baked=h.bake(s),out=chunks(baked)
  const b=out.json.bufferViews[out.json.images[0].bufferView]
  assert.deepEqual(readPNG(out.bin.slice(b.byteOffset,b.byteOffset+b.byteLength)).pixels,pixels)
  const reopened=await openHead(baked)
  assert.deepEqual(reopened.bake(reopened.state),baked)
  const reset=chunks(reopened.bake(reopened.initial))
  assert.deepEqual(reset.json.images,j.images)
  assert.deepEqual(reset.bin.slice(0,bytes.length),bytes)
  assert.throws(()=>readPNG(new Uint8Array(60)))

  // Simulate a regional bake after painting. Leave both previous images
  // in place and append the new albedo, followed by another data view.
  const doc=out.json,extra=linearPng(new Uint8Array(16*16*3).fill(94),16,16,3)
  const at=out.bin.length,bin=new Uint8Array(at+extra.length+4)
  bin.set(out.bin);bin.set(extra,at);bin.set([7,8,9,10],at+extra.length)
  doc.buffers[0].byteLength=bin.length
  doc.images.push({mimeType:'image/png',bufferView:doc.bufferViews.length})
  doc.bufferViews.push({buffer:0,byteOffset:at,byteLength:extra.length},
    {buffer:0,byteOffset:at+extra.length,byteLength:4})
  doc.textures[0].source=1
  doc.materials[0].extras={portraitOptics:'lip-scatter-cheek-specular-v1'}
  const regional=await openHead(writeGlb(doc,bin),photos)
  assert.deepEqual(regional.state.paint,[])
  assert.ok(regional.state.blend.every(x=>x===0))
  assert.equal(regional.state.history.at(-1).author,'Front V3')
  const edited=regional.bake({...regional.state,paint:s.paint})
  const after=await openHead(edited,photos)
  assert.deepEqual(after.state.paint,s.paint)
  assert.deepEqual(after.bake(after.state),edited)
  assert.deepEqual(chunks(edited).bin.slice(0,bin.length),bin)
  assert.deepEqual(after.tex.get().pixels,readPNG(extra).pixels)
})

test('neutral transfer bindings follow the resting triangle and iris edits exactly once',async()=>{
  const original=fixture({modify:json=>{
    // Halfway along a triangle edge. Only its second vertex moves.
    const point=[-.015,-.0445,.124]
    json.scenes[0].extras={portraitFit:{version:1,landmarksM:Array(68).fill(point),
      irises:{left:{radiusMm:6,srgb:[30,18,14]},right:{radiusMm:5,srgb:[35,20,18]}}}}
    json.meshes[1].primitives[0].attributes.TEXCOORD_0=3
  }})
  const fit=bytes=>chunks(bytes).json.scenes[0].extras.portraitFit
  const h=await openHead(original),s=structuredClone(h.state)
  s.lock=false;s.pose=1;s.strength=.75
  s.form.irisSize=[10,10];s.values.noseTip=.5
  const baked=h.bake(s),binding=fit(baked)
  assert.ok(Math.abs(binding.landmarksM[30][2]-.12425)<1e-7)
  assert.ok(Math.abs(binding.irises.left.radiusMm-6.6)<1e-7)
  assert.equal(binding.irises.right.radiusMm,5.5)
  const reopened=await openHead(baked)
  assert.deepEqual(reopened.bake(reopened.state),baked)
  assert.deepEqual(fit(reopened.bake(reopened.initial)),fit(original))
})

function lidFixture(change=()=>{}){
  return fixture({modify:json=>{
    const marks=Array.from({length:68},()=>[0,0,.1])
    for(const [i,x] of [[36,-.03],[42,.03]]){
      // Offset the visible upper lid from the default brush by 9 mm.
      marks.splice(i,6,...[[-14,-8],[-5,-4],[5,-4],[14,-8],[5,-12],[-5,-12]]
        .map(([dx,y])=>[x+dx*.001,y*.001,.092]))
    }
    change(marks)
    json.scenes[0].extras={portraitFit:{version:1,landmarksM:marks}}
    for(const name of ['TearLine.L','LabialMucosa']){
      const mesh=json.meshes.push({name,primitives:[{attributes:{POSITION:4}}]})-1
      json.scenes[0].nodes.push(json.nodes.push({name,mesh})-1)
    }
  }})
}

test('lid binding uses the neutral curves, follows a single side and round trips the action',async()=>{
  const h=await openHead(lidFixture())
  assert.equal(h.canBindLids,true)
  const {bindLids,...v2}=h.state
  assert.equal(bindLids,false)
  assert.deepEqual(h.check(v2),h.initial)
  const s=structuredClone(h.state)
  s.mirror=false;s.lock=false;s.form.upperLid=[.5,0]
  const old=h.deform(s).positions
  const edit=record(h.state,{...s,bindLids:true},'test')
  // The synthetic grid vertices sit above the actual lids.
  const next=h.deform(edit).positions
  assert.equal(next[10],h.base[10])
  assert.ok(next[16]-h.base[16]<.00005&&old[16]-h.base[16]>.0004)
  assert.equal(describe(edit.history[0].changes.find(c=>c.path==='bindLids'))[0].label,'眼睑定位')
  assert.deepEqual(restore(edit,0,h.check),h.initial)
  const baked=h.bake(edit),again=await openHead(baked)
  assert.deepEqual(again.bake(again.state),baked)
  assert.deepEqual(again.deform(again.initial).positions,h.base)
  assert.deepEqual([...h.streams.values()].map(s=>s.kind),['lash','lip'])
  const blended={...s,blend:[1,...s.blend.slice(1)]}
  assert.notEqual(h.textureKey(blended),h.textureKey({...blended,bindLids:true}))
})

test('bindLids rejects missing, reversed or closed lids and non-boolean settings',async()=>{
  for(const glb of [fixture(),lidFixture(m=>{m[36]=m[39]}),lidFixture(m=>{m[44]=m[46]})]){
    const h=await openHead(glb)
    assert.equal(h.canBindLids,false)
    assert.throws(()=>h.check({...h.state,bindLids:true}),/眼睑/)
    assert.throws(()=>h.check({...h.state,bindLids:'false'}))
  }
})

test('the CLI protects the front when switching lid profiles and records an unlocked edit',async t=>{
  const temp=await mkdtempDisposable(join(tmpdir(),'lid-profile-'))
  t.after(()=>temp.remove())
  const input=join(temp.path,'face.glb'),out=join(temp.path,'saved.glb')
  await writeFile(input,lidFixture())
  const run=(...args)=>execFileSync(process.execPath,['scripts/portrait-retouch.mjs',input,
    '--set','bindLids=true',...args,'--out',out],{stdio:'pipe'})
  assert.throws(()=>run(),e=>e.stderr?.toString().includes('lock=false'))
  run('--set','lock=false','--set','form.lowerLid=0.1')
  const {head}=await readProject(await readFile(out))
  assert.equal(head.state.bindLids,true)
  assert.deepEqual(head.state.form.lowerLid,[.1,.1])
  assert.deepEqual(restore(head.state,0,head.check),head.initial)
})

// Three separate cameras see the same synthetic nose displacement.
async function depthExample(){
  const bytes=fixture({modify(json){
    const c=json.extras.referenceCameras
    for(const [i,x] of [[1,-.72],[2,.72],[3,.48]])c[i]={...c[0],pos:[x,.01,1.1],target:[0,0,.1]}
  }})
  const head=await openHead(bytes),truth=structuredClone(head.state)
  truth.values.noseTip=.78
  function observations(state){
    return {model:head.model,views:[2,3,4].map(view=>{
      const pose=Number(view===3),strength=.75
      const v=head.posed(state,pose,strength),m=projection(head.lens(state,view-1))
      const points=[0,1,2,3,4,5].map(vertex=>{
        const p=new Vector3().fromArray(v,vertex*3).applyMatrix4(m)
        return {vertex,x:(p.x+1)/2,y:(1-p.y)/2}
      })
      return {view,pose,strength,holdout:view===4,points}
    })}
  }
  return {bytes,head,truth,observations,spec:observations(truth)}
}

test('joint depth keeps the front, expression, cameras and evaluation views separate',async()=>{
  const {head,spec,observations,truth}=await depthExample()
  const original=structuredClone(head.state)
  const {state,metrics}=fitDepth(head,head.state,spec)
  assert.deepEqual(head.state,original)
  const actual=head.deform(state).positions,expected=head.deform(truth).positions
  assert.ok(actual.every((x,i)=>Math.abs(x-expected[i])<.00003))
  assert.equal(state.pose,0)
  assert.deepEqual(state.cameras,original.cameras)
  assert.ok(metrics.maxFrontPx<.001&&metrics.maxMm<1)
  for(const v of metrics.views)assert.ok(v.afterPx<v.beforePx)
  spec.views[2].points[1].x+=.02
  assert.deepEqual(fitDepth(head,head.state,spec).state,state)
  assert.throws(()=>fitDepth(head,truth,observations(truth)),/原参数/)
  const brush={vertex:1,radius:24,pair:true,dx:0,dy:0,dz:2}
  truth.sculpt.push(brush)
  const plan={...observations(truth),brushes:[{vertex:1,radius:24}]}
  const first=fitDepth(head,head.state,plan)
  assert.equal(first.state.sculpt.length,1)
  assert.ok(first.state.sculpt[0].dz>0)
  assert.deepEqual(head.state,original)
  const edited=structuredClone(first.state)
  edited.sculpt[0].dz=.15
  assert.equal(fitDepth(head,edited,plan).state.sculpt.length,1)
})

test('joint depth rejects ambiguous, uncalibrated or insufficient constraints',async()=>{
  const {head,spec}=await depthExample()
  const run=s=>fitDepth(head,head.state,s)
  assert.throws(()=>fitDepth(head,{...head.state,lock:false},spec),/锁定/)
  const uncalibrated=await openHead(fixture({skin:true}))
  assert.throws(()=>fitDepth(uncalibrated,uncalibrated.state,spec),/标定/)
  assert.throws(()=>run({...spec,model:'other'}),/不匹配/)
  assert.throws(()=>run({...spec,brushes:[{vertex:1,radius:1}]}),/半径/)
  const [a,b,c]=spec.views
  for(const views of [[a],[a,a],[a,c],[null,b],[{...a,view:1},b],[{...b,pose:2},a]])
    assert.throws(()=>run({...spec,views}))
  const p=a.points[0]
  for(const change of [{weight:0},{x:NaN},{y:1.1},{vertex:999},{vertex:1}]){
    assert.throws(()=>run({...spec,views:[{...a,points:[{...p,...change},...a.points.slice(1)]},b]}))
  }
  assert.throws(()=>run({...spec,views:[{...a,points:a.points.map(p=>({...p,y:0}))},b]}),/有效点不足/)
  const same=await openHead(fixture({modify(json){
    json.extras.referenceCameras[1]=head.views[1]
    json.extras.referenceCameras[2]=head.views[1]
  }}))
  assert.throws(()=>fitDepth(same,same.state,{...spec,views:[a,{...a,view:3}]}),/夹角/)
})

test('CLI saves a reversible joint edit, private detector input and separate metrics',async t=>{
  const {bytes,spec}=await depthExample()
  const temp=await mkdtempDisposable(join(tmpdir(),'joint-'))
  t.after(()=>temp.remove())
  const path=name=>join(temp.path,name)
  const png=linearPng(Uint8Array.of(90,90,90),1,1,3)
  await writeFile(path('in.zip'),writeProject(bytes,new Map([1,2,3].map(i=>[i,{type:'image/png',bytes:png}]))))
  await writeFile(path('points'),JSON.stringify(spec))
  const run=(...args)=>execFileSync(process.execPath,['scripts/portrait-retouch.mjs',path('in.zip'),...args],{stdio:'pipe'})
  run('--depth-source',path('src'))
  assert.deepEqual(JSON.parse(await readFile(path('src/source.json'))).views,[2,3,4])
  assert.deepEqual(await readFile(path('src/03.image')),Buffer.from(png))
  assert.throws(()=>run('--depth-source',path('src')))
  const solve=['--fit-depth',path('points'),'--metrics',path('metrics')]
  assert.throws(()=>run(...solve,'--set','lock=false'))
  run(...solve,'--out',path('result.zip'),'--author','AI','--note','joint fit')
  const {head,photos}=await readProject(await readFile(path('result.zip')))
  assert.equal(photos.size,3)
  assert.equal(head.state.history.length,1)
  assert.equal(head.state.history[0].note,'joint fit')
  assert.deepEqual(restore(head.state,0,head.check),head.initial)
  assert.ok(JSON.parse(await readFile(path('metrics'))).views[2].holdout)
  assert.throws(()=>run(...solve))
})

test('surface skin is independent of photo and old material bytes, preserving mesh and edits',async t=>{
  const dir=await mkdtempDisposable(join(tmpdir(),'skin-study-'))
  t.after(()=>dir.remove())
  const path=name=>join(dir.path,name)
  function model(fill){
    return fixture({modify(d,bytes){
      const p=d.meshes[0].primitives[0]
      p.material=0
      d.materials=[{pbrMetallicRoughness:{baseColorTexture:{index:0},metallicRoughnessTexture:{index:1}},
        normalTexture:{index:2}}]
      d.bufferViews.push({...d.bufferViews[5]},{...d.bufferViews[5]})
      d.textures=[0,1,2].map(source=>({source}))
      d.images=[5,7,8].map(bufferView=>({bufferView,mimeType:'image/png'}))
      const uv=new Float32Array(bytes.buffer,d.bufferViews[3].byteOffset,14)
      uv.set([0,0,.5,0,1,0,0,1,.5,1,1,1,.5,0])
      // Deliberately not decodable: the shader must never read the old maps.
      bytes.fill(fill,d.bufferViews[5].byteOffset,d.bufferViews[5].byteOffset+4)
    }})
  }
  const src=await openHead(model(12))
  const plan={size:64,tone:[184,134,108],brows:false,triangles:Array.from(src.triangles),
    anchors:Array.from({length:68},()=>[0,.5,1,.5,2,0]),
    masks:Object.fromEntries(['upper_lip','lower_lip','mouth_sock','eye_sockets','ears'].map(k=>[k,Array(7).fill(0)]))}
  await writeFile(path('bindings'),JSON.stringify(plan))
  const run=out=>execFileSync(process.execPath,['scripts/portrait-skin.mjs',path('source.zip'),
    path('bindings'),path(out)],{stdio:'pipe'})
  const edit=record(src.state,{...src.state,values:{...src.state.values,noseTip:.4}},'AI','depth')
  for(const i of [12,99]){
    const h=await openHead(model(i))
    const photos=new Map([[0,{type:'image/png',bytes:linearPng(Uint8Array.of(i,0,0),1,1,3)}]])
    await writeFile(path('source.zip'),writeProject(h.bake(edit),photos))
    run(String(i))
    const {head,photos:kept}=await readProject(await readFile(path(i+'/Portrait.zip')))
    assert.deepEqual(kept,photos)
    assert.deepEqual(head.state,edit)
    assert.deepEqual(head.deform(edit).positions,src.deform(edit).positions)
    assert.equal(head.tex.get().width,64)
    assert.equal(head.tex.get().height,64)
    assert.deepEqual(restore(head.state,0,head.check),head.initial)
    assert.throws(()=>run(String(i)))
  }
  for(const name of ['BaseColor.png','Normal.png','Roughness.png','Portrait.glb']){
    assert.deepEqual(await readFile(path('12/'+name)),await readFile(path('99/'+name)))
  }
  const mr=readPNG(await readFile(path('12/Roughness.png')))
  assert.ok(mr.pixels.every((x,i)=>i%3!==2||x===0))
  plan.triangles.reverse()
  await writeFile(path('bindings'),JSON.stringify(plan))
  assert.throws(()=>run('mismatch'),/拓扑/)
})
