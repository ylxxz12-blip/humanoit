import {lidPigment} from './native-lids.js'
import {bakeSurface} from './bake.js'
import {decode,tint} from './image.js'
import {sample} from './texel.js'
import {opticalProjector} from './native-optics.js'
import {normalProjector} from './native-normal.js'

const image=({bytes,mime})=>decode(new Blob([bytes],{type:mime}))
async function png(data,size){
  const canvas=new OffscreenCanvas(size,size)
  canvas.getContext('2d').putImageData(new ImageData(data,size),0,0)
  const blob=await canvas.convertToBlob({type:'image/png'})
  return new Uint8Array(await blob.arrayBuffer())
}

export async function nativeSkin({source,target,skin,size=2048,directX=false},progress){
  if(!Number.isInteger(size)||size<8||size>4096)throw Error('UV 输出尺寸无效。')
  const color=await image(source.texture)
  tint(color,source.texture.factor)
  const rough=source.roughness&&await image(source.roughness)
  const regional=source.optics&&opticalProjector(source.optics,size)
  const normal=source.normal&&normalProjector(source,target,await image(source.normal),size,directX)
  if(!/^#[0-9a-f]{6}$/i.test(skin))throw Error('请先选择角色的身体肤色。')
  const rgb=skin.match(/[0-9a-f]{2}/gi).map(x=>parseInt(x,16))
  const scratch=new Uint8ClampedArray(4)
  const chin=source.landmarks[8][1],height=source.landmarks[27][1]-chin
  // The source bust can stop above the native collar. Keep the facial
  // distance limit, but allow the lower neck to fade to the body colour.
  const start=chin-.25*height
  function pack(data,k,u,v,q,distance,id,i){
    const f=Math.min(1,Math.max(0,(start-q.y)/(.51*height),(distance-.005)/.012))
    const weight=f*f*(3-2*f)
    normal?.project(k,u,v,id,i,1-weight)
    for(let c=0;c<3;c++)data[k+c]+=weight*(rgb[c]-data[k+c])
    // The glTF metallic-roughness texture stores linear roughness in G.
    // Carry it in the spare byte through dilation for identical UV edges.
    if(rough){
      sample(rough,u,v,scratch,0)
      data[k+3]=(1-weight)*scratch[1]*source.roughness.factor+weight*140
    }
    regional?.project(k,u,v,1-weight,rough?scratch[0]:255)
  }
  const neck=Uint8ClampedArray.of(...rgb,rough?140:255)
  const collar={start,fill:(data,k)=>data.set(neck,k)}
  const pigment=target.lids&&lidPigment(target,source.landmarks)
  const chart={coords:target.coords,count:target.index.length/3,pack,collar,pigment,normal:normal?.data}
  if(regional)chart.extraMaps=[regional.optics,regional.response]
  const {data,stats}=bakeSurface(source,target,color,size,progress,chart)
  const maps={}
  if(regional){
    maps.mapFaceOptics=await png(regional.optics,size)
    maps.mapFaceResponse=await png(regional.response,size)
  }
  if(normal)maps.mapFaceNormal=await png(normal.data,size)
  if(rough){
    const gray=new Uint8ClampedArray(data.length)
    for(let i=0;i<data.length;i+=4){
      gray[i]=gray[i+1]=gray[i+2]=data[i+3]
      gray[i+3]=data[i+3]=255
    }
    maps.mapFaceRoughness=await png(gray,size)
  }
  maps.mapFaceBaseColor=await png(data,size)
  return {maps,stats}
}
