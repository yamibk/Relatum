'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const {chromium}=require(process.env.RELATUM_PLAYWRIGHT||'playwright');
(async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'relatum-extra-'));
  const socket=net.createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
  const url='http://127.0.0.1:'+port;
  const service=spawn(process.env.RELATUM_PYTHON||'python',['-B','app.py','--no-browser','--port',String(port)],
    {env:{...process.env,RELATUM_DATA_ROOT:root},windowsHide:true,stdio:'ignore'});
  let browser,page;
  try{
    for(let i=0;i<100;i++){try{if((await fetch(url+'/api/runtime')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
    for(let i=0;i<3;i++){
      const res=await fetch(url+'/api/review-card-create',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({prompt:'问题 '+i,answer:'巴黎',type:'single',options:'巴黎\n伦敦'})});
      assert(res.ok,await res.text());
    }
    browser=await chromium.launch({executablePath:process.env.RELATUM_EDGE_PATH});
    page=await browser.newPage({viewport:{width:1360,height:860}});
    page.setDefaultTimeout(5500);
    const errors=[];page.on('pageerror',e=>{console.error(e);errors.push(e.message);});
    page.on('response',async r=>{if(r.status()>=400&&r.url().includes('/api/review'))console.error(await r.text());});
    await page.addInitScript(()=>{localStorage.setItem('canvas:startWorkspace:v1','canvas');localStorage.setItem('canvas:reviewMode:v1','scheduled');});
    await page.goto(url+'/index.html?view=review');
    const click=action=>page.locator('[data-action="review-'+action+'"]:visible').first().click();
    const round=async(extra=false)=>{
      await click('reveal');
      const response=page.waitForResponse(r=>r.url().endsWith(extra?'/api/review-practice':'/api/review-mark'));
      await click('remembered');assert((await response).ok());
      await page.waitForSelector('.review-actions[aria-busy="false"]',{state:'attached'});
    };
    for(let i=0;i<3;i++)await round();
    const before=await (await fetch(url+'/api/review-cards')).json();
    await page.waitForSelector('[data-group=mixed]');
    await page.screenshot({path:path.join(root,'done.png')});
    await click('start');await round(true);
    await page.waitForSelector('[data-role=review-session-progress]:has-text("1 / 3")');
    await page.goto(url+'/index.html?view=review');await page.waitForSelector('[data-role=review-session-progress]:has-text("1 / 3")');
    await round(true);await round(true);
    await page.waitForSelector('[data-group=mixed]');
    assert.deepEqual(await (await fetch(url+'/api/review-cards')).json(),before);
    await click('start');await page.waitForSelector('[data-action=review-reveal]');
    await page.screenshot({path:path.join(root,'extra.png')});
    await click('exit');await click('stats');await page.waitForSelector('.review-bars');
    await page.waitForSelector('.review-bars svg');await page.keyboard.press('Escape');
    await click('card-new');
    const form=page.locator('[data-role=review-card-form]');
    await form.locator('textarea[name=prompt]').fill('新词测试');
    await form.locator('textarea[name=answer]').fill('新词答案');
    await form.locator('[data-role=review-card-save]').click();
    await form.waitFor({state:'hidden'});
    await page.waitForSelector('[data-role=review-prompt]:has-text("新词测试")');
    await page.locator('[data-role=review-prompt]').click();
    await page.keyboard.press('Space');await page.keyboard.press('4');
    await page.waitForSelector('[data-group=mixed]');
    await click('undo');await page.waitForSelector('[data-role=review-prompt]:has-text("新词测试")');
    await page.evaluate(()=>window.RelatumReviewCapture([{answer:'大气',prompt:'天空',source:{kind:'sticky',id:'fixture'}}]));
    await page.locator('dialog[open]').getByText('保存卡片',{exact:true}).click();
    await page.waitForSelector('dialog[open]',{state:'detached'});
    assert.equal((await (await fetch(url+'/api/review-cards')).json()).count,5);
    assert.deepEqual(errors,[]);console.log('PASS',root);
  }catch(e){
    console.log(root);if(page)await page.screenshot({path:path.join(root,'error.png')});throw e;
  }finally{await browser?.close();service.kill();}
})().catch(e=>{console.error(e);process.exitCode=1;});
