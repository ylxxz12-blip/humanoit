// The skin on the folded upper lid is only a thin strip at rest. A dark
// sample from an eye socket can spread over the whole eyelid in a blink.
// Stay on the skin surface, stopping at the lash line on both sides.
export function lidWeights(index,count,curves){
  const rim=new Set(),weight=new Float32Array(count)
  for(const {name,indices} of curves){
    if(/^crv_(eyefold|eyecrease)_[lr]$/.test(name))for(const id of indices)weight[id]=1
    if(/^crv_(outer_eyelid_edge_(left|right)_upper|eyelid_upper_[lr])$/.test(name))
      for(const id of indices)rim.add(id)
  }
  for(const id of rim)weight[id]=0
  for(const gain of [.96,.84,.55,.24]){
    const previous=weight.slice()
    for(let i=0;i<index.length;i+=3){
      const a=index[i],b=index[i+1],c=index[i+2]
      if(!(previous[a]||previous[b]||previous[c]))continue
      for(const id of [a,b,c])if(!rim.has(id)&&!previous[id])weight[id]=gain
    }
  }
  return weight
}

// Estimate separate lid colours just above the opening. Only lift samples
// that are much darker than their own surroundings, retaining lash pigment.
export function lidPigment(target,marks){
  const eyes=[37,43].map(i=>({
    x:(marks[i][0]+marks[i+1][0])/2,y:(marks[i][1]+marks[i+1][1])/2,
    z:(marks[i][2]+marks[i+1][2])/2,width:marks[i+2][0]-marks[i-1][0],
    pixels:[],sum:[0,0,0],count:0
  }))
  const {index,lids}=target
  return {
    sample(data,k,q,i,r,s,t){
      const eye=eyes[q.x<0?0:1]
      const dy=(q.y-eye.y)/eye.width
      if(dy>.155&&dy<.28&&Math.abs(q.x-eye.x)<eye.width*.34&&Math.abs(q.z-eye.z)<.009){
        for(let c=0;c<3;c++)eye.sum[c]+=data[k+c]
        eye.count++
      }
      const weight=lids[index[i]]*r+lids[index[i+1]]*s+lids[index[i+2]]*t
      if(weight>0)eye.pixels.push(k,weight)
    },
    finish(data){
      for(const {sum,count,pixels} of eyes){
        if(!count)continue
        const ref=sum.map(v=>v/count),light=ref[0]+2*ref[1]+ref[2]
        for(let i=0;i<pixels.length;i+=2){
          const k=pixels[i],value=data[k]+2*data[k+1]+data[k+2]
          const blend=pixels[i+1]*Math.max(0,.82-value/Math.max(1,light))
          for(let c=0;c<3;c++)data[k+c]+=blend*ref[c]
        }
      }
    }
  }
}
