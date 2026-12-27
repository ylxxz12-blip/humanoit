import {test} from 'node:test'
import assert from 'node:assert/strict'
import {lidProfile} from '../../src/portrait/retouch/lids.js'

test('upper and lower controls follow separate rims, taper at corners and ignore depth outliers',()=>{
  const pts=Array(68).fill([0,0,0])
  for(const [i,x,y] of [[36,-30,0],[42,31,-3]]){
    pts.splice(i,6,...[[-15,-6],[-5,-2],[5,-2],[15,-6],[5,-10],[-5,-10]]
      .map(([dx,dy])=>[x+dx,y+dy,90]))
  }
  const {shift,center}=lidProfile(pts,p=>p)
  assert.deepEqual(center('upperLid',1),[-30,-2,90])
  assert.deepEqual(center('lowerLid',0),[31,-13,90])
  assert.equal(center('outerY',0),undefined)
  for(const [x,y] of [[-30,-2],[31,-5]]){
    assert.equal(shift(x,y,90,1,0),1)
    assert.equal(shift(x,y-8,90,0,1),1)
    assert.ok(shift(x,y-8,90,1,0)<.12)
    assert.ok(shift(x,y,90,0,1)<.12)
    assert.ok(shift(x,y,50,1,0)<.001)
    for(const d of [-15,15])assert.equal(shift(x+d,y,90,1,1),0)
  }
})
