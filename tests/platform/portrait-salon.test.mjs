import test from 'node:test'
import assert from 'node:assert/strict'
import {loadData,saveData,simulation,bodyContact,pose,comb,demo} from '../../src/app/salon-physics.js'

const make=()=>[1,-1].map(side=>Float32Array.from(Array.from({length:25},(_,j)=>
  [side*.094,.105-j*.012,.022-j*.002]).flat()))

test('Digital Salon binary has signed little endian counts and XYZ triples',()=>{
  const data=new ArrayBuffer(32),v=new DataView(data)
  v.setInt32(0,1,true)
  v.setInt32(4,2,true)
  for(let i=0;i<6;i++)v.setFloat32(8+4*i,(i-3)/8,true)
  const lines=loadData(data)
  assert.deepEqual([...lines[0]],[-.375,-.25,-.125,0,.125,.25])
  assert.deepEqual(saveData(lines),data)
  assert.throws(()=>loadData(data.slice(0,-1)))
  assert.throws(()=>loadData(new ArrayBuffer(0)))
  v.setFloat32(8,NaN,true)
  assert.throws(()=>loadData(data))
  for(const n of [-1,0,1,900000]){
    v.setInt32(4,n,true)
    assert.throws(()=>loadData(data))
  }
})

test('a comb stroke is local, persistent and preserves roots',()=>{
  const lines=make(),expected=make()
  assert.equal(comb(lines,{point:[.094,-.075,-.008],axis:[0,0,-1],delta:[.016,0,0],radius:.055}),1)
  const reopened=loadData(saveData(lines))
  assert.deepEqual(reopened[1],expected[1])
  assert.deepEqual(reopened[0].slice(0,3),expected[0].slice(0,3))
  assert.ok(reopened[0][45]>expected[0][45]+.015)
})

test('turn, bow and breeze keep roots anchored and particle positions finite',()=>{
  const sim=simulation(make())
  for(const mode of ['turn','bow','wind']){
    sim.reset()
    let contacts=0,motion=0
    for(let frame=0;frame<240;frame++){
      const t=frame/60,{yaw,pitch,wind}=demo(mode,t)
      contacts+=sim.step(pose(yaw,pitch),wind,t).contacts
      for(let i=0;i<sim.xyz.length;i+=sim.stride){
        assert.deepEqual(sim.xyz.subarray(i,i+3),sim.target.subarray(i,i+3))
        const k=i+sim.stride-3
        motion=Math.max(motion,Math.abs(sim.xyz[k]-sim.target[k]))
        assert.ok(bodyContact(sim.xyz.slice(k,k+3),0)<1e-6)
      }
      assert.ok(sim.xyz.every(x=>Number.isFinite(x)&&Math.abs(x)<.4))
    }
    assert.ok(contacts>0)
    assert.ok(motion>.001)
  }
})

test('neck and shoulder contact projects the centre and leaves distant points alone',()=>{
  for(const pos of [[0,-.097,-.023],[.09,-.16,-.04]]){
    assert.ok(bodyContact(pos,0)>0)
    assert.ok(bodyContact(pos,0)<1e-6)
  }
  assert.equal(bodyContact([.22,-.11,.1],0),0)
})

test('intermediate collision sample clears a chord through the shoulder',()=>{
  const strand=Float32Array.of(-.16,-.182,-.053,-.149,-.182,-.053,.149,-.182,-.053)
  function clip(refine){
    const sim=simulation([strand],1,2)
    sim.step(pose(),0,0,refine)
    const p=sim.xyz
    assert.deepEqual(p.subarray(0,3),strand.subarray(0,3))
    return bodyContact([0,1,2].map(i=>(p[3+i]+p[6+i])/2),0)
  }
  assert.ok(clip(false)>.01)
  assert.ok(clip(true)<1e-5)
})
