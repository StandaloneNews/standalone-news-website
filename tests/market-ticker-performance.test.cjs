const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');

const base='http://127.0.0.1:8765/';
async function prepare(page){
  await page.addInitScript(() => {
    // Isolate ticker animation from the network and third-party widget timing.
    if(!customElements.get('tv-ticker-tape')){
      customElements.define('tv-ticker-tape',class extends HTMLElement{});
    }
  });
  await page.route('https://widgets.tradingview-widget.com/**',r=>r.abort());
  await page.route('**/api/wire',r=>r.fulfill({json:{checked_at:new Date().toISOString(),feeds:[],items:[]}}));
  await page.route('**/data/news.json',r=>r.fulfill({json:{updated_at:new Date().toISOString(),items:[]}}));
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.locator('#market-motion').waitFor({state:'visible'});
}
async function run(){
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,args:['--no-sandbox']});
 try{
  for(const width of [390,1440]){
   const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'no-preference'});
   await prepare(page);
   const tape=page.locator('#market-top-scroll');
   const track=page.locator('.market-top-track');
   await page.waitForFunction(()=>{
     const a=document.querySelector('.market-top-track').getAnimations();
     return a.length===1 && a[0].playState==='running';
   });
   assert.equal(await tape.getAttribute('tabindex'),null);
   assert.equal(await track.locator('tv-ticker-tape').count(),2);
   assert.equal(await track.locator('tv-ticker-tape[aria-hidden="true"][inert]').count(),1);
   const before=await page.evaluate(()=>{
     const tape=document.querySelector('#market-top-scroll'), animation=document.querySelector('.market-top-track').getAnimations()[0];
     return {scrollLeft:tape.scrollLeft,currentTime:Number(animation.currentTime),duration:animation.effect.getTiming().duration};
   });
   await page.waitForTimeout(450);
   const after=await page.evaluate(()=>{
     const tape=document.querySelector('#market-top-scroll'),animation=document.querySelector('.market-top-track').getAnimations()[0];
     return {scrollLeft:tape.scrollLeft,currentTime:Number(animation.currentTime)};
   });
   assert.ok(after.currentTime>before.currentTime+120,'compositor animation should advance');
   assert.equal(before.scrollLeft,after.scrollLeft,'native scroll must NOT be written on every frame');
   assert.equal(after.scrollLeft,0);
   const pause=page.getByRole('button',{name:'Pause ticker'});
   await pause.click();
   assert.equal(await track.evaluate(el=>el.getAnimations().length),0,'ticker canceled when manually paused');
   assert.ok(await tape.evaluate(e=>e.scrollLeft)>0,'visible quote position preserved on pause');
   assert.equal(await page.getByRole('button',{name:'Play ticker'}).isVisible(),true);
   await page.getByRole('button',{name:'Scroll market quotes right'}).click();
   const afterClick=await tape.evaluate(e=>e.scrollLeft);
   assert.ok(afterClick>0,'manual arrow still works');
   await page.getByRole('button',{name:'Play ticker'}).click();
   await page.waitForFunction(()=>document.querySelector('.market-top-track').getAnimations().some(a=>a.playState==='running'));
   assert.equal(await tape.evaluate(e=>e.scrollLeft),0,'native scrollbar reset after switching to compositor');
   // When offscreen, the animation must not keep running in the background.
   await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
   await page.waitForFunction(()=>{
     const a=document.querySelector('.market-top-track').getAnimations()[0];
     return a && a.playState==='paused';
   });
   await page.evaluate(()=>window.scrollTo(0,0));
   await page.waitForFunction(()=>{
     const a=document.querySelector('.market-top-track').getAnimations()[0];
     return a && a.playState==='running';
   });
   // Reduced-motion preference changes pause continuous scrolling.
   await page.emulateMedia({reducedMotion:'reduce'});
   await page.waitForFunction(()=>document.querySelector('.market-top-track').getAnimations().length===0);
   assert.equal(await page.getByRole('button',{name:'Play ticker'}).isVisible(),true);
   console.log('COMPOSITOR TICKER',width,'PASSED',{duration:before.duration,elapsed:Math.round(after.currentTime-before.currentTime)});
   await page.close();
  }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
