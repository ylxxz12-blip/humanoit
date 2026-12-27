import {Quaternion,Vector3} from 'three'
import {sample} from './texel.js'

// The two charts may split, rotate or mirror different triangles. Derive
// the local UV axes from the fitted geometry in the shared neutral space.
function frame({positions,index},uv,vertical){
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  const n=new Vector3(),t=new Vector3(),bitangent=new Vector3()
  let previous=-1,valid=false
  function set(i){
    if(previous===i)return valid
    previous=i
    const j=2*i
    const du=uv[j+2]-uv[j],dv=uv[j+4]-uv[j]
    const eu=(uv[j+3]-uv[j+1])*vertical,ev=(uv[j+5]-uv[j+1])*vertical
    const det=du*ev-dv*eu
    a.fromArray(positions,3*index[i])
    b.fromArray(positions,3*index[i+1]).sub(a)
    c.fromArray(positions,3*index[i+2]).sub(a)
    n.crossVectors(b,c)
    valid=Math.abs(det)>1e-14&&n.lengthSq()>1e-28
    if(!valid)return false
    n.normalize()
    t.copy(b).multiplyScalar(ev).addScaledVector(c,-eu).multiplyScalar(Math.sign(det)).normalize()
    bitangent.crossVectors(n,t).multiplyScalar(Math.sign(det))
    return true
  }
  return {set,n,t,bitangent}
}

// Transport only the deviation from the smooth surface. Copying the full
// object-space normal would bake the source head shape into the moving rig.
export function normalProjector(source,target,image,size,directX=false){
  const from=frame(source,source.texture.uv,1)
  // The raster convention is top-left, vTileUV in the shader is bottom-left.
  const to=frame(target,target.coords,-1)
  const data=new Uint8ClampedArray(4*size*size)
  new Uint32Array(data.buffer).fill(new Uint32Array(Uint8Array.of(128,128,255,255).buffer)[0])
  const scratch=new Float32Array(4),rotate=new Quaternion()
  const x=new Vector3(),y=new Vector3()
  let lastSource=-1,lastTarget=-1,xx,xy,yx,yy
  function project(k,u,v,id,i,amount){
    if(!amount||!from.set(id)||!to.set(i)||from.n.dot(to.n)<0)return
    if(id!==lastSource||i!==lastTarget){
      rotate.setFromUnitVectors(from.n,to.n)
      x.copy(from.t).applyQuaternion(rotate)
      y.copy(from.bitangent).applyQuaternion(rotate)
      xx=x.dot(to.t);xy=y.dot(to.t)
      yx=x.dot(to.bitangent);yy=y.dot(to.bitangent)
      lastSource=id;lastTarget=i
    }
    sample(image,u,v,scratch,0)
    const gain=source.normal.scale*amount
    const a=(scratch[0]-127.5)*gain,b=(scratch[1]-127.5)*gain
    const z=Math.max(.001,scratch[2]-127.5)
    const length=Math.hypot(a,b,z)
    data[k]=127.5+127.5*(xx*a+xy*b)/length
    data[k+1]=127.5+(directX?-127.5:127.5)*(yx*a+yy*b)/length
    data[k+2]=127.5+127.5*z/length
  }
  return {project,data}
}
