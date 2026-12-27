export const regionalSlots=['mapFaceOptics','mapFaceResponse']
export const regionalControls=[
  ['Lip','Lip film'],['Scatter','Tissue scatter'],['Cheek','Cheek sheen'],
  ['Specular','Specular map'],['Fold','Fold shading']
].map(([key,label])=>({id:'mapFace'+key+'Weight',label,min:0,max:100,unit:'%',step:1,default:100}))

export function hasRegions(items){
  return regionalSlots.every(key=>items?.[key])
}
export function validateRegions(items){
  const [a,b]=regionalSlots.map(key=>items[key])
  if(!a&&!b)return
  if(!a||!b||a.width!==b.width||a.height!==b.height||a.chart!==b.chart)
    throw Error('Regional skin needs both maps with the same dimensions and UV layout.')
}

export function faceMapControls(attachments){
  const fields=[]
  for(const channel of ['Normal','Roughness']){
    const slot='mapFace'+channel
    if(attachments?.[slot])fields.push({id:slot+'Weight',label:channel+' map weight',
      min:0,max:100,unit:'%',step:1,default:100})
  }
  fields.push({id:'mapFaceDetail',label:'Skin detail over maps',min:0,max:100,unit:'%',step:1,default:0})
  if(hasRegions(attachments))fields.push(...regionalControls)
  return fields
}
