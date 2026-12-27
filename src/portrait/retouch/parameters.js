// One catalogue for sliders, JSON validation, point picking and change reports.
// Pin coordinates use the interocular frame in mm, never person-specific indices.
const specs=[
  ['faceWidth','脸宽',3,true,58,-37,78],
  ['chinWidth','下巴宽度',2,true,20,-99,96],
  ['chinLength','下巴长度',2,false,0,-111,99],
  ['noseWidth','鼻翼宽度',1.5,true,15,-45,109],
  ['eyeSpacing','眼距',2,true,32,0,94],
  ['eyeSize','眼睛大小',8,true,32,0,94,'%'],
  ['upperLid','上睑弧度',1,true,32,6,94],
  ['lowerLid','下睑弧度',1,true,32,-5,94],
  ['innerX','内眼角横移',1,true,18,-2,97],
  ['innerY','内眼角升降',1,true,18,-2,97],
  ['outerX','外眼角横移',1.5,true,46,1,88],
  ['outerY','外眼角升降',1.5,true,46,1,88],
  ['irisSize','虹膜大小',15,true,32,0,94,'%'],
  ['gazeX','视线左右',12,true,32,0,94,'°'],
  ['gazeY','视线上下',12,true,32,0,94,'°'],
  ['upperLip','上唇厚度',1.5,false,0,-63,112],
  ['lowerLip','下唇厚度',1.5,false,0,-76,112],
  ['cupid','唇峰高度',1.2,true,7,-62,112],
  ['smile','嘴角弧度',2,true,24,-68,98]
]
export const forms=specs.map(([id,label,max,pair,x,y,z,unit='mm'])=>({id,label,max,pair,at:[x,y,z],unit,form:true}))
export const optics=[
  ['yaw','水平角',25,'°'],['pitch','俯仰角',25,'°'],['roll','滚转角',20,'°'],
  ['pan','水平平移',45,'mm'],['lift','垂直平移',45,'mm'],['zoom','焦距调整',40,'%'],['dolly','前后距离',200,'mm']
].map(([id,label,max,unit])=>({id,label,max,unit}))
export const blankCamera=()=>Object.fromEntries(optics.map(f=>[f.id,0]))
export const extended=()=>({
  form:Object.fromEntries(forms.map(f=>[f.id,f.pair?[0,0]:0])),
  sculpt:[],paint:[],blend:Array(8).fill(0),cameras:Array.from({length:8},blankCamera),history:[]
})
const within=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max
const ok=(v,label)=>{if(!v)throw Error('精修参数错误 · '+label)}
const keys=(o,n)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===n
export function extraState(input,legacy,count){
  if(legacy)return extended()
  const {form,sculpt,paint,blend,cameras,history}=input
  ok(keys(form,forms.length),'五官')
  for(const {id,label,max,pair} of forms){
    const v=form[id]
    const check=x=>within(x,-max,max)
    ok(pair?Array.isArray(v)&&v.length===2&&check(v[0])&&check(v[1])&&(!input.mirror||v[0]===v[1]):check(v),label)
  }
  ok(Array.isArray(cameras)&&cameras.length===8&&cameras.every(v=>keys(v,optics.length)&&optics.every(f=>within(v[f.id],-f.max,f.max))),'相机')
  ok(Array.isArray(blend)&&blend.length===8&&blend.every(v=>within(v,0,100)),'融合权重')
  for(const [list,skin] of [[sculpt,false],[paint,true]]){
    ok(Array.isArray(list)&&list.length<=128,'最多 128 个局部点')
    for(const item of list){
      ok(keys(item,skin?7:6)&&Number.isInteger(item.vertex)&&within(item.vertex,0,count-1)&&
        within(item.radius,2,50)&&typeof item.pair==='boolean','局部点、半径或镜像')
      if(skin)ok(within(item.light,-60,60)&&within(item.warm,-40,40)&&within(item.heal,0,100)&&within(item.saturation,-100,100),'修复笔')
      else ok(['dx','dy','dz'].every(k=>within(item[k],-3,3)),'雕刻位移')
    }
  }
  ok(Array.isArray(history)&&history.length<=200&&JSON.stringify(history).length<1500000,'修改记录过长')
  for(const e of history)ok(keys(e,4)&&[e.author,e.note,e.time].every(v=>typeof v==='string'&&v.length<=240)&&
    Array.isArray(e.changes)&&e.changes.length<=512&&e.changes.every(c=>keys(c,3)&&typeof c.path==='string'&&
      /^(?:bindLids|lock|mirror|pose|strength|(?:values|form)\.[a-zA-Z]+(?:\.[01])?|(?:sculpt|paint|blend)\.\d+|cameras\.[0-7]\.[a-zA-Z]+)$/.test(c.path)&&
      Object.hasOwn(c,'from')&&Object.hasOwn(c,'to')),'修改记录')
  return structuredClone({form,sculpt,paint,blend,cameras,history})
}
