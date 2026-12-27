import {Matrix4,Vector3} from 'three'
import {readMorph} from './g2.js'
import {bakeFace,bakeNeck} from './bake.js'
import {frameFor,raster} from './view.js'
import {decode,tint} from './image.js'

export async function transferSkin({source,base,skinSize=2048,neckDecal=false},output,progress){
  if(!source.texture||skinSize===0)return
  if(!base.uv)throw Error(base.uvError||'缺少 Base Female UV。')
  if(![2048,4096].includes(skinSize))throw Error('请选择 2K 或 4K。')
  if(typeof OffscreenCanvas==='undefined'||typeof createImageBitmap==='undefined')
    throw Error('当前浏览器不支持离线贴图转换。')
  progress?.('读取头模原色与 G2F 面部 UV…')
  const {mime,bytes,factor,uv}=source.texture
  const image=await decode(new Blob([bytes],{type:mime}))
  tint(image,factor)
  const positions=new Float64Array(source.positions.length)
  const matrix=new Matrix4().fromArray(output.report.fit.matrix),p=new Vector3()
  for(let i=0;i<positions.length;i+=3)p.fromArray(source.positions,i).applyMatrix4(matrix).toArray(positions,i)
  const ref={...source,positions}
  const target={...base,positions:readMorph(base,output.vmi,output.vmb)}
  const baked=bakeFace(ref,target,image,skinSize,fraction=>
    progress?.('按 G2F 面部 UV 烘焙原色 · '+Math.round(fraction*100)+'% 面片'))
  const canvas=new OffscreenCanvas(skinSize,skinSize)
  canvas.getContext('2d').putImageData(new ImageData(baked.data,skinSize),0,0)
  const jpg=await canvas.convertToBlob({type:'image/jpeg',quality:.98})
  canvas.width=canvas.height=1
  if(!jpg.size||jpg.type!=='image/jpeg')throw Error('浏览器无法写入 JPEG。')
  const proof=await decode(jpg)
  if(proof.width!==skinSize||proof.height!==skinSize)throw Error('纹理回读尺寸不符。')
  let decal,overlay,neck
  if(neckDecal){
    const size=2048
    const layer=bakeNeck(ref,target,image,size,fraction=>
      progress?.('烘焙头颈透明叠层 · '+Math.round(fraction*100)+'% 面片'))
    canvas.width=canvas.height=size
    canvas.getContext('2d').putImageData(new ImageData(layer.data,size,size),0,0)
    const png=await canvas.convertToBlob({type:'image/png'})
    canvas.width=canvas.height=1
    const decoded=await decode(png)
    if(png.type!=='image/png'||decoded.width!==size||decoded.height!==size)
      throw Error('头颈叠层回读失败。')
    let opaque=0,fade=0
    for(let j=3;j<decoded.data.length;j+=4){
      const a=decoded.data[j]
      if(a===255)opaque++
      else if(a>0)fade++
    }
    if(!opaque||!fade||opaque+fade>=size*size)throw Error('头颈叠层缺少透明过渡。')
    overlay=new Uint8Array(await png.arrayBuffer())
    decal={uv:layer.uv,image:decoded}
    neck={...layer.stats,channel:'torsoDecalUrl',encoding:'sRGB PNG',bytes:png.size,opaque,fade}
  }
  const frame=frameFor(ref)
  const colors=output.views.map(({angle,size})=>{
    progress?.('回读面部 JPEG · '+angle+'°')
    return {
      skinSource:raster(ref,frame,angle,size,{uv,image}).rgba,
      skinTarget:raster(target,frame,angle,size,{uv:baked.uv,image:proof,decal}).rgba
    }
  })
  output.skin={face:new Uint8Array(await jpg.arrayBuffer())}
  output.report.skin={...baked.stats,uv:base.uvLabel,source:[image.width,image.height],
    channel:'faceDiffuseUrl',encoding:'sRGB JPEG',bytes:jpg.size}
  if(overlay){
    output.skin.decal=overlay
    output.report.skin.neck=neck
  }
  colors.forEach((color,i)=>Object.assign(output.views[i],color))
}
