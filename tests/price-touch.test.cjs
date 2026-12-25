const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
function setup(initial=false){
 const handlers={},global={},options={handleScroll:{vertTouchDrag:initial}},changes=[];
 const box={addEventListener:(k,f)=>handlers[k]=f,getBoundingClientRect:()=>({right:400,top:50,bottom:450})};
 const chart={priceScale:()=>({width:()=>60}),timeScale:()=>({height:()=>30}),options:()=>options,
  applyOptions:o=>{options.handleScroll.vertTouchDrag=o.handleScroll.vertTouchDrag;changes.push(o.handleScroll.vertTouchDrag)}};
 vm.runInNewContext(fs.readFileSync('src/chart-price-touch.js','utf8'),{box,chart,addEventListener:(k,f)=>global[k]=f});
 return {handlers,global,options,changes,touch:(x,y)=>handlers.touchstart({touches:[{clientX:x,clientY:y}]})};
}
test('one finger on the price axis enables native vertical scaling until release',()=>{
 const s=setup();s.touch(370,200);assert.deepEqual(s.changes,[true]);
 s.handlers.touchend({touches:[]});assert.deepEqual(s.changes,[true,false]);
});
test('candles and time axis retain page scrolling; multitouch and cancellation restore settings',()=>{
 const s=setup();s.touch(200,200);s.touch(370,440);assert.deepEqual(s.changes,[]);
 s.touch(370,200);s.handlers.touchstart({touches:[{},{}]});assert.equal(s.options.handleScroll.vertTouchDrag,false);
 s.touch(370,200);s.handlers.touchcancel();assert.equal(s.options.handleScroll.vertTouchDrag,false);
 s.touch(370,200);s.global.blur();assert.equal(s.options.handleScroll.vertTouchDrag,false);
});
test('fullscreen vertical dragging remains enabled after the axis gesture',()=>{
 const s=setup(true);s.touch(370,200);s.handlers.touchend({touches:[]});
 assert.deepEqual(s.changes,[true,true]);
});
