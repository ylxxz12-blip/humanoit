import {BufferAttribute,BufferGeometry,Triangle,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'

// GNM landmarks are anatomical points, not vertex IDs. Move each one by
// the displacement of the closest point on the original neutral surface.
// This keeps the original offset (e.g. the nose tip) and excludes poses.
function followSurface(points,base,triangles,moved){
  if(base.every((x,i)=>x===moved[i]))return points
  const mesh=new BufferGeometry()
  mesh.setAttribute('position',new BufferAttribute(base,3))
  mesh.setIndex(new BufferAttribute(triangles,1))
  const tree=new MeshBVH(mesh,{indirect:true})
  const point=new Vector3(),bary=new Vector3(),tri=new Triangle()
  return points.map(p=>{
    const hit=tree.closestPointToPoint(point.fromArray(p))
    const j=3*hit.faceIndex
    const a=3*triangles[j],b=3*triangles[j+1],c=3*triangles[j+2]
    tri.a.fromArray(base,a);tri.b.fromArray(base,b);tri.c.fromArray(base,c)
    if(!tri.getBarycoord(hit.point,bary))throw Error('定位点所在三角面退化，请检查原始头模。')
    return p.map((x,k)=>x+bary.x*(moved[a+k]-base[a+k])+
      bary.y*(moved[b+k]-base[b+k])+bary.z*(moved[c+k]-base[c+k]))
  })
}

export function updateFit(doc,entry,saved,base,triangles,moved,parts,streams){
  const fit=doc.scenes[doc.scene??0].extras?.portraitFit
  if(fit?.version!==1)return
  const {landmarksM,radiiMm}=saved?.fitBase??{
    landmarksM:fit.landmarksM,
    radiiMm:[fit.irises?.left?.radiusMm,fit.irises?.right?.radiusMm]
  }
  if(!Array.isArray(landmarksM)||landmarksM.length!==68||
    !landmarksM.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)))
    throw Error('中性脸定位点无效，请检查原始头模。')
  // Store the original anchors once, just like the rest position and UV
  // streams. Reopening, re-exporting or resetting must not double the edit.
  entry.fitBase={landmarksM,radiiMm}
  fit.landmarksM=followSurface(landmarksM,base,triangles,moved)
  for(const [id,{kind}] of streams){
    if(kind!=='iris')continue
    const {side}=parts.get(id)
    const iris=fit.irises?.[side?'right':'left']
    if(iris&&Number.isFinite(radiiMm?.[side]))
      iris.radiusMm=radiiMm[side]*(1+entry.state.form.irisSize[side]*.01)
  }
}
