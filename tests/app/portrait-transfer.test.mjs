import {test} from 'node:test'
import assert from 'node:assert/strict'
import {glbId,readHead,seedMarks,suggestBaseMarks} from '../../src/portrait-transfer/source.js'
import {raster,frameFor,compareViews} from '../../src/portrait-transfer/view.js'
import {readMorph} from '../../src/portrait-transfer/g2.js'
import {transfer,correspondences} from '../../src/portrait-transfer/review.js'

function glb(patch=()=>{}){
  const data=new Uint8Array(60)
  new Float32Array(data.buffer,0,9).set([-.1,0,0,.1,0,0,0,.1,.1])
  new Uint16Array(data.buffer,36,3).set([0,1,2])
  data[44]=2
  new Float32Array(data.buffer,48,3).set([.02,0,0])
  const doc={
    buffers:[{byteLength:60}],nodes:[{name:'Skin',mesh:0}],meshes:[{weights:[.5],
      primitives:[{attributes:{POSITION:0},indices:1,targets:[{POSITION:2}]}]}],
    accessors:[{count:3,componentType:5126,type:'VEC3',bufferView:0},
      {count:3,componentType:5123,type:'SCALAR',bufferView:1},
      {count:3,componentType:5126,type:'VEC3',sparse:{count:1,
        indices:{bufferView:2,componentType:5121},values:{bufferView:3}}}],
    bufferViews:[[0,36],[36,6],[44,1],[48,12]].map(([byteOffset,byteLength])=>({byteOffset,byteLength,buffer:0}))
  }
  patch(doc,data)
  const raw=JSON.stringify(doc), json=raw.padEnd(Math.ceil(raw.length/4)*4)
  const glb=new ArrayBuffer(28+json.length+60)
  new Uint32Array(glb,0,5).set([0x46546c67,2,glb.byteLength,json.length,0x4e4f534a])
  new Uint8Array(glb,20,json.length).set(new TextEncoder().encode(json))
  new Uint32Array(glb,20+json.length,2).set([60,0x004e4942])
  new Uint8Array(glb,28+json.length,60).set(data)
  return glb
}

test('reuse pose and marks only for matching GLB content',async()=>{
  const first=await glbId(glb())
  assert.match(first,/^[0-9a-f]{64}$/)
  assert.equal(first,await glbId(glb()))
  assert.notEqual(first,await glbId(glb(d=>d.meshes[0].weights[0]=0)))
})

test('GLB reads sparse artist keys, rotates points with the skin, rejects external and invalid data',()=>{
  const m=readHead(glb(),{photo_rotation:[[0,1,0],[-1,0,0],[0,0,1]],transfer_marks_m:[[.01,.1,.1]]})
  assert.deepEqual(m.index,Uint32Array.of(0,1,2))
  assert.deepEqual(m.marks,[[.1,-.01,.1]])
  assert.ok(m.marks[0].every((v,i)=>Math.abs(v-m.positions[i+6])<1e-7))
  for(const change of [d=>d.buffers[0].uri='x', d=>d.nodes[0].skin=0,d=>d.bufferViews[1].byteLength=3,
    (_,b)=>b[44]=3,(_,b)=>b[36]=11, d=>d.accessors[0].count=500001]){
    assert.throws(()=>readHead(glb(change)))
  }
})

