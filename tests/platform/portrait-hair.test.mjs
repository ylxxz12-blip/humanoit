import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {hairLibrary,defaults,styles} from '../../src/app/portrait-hair.js'

test('presets reuse the fitted scalp and parameters are reversible',t=>{
  const ctx={createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData(){}}
  const old=globalThis.document
  globalThis.document={createElement:()=>({getContext:()=>ctx})}
  t.after(()=>{if(old)globalThis.document=old;else delete globalThis.document})
  const base=new T.Group()
  function mesh(name){
    const o=new T.Mesh(new T.BoxGeometry(.1,.02,.01).translate(0,.095,.09),new T.MeshStandardMaterial())
    o.material.name='Hair.'+name
    base.add(o)
    return o
  }
  const knot=mesh('Knot'),cap=mesh('Sweep'),wisps=mesh('Wisps')
  wisps.geometry.setIndex(Array(610).fill([0,1,2]).flat())
  const lib=hairLibrary(new T.Group(),base,()=>{})
  assert.equal(defaults.style,"bun")
  assert.ok(knot.visible)
  t.after(()=>lib.dispose())
  const initial=cap.geometry.attributes.position.array.slice()
  const sizes=new Set()
  for(const style of Object.keys(styles)){
    lib.change({...defaults,style})
    assert.equal(knot.visible,style==='bun')
    assert.equal(lib.root.children.length,knot.visible?1:2)
    if(knot.visible)continue
    const g=lib.root.getObjectByName('Style_'+style).geometry
    assert.ok(Number.isFinite(g.boundingSphere.radius))
    const m=lib.root.getObjectByName("Style_"+style).material
    assert.ok(m.anisotropy>0&&m.alphaTest>0&&m.isMeshPhysicalMaterial)
    assert.ok(g.attributes.uv.count===g.attributes.position.count)
    sizes.add(g.boundingSphere.radius)
  }
  assert.equal(sizes.size,4)
  lib.change({style:'bun',line:9})
  assert.ok(cap.geometry.attributes.position.getY(0)>initial[1])
  lib.change({style:'bun',volume:145,wisps:50})
  assert.ok(cap.geometry.attributes.position.getX(0)>initial[0])
  assert.equal(wisps.geometry.drawRange.count,915)
  lib.change({style:'bun',wisps:0})
  lib.change({style:'bun',wisps:0,color:'#abcdef'})
  assert.equal(wisps.visible,false)
  assert.equal(cap.material.color.getHexString(),'abcdef')
  lib.change({style:'bun'})
  assert.deepEqual(cap.geometry.attributes.position.array,initial)
  assert.equal(wisps.visible,true)
  assert.throws(()=>lib.change({style:'unknown'}))
})

import {springChain,hairMotion} from '../../src/app/portrait-hair-motion.js'

test('root stays pinned and tip settles after a pull, including slow frames',()=>{
  const chain=springChain(),target=new T.Vector3(.05,-.02,.01)
  for(let i=0;i<60;i++)chain.step(1/60,target)
  assert.equal(chain.nodes[0].lengthSq(),0)
  assert.ok(chain.nodes[5].x>.025)
  assert.ok(chain.nodes[5].x>chain.nodes[1].x)
  target.setScalar(0)
  for(let i=0;i<100;i++)chain.step(10,target)
  assert.equal(chain.step(.03,target),false)
})

test('wind and pointer capture bend only free ends and stop restores the mesh',t=>{
  const raf=globalThis.requestAnimationFrame,caf=globalThis.cancelAnimationFrame
  let tick
  globalThis.requestAnimationFrame=f=>{tick=f;return 1}
  globalThis.cancelAnimationFrame=()=>{tick=null}
  t.after(()=>{globalThis.requestAnimationFrame=raf;globalThis.cancelAnimationFrame=caf})
  const mesh=new T.Mesh(new T.PlaneGeometry(.2,.3),new T.MeshPhysicalMaterial({alphaTest:.32,anisotropy:.84}))
  mesh.name='Style_pony'
  const p=mesh.geometry.attributes.position,rest=p.array.slice()
  const camera=new T.OrthographicCamera(-.2,.2,.2,-.2,.01,2)
  camera.position.z=1
  camera.updateMatrixWorld()
  const handlers={},brush={ariaPressed:'false'},fan={ariaPressed:'false'}
  const canvas={style:{},getBoundingClientRect:()=>({left:0,top:0,width:400,height:400}),
    addEventListener:(k,v)=>handlers[k]=v,removeEventListener:k=>delete handlers[k],
    setPointerCapture:id=>assert.equal(id,1)}
  const motion=hairMotion(mesh,new T.Group(),()=>{})
  const unbind=motion.bind(canvas,camera,{querySelector:s=>s==='[data-brush]'?brush:fan})
  fan.onclick()
  const now=performance.now()
  for(let i=1;i<15;i++)tick(now+16*i)
  assert.ok(p.getX(0)>rest[0])
  assert.equal(p.getX(2),rest[6])
  motion.stop()
  assert.deepEqual(p.array,rest)
  brush.onclick()
  const event={pointerId:1,button:0,clientX:112,clientY:63,stopImmediatePropagation(){}}
  handlers.pointerdown(event)
  handlers.pointermove({...event,clientX:170})
  for(let i=1;i<15;i++)tick(now+16*(i+15))
  assert.ok(p.getX(0)>rest[0]+.015)
  handlers.pointerup(event)
  for(let i=30;i<300&&tick;i++)tick(now+16*i)
  assert.deepEqual(p.array,rest)
  unbind()
  assert.deepEqual(handlers,{})
})
