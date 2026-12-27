import {Matrix3,Vector3} from 'three'
import {solveAlignment} from '../conform/similarity.js'

// Measure motion relative to the neutral, in upright metres. A second export
// can use the same names with different amplitudes, pupil angles or signs.
function gaze(rest,posed){
  const {matrix}=solveAlignment(rest,posed,{scale:false})
  return [matrix[8],matrix[9]]
}

export function previewMotion(root){
  const turn=new Matrix3(),rotation=root.userData.portraitCamera?.photoRotation
  if(rotation)turn.set(...rotation.flat())
  const eyes=[]
  let skin
  root.updateMatrixWorld()
  root.traverse(mesh=>{
    if(!mesh.isMesh||!mesh.morphTargetInfluences?.some(x=>x!==0))return
    const eye=/^eye[._-]?[lr]$/i.test(mesh.name)
    if(!eye&&!/^(skin|portrait|gnm)$/i.test(mesh.name))return
    const p=mesh.geometry.attributes.position
    if(p.count>500000)throw Error('人像表情网格过大。')
    const rest=new Float32Array(3*p.count),posed=new Float32Array(rest.length)
    const v=new Vector3()
    for(let i=0;i<p.count;i++){
      v.fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld).applyMatrix3(turn).toArray(rest,3*i)
      mesh.getVertexPosition(i,v).applyMatrix4(mesh.matrixWorld).applyMatrix3(turn).toArray(posed,3*i)
    }
    if(eye)eyes.push(gaze(rest,posed))
    else skin={rest,posed}
  })
  if(!skin&&!eyes.length)return
  const direction=[0,1].map(k=>eyes.reduce((s,v)=>s+v[k]/eyes.length,0))
  return {skin,direction}
}

// Bounded least squares with weak damping. The columns come from posing
// this fitted identity, so existing muscle coupling is present in the solve.
export function solveControls(target,columns){
  const residual=target.slice(),values={},keys=Object.keys(columns)
  const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0)
  for(let pass=0;pass<32;pass++)for(const key of keys){
    const col=columns[key],old=values[key]??0
    const length=dot(col,col)
    const x=(dot(col,residual)+old*length)/(length+1)
    const next=Math.max(key.startsWith('look')?-.85:0,Math.min(.85,x))
    for(let i=0;i<col.length;i++)residual[i]-=col[i]*(next-old)
    values[key]=next
  }
  return Object.fromEntries(Object.entries(values).filter(([,v])=>Math.abs(v)>.003))
}

export function fitExpression(body,head,fit,points,motion){
  const {skin,direction}=motion
  const scan=fit.reconstructedPositionsCm
  const sites=points.filter(p=>p.region==='head'&&+p.name.slice(1)>=4&&+p.name.slice(1)<=32)
  const target=[]
  for(const {index} of sites){
    const q=3*index
    let id=-1,best=.007**2
    if(skin)for(let i=0;i<skin.rest.length;i+=3){
      const d=(skin.rest[i]-scan[q]*.01)**2+(skin.rest[i+1]-scan[q+1]*.01)**2+(skin.rest[i+2]-scan[q+2]*.01)**2
      if(d<best){best=d;id=i}
    }
    for(let k=0;k<3;k++)target.push(id<0?0:1000*(skin.posed[id+k]-skin.rest[id+k])/fit.scale)
  }
  // Both globe axes carry more weight than a single skin site. The eye
  // controls also move the lids, which the skin rows then compensate for.
  target.push(...direction.map(v=>40*v))
  if(target.some(v=>!Number.isFinite(v)||Math.abs(v)>30))throw Error('预览表情超出可迁移范围。')
  const rest={positions:body.base}
  const pose=expression=>body.head.apply(rest,{...head,expression,rawExpression:{}}).head
  const neutral=pose({})
  function measure(expression){
    const moved=pose(expression),out=[]
    for(const {index} of sites)for(let i=index*3;i<3*index+3;i++)
      out.push(1000*(moved.anchor[i]-neutral.anchor[i]))
    const l=gaze(neutral.eyeLeft,moved.eyeLeft),r=gaze(neutral.eyeRight,moved.eyeRight)
    out.push(20*(l[0]+r[0]),20*(l[1]+r[1]))
    return out
  }
  const columns={}
  // The supported GNM keys are closed-mouth smiles, relaxation and gaze.
  // Opening the jaw or stretching the lids to reduce a point residual can
  // reveal teeth or sclera that were covered in the reference.
  for(const key of ['lookX','lookY','smile','cheekRaise','squint','lidRelax','stretch','purse'])
    columns[key]=measure({[key]:.25}).map(v=>4*v)
  const expression=solveControls(target,columns)
  const error=sample=>Math.hypot(...sample.map((x,i)=>target[i]-x))
  const before=Math.hypot(...target),after=error(measure(expression))
  return {expression:after<before?expression:{},before,after:Math.min(before,after)}
}
