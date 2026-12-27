// Pixel centres, top-left convention on both decoded images and preview canvases.
export function sampleRGBA(image,u,v,out,k){
  interpolate(image,u,v,out,k,4,1,null)
}
export function sample(image,u,v,out,k,light=1,background=null){
  interpolate(image,u,v,out,k,3,light,background)
  out[k+3]=255
}
function interpolate(image,u,v,out,k,channels,light,background){
  const {data,width:w,height:h}=image
  const x=Math.max(0,Math.min(w-1,u*w-.5)),y=Math.max(0,Math.min(h-1,v*h-.5))
  const i=Math.floor(x),j=Math.floor(y),s=x-i,t=y-j
  const a=(j*w+i)*4,b=i+1<w?4:0,c=j+1<h?w*4:0
  const at=a+3
  const alpha=background==null?1:((data[at]*(1-s)+data[at+b]*s)*(1-t)+
    (data[at+c]*(1-s)+data[at+b+c]*s)*t)/255
  for(let d=0;d<channels;d++){
    const at=a+d
    const hi=data[at]*(1-s)+data[at+b]*s
    const lo=data[at+c]*(1-s)+data[at+b+c]*s
    const value=((1-t)*hi+t*lo)*light
    out[k+d]=background==null?value:value*alpha+(1-alpha)*background
  }
}
