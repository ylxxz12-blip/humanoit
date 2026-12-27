import test from 'node:test'
import assert from 'node:assert/strict'
import {MeshStandardMaterial,Scene,ShaderChunk,ShaderLib,Vector3} from 'three'
import {keyDiameterLimit} from '../../src/studio/close-light.js'
import {keyDiskScale,keyDiskReceiver} from '../../src/studio/key-disk.js'
import {makeLight} from '../../src/studio/rig-light.js'

test('a disk casts a penumbra proportional to the physical gap at any key distance and cone',()=>{
  const scene=new Scene(),rig=makeLight(scene)
  for(const [cm,angle] of [[35,16],[90,52],[250,124]]){
    rig.setMood('daylight',{keySpot:true,keyDistance:cm,keyCone:angle})
    scene.updateMatrixWorld()
    const key=rig.activeKey,shadow=key.shadow
    shadow.updateMatrices(key)
    const depth=d=>new Vector3(0,0,-d).applyMatrix4(shadow.camera.projectionMatrix).z*.5+.5
    const receiver=cm*.01,diameter=26
    for(const gap of [0,.003,.042]){
      const blocker=receiver-gap
      const uv=keyDiskScale(key,diameter)*(depth(receiver)-depth(blocker))
      const radius=uv*2*receiver*Math.tan(key.angle)
      assert.ok(Math.abs(radius-diameter*.0005*gap/blocker)<1e-12)
    }
  }
  rig.dispose()
})

test('only a shadow-casting key spot with a positive, bounded diameter enables the disk',()=>{
  const rig=makeLight(new Scene())
  assert.equal(keyDiskScale(rig.key,40),0)
  rig.setMood('daylight',{keySpot:true,fillSpot:true})
  assert.equal(keyDiskScale(rig.activeFill,40),0)
  for(const value of [0,-1,null,NaN,Infinity,'4',undefined])assert.equal(keyDiskScale(rig.activeKey,value),0)
  const scale=keyDiskScale(rig.activeKey,keyDiameterLimit)
  assert.ok(scale>0)
  assert.equal(keyDiskScale(rig.activeKey,1e6),scale)
  rig.dispose()
})

test('a receiver keeps standard shader chunks intact and changes variant only at zero',()=>{
  const material=new MeshStandardMaterial(),receiver=keyDiskReceiver(material)
  const stock=ShaderLib.standard.fragmentShader,begin=ShaderChunk.lights_fragment_begin
  function compile(){
    const shader={uniforms:{},fragmentShader:stock}
    receiver.compile(shader)
    return shader
  }
  const initial=material.version
  receiver.update(0)
  assert.equal(compile().fragmentShader,stock)
  assert.equal(material.version,initial)
  receiver.update(1)
  const active=compile()
  assert.equal(material.version,initial+1)
  assert.ok(active.fragmentShader.includes('keyDiskShadow( spotShadowMap[ i ]'))
  assert.ok(active.fragmentShader.includes('getShadow( directionalShadowMap[ i ]'))
  assert.equal(ShaderChunk.lights_fragment_begin,begin)
  receiver.update(2)
  assert.equal(active.uniforms.keyDiskScale.value,2)
  assert.equal(material.version,initial+1)
  receiver.update(0)
  assert.equal(compile().fragmentShader,stock)
  assert.equal(material.version,initial+2)
  assert.equal(active.uniforms.keyDiskScale.value,0)
  material.dispose()
})


// SKIN_BROWSER=1 node --test tests/studio/key-disk.test.mjs
// A synthetic half-plane blocks the left side. Move the receiver away
// without moving the shadow boundary or changing the light diameter.
if(process.env.SKIN_BROWSER==='1')test('a recessed receiver widens both halves of the key penumbra',async t=>{
  const {chromium}=await import('playwright-core')
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const material=new MeshStandardMaterial(),receiver=keyDiskReceiver(material)
  const shader={fragmentShader:'#include <shadowmap_pars_fragment>',uniforms:{}}
  receiver.update(1)
  receiver.compile(shader)
  material.dispose()
  const rows=await page.evaluate(code=>{
    const canvas=document.createElement('canvas')
    canvas.width=64;canvas.height=4
    const gl=canvas.getContext('webgl2')
    const program=gl.createProgram()
    function attach(kind,source){
      const shader=gl.createShader(kind)
      gl.shaderSource(shader,'#version 300 es\n'+source)
      gl.compileShader(shader)
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
      gl.attachShader(program,shader)
    }
    attach(gl.VERTEX_SHADER,`void main(){
      gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
    }`)
    attach(gl.FRAGMENT_SHADER,`precision highp float;
      #define USE_SHADOWMAP
      #define SHADOWMAP_TYPE_PCF_SOFT
      #define NUM_SPOT_LIGHT_SHADOWS 1
      #define NUM_DIR_LIGHT_SHADOWS 0
      #define saturate(x) clamp(x,0.,1.)
      #define texture2D texture
      uniform sampler2D depths;
      out vec4 color;
      float unpackRGBAToDepth(vec4 texel){return texel.r;}
      float texture2DCompare(sampler2D map,vec2 uv,float z){return step(z,texture(map,uv).r);}
      ${code}
      void main(){
        vec4 clip=vec4(gl_FragCoord.xy/64.,gl_FragCoord.y<2.?.505:.625,1.);
        prepareKeyDisk(clip);
        color=vec4(keyDiskShadow(depths,vec2(64.),1.,0.,0.,clip));
      }`)
    gl.linkProgram(program)
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
    gl.useProgram(program)
    gl.uniform1f(gl.getUniformLocation(program,'keyDiskScale'),1)
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture())
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST)
    gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,64,64,0,gl.RED,gl.UNSIGNED_BYTE,
      Uint8Array.from({length:4096},(_,i)=>i%64<32?128:255))
    gl.drawArrays(gl.TRIANGLES,0,3)
    const bytes=new Uint8Array(64*4*4)
    gl.readPixels(0,0,64,4,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
    return [0,2].map(row=>Array.from({length:24},(_,i)=>bytes[(64*row+i+20)*4]))
  },shader.fragmentShader.replace('#include <shadowmap_pars_fragment>',''))
  const [near,far]=rows
  assert.deepEqual([near[8],near[15]],[0,255])
  assert.ok(far[8]>0&&far[15]<255&&far[8]<far[15])
  for(const row of rows){
    assert.deepEqual([row[0],row.at(-1)],[0,255])
    assert.ok(row.slice(1).every((v,i)=>v>=row[i]))
  }
})