test('infer four editable base points on visible skin, never fill holes or overwrite manual points',()=>{
  const nine=()=>[null,[-.015,.03,.09],[.015,.03,.09],null,[0,0,.11],null,null,
    [-.02,-.03,.09],[.02,-.03,.09],null,null,[0,-.02,.09],[0,-.04,.09]]
  const view={scale:1000,screen:([x,y])=>[x*1000,y*1000],pick:(x,y)=>[x/1000,y/1000,.09]}
  const marks=nine()
  suggestBaseMarks(marks,view)
  assert.ok(marks[5][1]<0&&marks[5][1]>marks[11][1])
  assert.ok(marks[6][1]<marks[12][1])
  assert.ok(marks[9][0]<0&&marks[10][0]>0)
  const sparse=nine(),manual=[.01,-.007,.089]
  sparse[10]=manual
  suggestBaseMarks(sparse,{...view,pick:(x,y)=>x<-.01?null:[x/1000,y/1000,y< -50?.06:.09]})
  assert.equal(sparse[9],null)
  assert.equal(sparse[10],manual)
  assert.equal(sparse[6],null)
  assert.equal(sparse[5],null)
  const incomplete=nine()
  incomplete[1]=null
  suggestBaseMarks(incomplete,view)
  assert.equal(incomplete[5],null)
})

// Purely analytic arched surface with a small local displacement. The pins
// define the protocol, not the anatomy or topology of a real figure.
function patch(n,bump){
  const verts=[],tris=[],locked=[]
  const id=(x,y)=>x+(n+1)*y
  function point(u,v){
    return [u*.08,v*.10,.103-.20*u*u+bump*Math.exp(-12*(u*u+v*v))]
  }
  for(let y=0;y<=n;y++)for(let x=0;x<=n;x++){
    verts.push(...point(2*x/n-1,2*y/n-1))
    locked.push(y===0?1:0)
    if(y&&x){
      const i=id(x,y)
      tris.push(i-n-2,i-n-1,i,i-n-2,i,i-1)
    }
  }
  const marks=[[-.6,.3],[-.2,.3],[.2,.3],[.6,.3],[0,0],[0,-.1],[0,-.7],[-.3,-.3],[.3,-.3],
    [-.2,-.1],[.2,-.1],[0,-.2],[0,-.4],[0,.3]].map(p=>point(...p))
  return {positions:Float64Array.from(verts),index:Uint32Array.from(tris),marks,locked:Uint8Array.from(locked)}
}

test('fixed camera, matching depth, contour and point order',()=>{
  const base=patch(20,0),ref=raster(base,frameFor(base),0,240)
  const [x,y]=ref.screen(base.marks[4])
  assert.ok(Math.abs(ref.pick(x,y)[2]-base.marks[4][2])<.001)
  assert.equal(raster({...base,index:base.index.slice().reverse()},frameFor(base),0,240).pick(x,y),null)
  const {metrics}=compareViews(ref,ref,base.marks)
  assert.equal(metrics.depthMm.p95,0)
  assert.equal(metrics.contourMm.p95,0)
  assert.equal(metrics.unmatched,0)
  const source=structuredClone(base)
  source.marks[13]=null
  assert.equal(correspondences(base,source).length,13)
  source.marks[1]=source.marks[0]
  assert.throws(()=>correspondences(base,source),/顺序/)
  source.marks[1]=null
  assert.throws(()=>correspondences(base,source),/13/)
  const points=seedMarks({...base,face:[2,10,12],eyes:[[3,1],[12,20]],lips:[3,10,19]})
  assert.equal(points[0][0],base.positions[3])
  assert.equal(points[3][0],base.positions[60])
  assert.equal(points[4][2],base.positions[32])
})

test('fit, export and compare reloaded geometry at all 3 angles',()=>{
  const base=patch(20,0),source=patch(40,.003)
  const {report,views,vmi,vmb}=transfer({base,source,name:'Analytic'})
  assert.deepEqual(views.map(v=>v.angle),[0,45,90])
  assert.ok(views.every(v=>v.metrics.depthMm.n>0&&v.metrics.contourMm.n>0))
  assert.ok(report.maxAxisRoundtripMm < 1e-5)
  assert.equal(report.correspondences,14)
  assert.ok(report.fit.surfaceAfterMm<report.fit.surfaceBeforeMm)
  const p=readMorph(base,vmi,vmb)
  assert.deepEqual(p.slice(0,63),base.positions.slice(0,63))
  assert.ok(!JSON.stringify(report).includes('positions'))
})
