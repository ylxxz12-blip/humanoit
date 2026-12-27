// Shared with the editor. Each invocation makes at most one new authored edit.
import {readFile,writeFile,stat} from 'node:fs/promises'
import {parseArgs} from 'node:util'
import {readProject,writeProject,maxUpload} from '../src/portrait/retouch/project.js'
import {adopt,describe,record} from '../src/portrait/retouch/history.js'
import {calibrate} from '../src/portrait/retouch/calibration.js'
import {setMirror} from '../src/portrait/retouch/shape.js'

function assign(s,expr){
  const pair=expr.indexOf('='),path=expr.slice(0,pair)
  if(pair<1||!/^(?:(?:bindLids|lock|mirror|pose|strength)|(?:form|values)\.[a-zA-Z]+(?:\.[01])?|blend\.[0-7]|(?:sculpt|paint|cameras)\.\d+\.[a-zA-Z]+)$/.test(path))
    throw Error('Expected --set field=value, for example --set values.noseTip=0.4')
  const value=JSON.parse(expr.slice(pair+1))
  const keys=path.split('.'),last=keys.pop()
  let target=s
  for(const k of keys){
    if(!Object.hasOwn(target,k))throw Error('Unknown field '+path)
    target=target[k]
  }
  if(!Object.hasOwn(target,last))throw Error('Unknown field '+path)
  if(path==='mirror')setMirror(s,value,0)
  else target[last]=Array.isArray(target[last])&&typeof value==='number'?[value,value]:value
}
const json=async path=>{
  if((await stat(path)).size>2*1024*1024)throw Error('JSON exceeds 2 MiB.')
  return JSON.parse(await readFile(path,'utf8'))
}
async function main(){
  const flags=['params','apply','out','author','note','report','calibrate','set','sculpt','paint']
  const {values:o,positionals}=parseArgs({allowPositionals:true,options:Object.fromEntries(flags.map(name=>
    [name,{type:'string',multiple:['set','sculpt','paint'].includes(name)}]))})
  const [input]=positionals
  if(positionals.length!==1||(!o.params&&!o.out&&!o.report))
    throw Error('Usage: node scripts/portrait-retouch.mjs MODEL.glb|PROJECT.zip [--apply EDIT.json] [--set field=value] [--author NAME --note NOTE] [--params NEW.json] [--out NEW.glb|NEW.zip] [--report NEW.json]')
  if((await stat(input)).size>maxUpload)throw Error('File exceeds 280 MiB.')
  const {head,photos}=await readProject(await readFile(input))
  const by=o.author??'脚本',note=o.note??''
  if(!by.trim()||by.length>80||note.length>240)throw Error('作者或修改备注太长。')
  const prev=o.apply?adopt(head.state,head.check(await json(o.apply)),head.check,by,note):head.state
  const draft=structuredClone(prev)
  for(const k of ['sculpt','paint'])for(const item of o[k]??[])draft[k].push(JSON.parse(item))
  for(const expr of o.set??[])assign(draft,expr)
  if(draft.lock&&(draft.bindLids!==prev.bindLids||JSON.stringify(draft.form)!==JSON.stringify(prev.form)))throw Error('五官调整会改变正面，请先 --set lock=false。')
  if(draft.lock&&draft.sculpt.some((p,i)=>p.dx!==(prev.sculpt[i]?.dx??0)||p.dy!==(prev.sculpt[i]?.dy??0)))
    throw Error('平面雕刻会改变正面，请先 --set lock=false。')
  if(o.calibrate){
    const {view,points}=await json(o.calibrate),i=view-1
    if(!Number.isInteger(i)||i<0||i>7||!Array.isArray(points))throw Error('Expected view 1–8 and points.')
    const p=head.posed(head.check(draft),draft.pose,draft.strength)
    const fit=calibrate(head.views[i],draft.cameras[i],points.map(({vertex,x,y})=>{
      if(!Number.isInteger(vertex)||vertex<0||vertex>=p.length/3)throw Error('Invalid vertex')
      return {xyz:Array.from(p.subarray(vertex*3,vertex*3+3)),x,y}
    }))
    draft.cameras[i]=fit.offset
    console.log('Camera RMS (1200px)',fit.before.toFixed(2),'→',fit.after.toFixed(2))
  }
  const state=head.check(record(prev,head.check(draft),by,note))
  head.deform(state)
  const save=(path,data)=>writeFile(path,data,{flag:'wx'})
  if(o.out){
    if(!/\.(glb|zip)$/i.test(o.out))throw Error('Expected a new .glb or .zip output file.')
    const glb=head.bake(state)
    await save(o.out,/\.zip$/i.test(o.out)?writeProject(glb,photos):glb)
  }
  if(o.params)await save(o.params,JSON.stringify(state,null,2)+'\n')
  if(o.report)await save(o.report,JSON.stringify(state.history.map(e=>({...e,
    details:e.changes.flatMap(c=>describe(c,head.label))})),null,2)+'\n')
  console.log('Portrait',head.model,'•',head.base.length/3,'vertices •',state.history.length,'edits')
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
