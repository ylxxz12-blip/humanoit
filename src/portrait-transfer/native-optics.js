import {sampleRGBA} from './texel.js'
import {readPNG} from '../platform/read-png.js'

// The fourth channel is specular intensity. A browser canvas would multiply
// the other three by this value and lose colour precision in matte regions.
// Store two opaque RGB maps, sharing a layer in the existing relief array.
export function opticalProjector(source,size){
  const {pixels:data,width,height}=readPNG(source.bytes,{rgba:true})
  const image={data,width,height},pixel=new Float32Array(4)
  const optics=new Uint8ClampedArray(4*size*size)
  const response=new Uint8ClampedArray(optics.length)
  for(let i=3;i<optics.length;i+=4)optics[i]=response[i]=255
  function project(k,u,v,weight,occlusion){
    sampleRGBA(image,u,v,pixel,0)
    optics[k]=pixel[0]*source.lip
    optics[k+1]=pixel[1]*source.scatter
    optics[k+2]=pixel[2]*source.cheek
    response[k]=pixel[3]*source.shine
    response[k+1]=255-source.fold*(255-occlusion)
    response[k+2]=255*weight
  }
  return {optics,response,project}
}
