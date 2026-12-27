import {regions} from './shape.js'
import {forms,optics} from './parameters.js'
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const fields=[...regions,...forms,...optics]
const title={bindLids:'眼睑定位',pose:'表情编号',strength:'表情强度',lock:'锁定正面',mirror:'左右对称'}
const brush={dx:'横移',dy:'升降',dz:'深度',light:'明度',warm:'暖度',heal:'修复',saturation:'饱和度',radius:'半径',pair:'镜像',vertex:'顶点'}
export function difference(a,b){
  const changes=[]
  function add(path,from,to){
    if(!same(from,to))changes.push({path,from:from??null,to:to??null})
  }
  for(const k of Object.keys(title))add(k,a[k],b[k])
  for(const group of ['values','form'])for(const f of group==='values'?regions:forms){
    const k=f.id,x=a[group][k],y=b[group][k]
    if(f.pair)for(let i=0;i<2;i++)add(group+'.'+k+'.'+i,x[i],y[i])
    else add(group+'.'+k,x,y)
  }
  for(let i=0;i<8;i++){
    add('blend.'+i,a.blend[i],b.blend[i])
    for(const f of optics)add('cameras.'+i+'.'+f.id,a.cameras[i][f.id],b.cameras[i][f.id])
  }
  for(const group of ['sculpt','paint'])for(let i=0;i<Math.max(a[group].length,b[group].length);i++)
    add(group+'.'+i,a[group][i],b[group][i])
  return changes
}
const value=v=>v===true?'开':v===false?'关':String(v)
function line(label,a,b,unit=''){
  const delta=typeof a==='number'&&typeof b==='number'?Math.round((b-a)*1000)/1000:null
  return {label,detail:value(a)+' → '+value(b)+unit+(delta==null?'':' ('+(delta>0?'+':'')+delta+unit+')')}
}
export function describe({path,from,to},locate=()=>'' ){
  const [group,id,side]=path.split('.')
  if(group==='paint'||group==='sculpt'){
    const item=to??from,k=group==='paint'?'贴图':'雕刻'
    if(!item||!Number.isInteger(item.vertex))return [{label:k,detail:'无效位置'}]
    const head=k+' #'+(+id+1)+' '+locate(item.vertex)+' · v'+item.vertex
    const out=[]
    if(!from||!to)out.push({label:head,detail:to?'新增':'删除'})
    for(const key of Object.keys(brush)){
      if(item[key]==null||key==='vertex'||from?.[key]===to?.[key])continue
      const unit=['heal','saturation'].includes(key)?'%':['dx','dy','dz','radius'].includes(key)?' mm':''
      out.push(line((from&&to?head+' ':'')+brush[key],from?.[key]??'—',to?.[key]??'—',unit))
    }
    return out
  }
  if(group==='blend')return [line('机位 0'+(Number(id)+1)+' 贴图融合',from,to,'%')]
  if(Object.hasOwn(title,group))return [line(title[group],from,to)]
  const cam=group==='cameras',f=fields.find(x=>x.id===(cam?side:id))
  const suffix=cam?'':side==null?'':side==='0'?' · 左':' · 右'
  const label=(cam?'机位 0'+(Number(id)+1)+' ':'')+(f?.label??id)+suffix
  return [line(label,from,to,f?.unit&&f.unit!=='mm'?f.unit:' mm')]
}
// A record is a sparse transaction. Never execute paths supplied by a file.
export function record(a,b,author='鼠标',note='',time=new Date().toISOString()){
  const changes=difference(a,b)
  if(!changes.length)return {...b,history:a.history}
  let history=[...a.history,{author,note,time,changes}].slice(-200)
  while(history.length>1&&JSON.stringify(history).length>=1400000)history=history.slice(1)
  return {...b,history}
}
export function restore(state,index,check){
  const s=structuredClone(state)
  for(let i=s.history.length-1;i>=index;i--){
    const entry=s.history[i]
    for(const {path,from,to} of entry.changes){
      const parts=path.split('.'),key=parts.pop()
      let parent=s
      for(const k of parts){
        if(!Object.hasOwn(parent,k))throw Error('记录中的参数无效。')
        parent=parent[k]
      }
      if(!same(parent[key]??null,to)||!Object.hasOwn(parent,key)&&!(Array.isArray(parent)&&/^\d{1,3}$/.test(key)&&+key<=128))
        throw Error('记录和当前参数有差异，无法回退。')
      parent[key]=from
    }
    for(const k of ['paint','sculpt'])while(s[k].at(-1)===null)s[k].pop()
  }
  s.history.length=index
  return check(s)
}
export function adopt(a,b,check,author='导入参数',note=''){
  // Keep the script's author and individual steps if they replay from here.
  if(b.history.length>a.history.length&&same(a.history,b.history.slice(0,a.history.length))){
    try{
      if(!difference(a,restore(b,a.history.length,check)).length)return b
    }catch{/* Manually edited JSON becomes a fresh transaction. */}
  }
  return record(a,b,author,note)
}
