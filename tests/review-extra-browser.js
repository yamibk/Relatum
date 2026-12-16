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
    const form=page.locator('[data-role=review-card-form]');
    const prompt=page.locator('[data-role=review-prompt]');
    const edit=async label=>{
      await click('edit-here');
      await form.waitFor();
      await page.waitForFunction(()=>document.elementFromPoint(30,25)?.matches('.review-card-dialog .study-dialog-backdrop'));
      await form.locator('[data-field=prompt] .cm-content').fill(label);
      await form.locator('[data-field=answer] .cm-content').fill('伦敦');
      await form.locator('[data-role=review-card-save]').click();
      await form.waitFor({state:'hidden'});
      await page.waitForFunction(text=>document.querySelector('[data-role=review-prompt]').textContent.trim()===text,label);
      await click('show-answer');
      assert.match(await page.locator('[data-role=review-answer-reveal]').textContent(),/伦敦/);
      await click('show-answer');
    };
    await edit('计划更新');
    for(const tool of ['settings','help']){
      await click(tool+'-open');
      if(tool==='settings') assert(await page.locator('input[name=repeatMissed]').isChecked());
      await page.waitForFunction(name=>document.elementFromPoint(30,25)?.matches('.review-'+name+'-dialog .study-dialog-backdrop'),tool);
      await page.mouse.click(30,25);
      await page.waitForSelector('.review-'+tool+'-dialog',{state:'hidden'});
    }
    await click('show-free');
    await edit('自由更新');
    const snapshot=async()=>await (await fetch(url+'/api/review-cards')).json();
    const freeBefore=await snapshot();
    const writes=[];
    page.on('request',r=>{if(r.url().endsWith('/api/review-mark')||r.url().endsWith('/api/review-practice')&&r.postDataJSON()?.action==='answer')writes.push(r.url());});
    for(const input of ['remembered','forgot','1','2']){
      const old=await prompt.textContent();
      if(input.length===1)await page.keyboard.press(input);else await click(input);
      await page.waitForSelector('[data-review-phase=feedback]');
      assert.equal(await page.locator('.review-reference-title svg').getAttribute('data-action-icon'),
        ['1','remembered'].includes(input)?'remembered':'forgot');
      await click('next');
      assert.notEqual(await prompt.textContent(),old);
    }
    assert.deepEqual(writes,[]);
    assert.deepEqual(await snapshot(),freeBefore);
    await click('show-scheduled');
    const missed = await prompt.textContent();
    await click('forgot');
    await page.waitForSelector('[data-review-phase=feedback]');
    await click('next');
    await page.waitForSelector('[data-role=review-session-progress]:has-text("重练 1")');
    await click('undo');
    await page.waitForFunction(text=>document.querySelector('[data-role=review-prompt]').textContent===text,missed);
    const round=async(extra=false)=>{
      await click('show-answer');
      const response=page.waitForResponse(r=>r.url().endsWith(extra?'/api/review-practice':'/api/review-mark'));
      await click('remembered');assert((await response).ok());
      await page.waitForSelector('.review-actions[aria-busy="false"]',{state:'attached'});
    };
    for(let i=0;i<3;i++)await round();
    const before=await (await fetch(url+'/api/review-cards')).json();
    await page.waitForSelector('[data-group=mixed]');
    await page.screenshot({path:path.join(root,'done.png')});
    await page.keyboard.press('n');await edit('加练更新');await round(true);
    const afterEdit=await snapshot();
    await page.waitForSelector('[data-role=review-session-progress]:has-text("1 / 3")');
    const pill = page.locator('.review-session-progress.is-practice');
    await page.emulateMedia({reducedMotion:'no-preference'});
    assert.equal(await pill.evaluate(el=>getComputedStyle(el,'::before').transitionDuration),'0.52s');
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.waitForFunction(()=>{
      const el=document.querySelector('.review-session-progress.is-practice');
      const fill = getComputedStyle(el,'::before');
      return fill.transitionDuration==='0s' && Math.abs(parseFloat(fill.width)/el.clientWidth-1/3)<.01;
    });
    await page.emulateMedia({reducedMotion:null});
    await page.goto(url+'/index.html?view=review');await page.waitForSelector('[data-role=review-session-progress]:has-text("1 / 3")');
    const rate=async action=>{
      await click(action);
      await page.waitForSelector('[data-review-phase=feedback]');
      await click('next');
    };
    const retryPrompt=await prompt.textContent();
    await rate('forgot');
    await rate('remembered');
    assert.equal(await prompt.textContent(),retryPrompt);
    await rate('remembered');
    await page.waitForSelector('.is-loop:has-text("1/2")');
    await page.goto(url+'/index.html?view=review');
    await page.waitForSelector('.is-loop:has-text("1/2")');
    await rate('remembered');
    await page.waitForSelector('span:has-text("已巩固 1 张")');
    await page.waitForSelector('[data-group=mixed]');
    assert.deepEqual(await snapshot(),afterEdit);
    assert.deepEqual(afterEdit.cards.map(c=>c.reviewCount),before.cards.map(c=>c.reviewCount));
    await page.keyboard.press('1');await page.waitForSelector('[data-action=review-remembered]');
    await page.screenshot({path:path.join(root,'extra.png')});
    await click('exit');await click('stats');await page.waitForSelector('.review-bars');
    await page.waitForSelector('.review-bars svg');await page.keyboard.press('Escape');
    await click('card-new');
    await form.locator('[name=kind] + button').click();
    await page.waitForSelector('.review-card-dialog .review-choice-popup');
    await page.keyboard.press('Escape');
    const questionEditor = form.locator('[data-field=prompt] .cm-content');
    await questionEditor.fill('# 123');
    await questionEditor.press('End');
    await questionEditor.locator('.review-md-heading').waitFor();
    assert.equal(await questionEditor.innerText().then(s=>s.trim()),'123');
    assert.equal(await form.locator('textarea[name=prompt]').inputValue(),'# 123');
    assert.equal(await form.locator('.review-md-preview').count(),0);
    await questionEditor.press('Control+a');
    await page.keyboard.insertText('新词测试');
    const answerEditor = form.locator('[data-field=answer] .cm-content');
    await answerEditor.fill('**新词答案** $x^2$');
    await answerEditor.locator('strong').waitFor();
    await answerEditor.locator('mjx-container').waitFor();
    await answerEditor.press('Control+End');
    await answerEditor.evaluate(async el => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 12;
      const data = new DataTransfer();
      data.items.add(new File([await new Promise(resolve=>canvas.toBlob(resolve))], 'test.png', {type:'image/png'}));
      el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    });
    await answerEditor.locator('img[src^="data:"]').waitFor();
    await form.locator('[data-role=review-card-save]').click();
    await form.waitFor({state:'hidden'});
    await page.waitForSelector('[data-role=review-prompt]:has-text("新词测试")');
    await page.locator('[data-role=review-prompt]').click();
    await page.keyboard.press('Space');
    assert.equal(await page.locator('.review-reference-title svg').getAttribute('data-action-icon'),'view');
    await page.waitForFunction(()=>document.querySelector('.review-answer-reveal img')?.naturalWidth===12);
    assert.equal(await page.locator('.review-answer-reveal strong').textContent(),'新词答案');
    await page.keyboard.press('1');
    await page.waitForSelector('[data-group=mixed]');
    await click('undo');await page.waitForSelector('[data-role=review-prompt]:has-text("新词测试")');
    await page.evaluate(()=>window.RelatumReviewCapture([{answer:'大气',prompt:'天空',source:{kind:'sticky',id:'fixture'}}]));
    await page.locator('dialog[open]').getByText('保存卡片',{exact:true}).click();
    await page.waitForSelector('dialog[open]',{state:'detached'});
    assert.equal((await (await fetch(url+'/api/review-cards')).json()).count,5);
    await click('show-library');
    await click('card-edit');
    const changedId=await form.locator('input[name=id]').inputValue();
    await form.locator('[data-field=prompt] .cm-content').fill('卡片库更新');
    await form.locator('[data-role=review-card-save]').click();
    await form.waitFor({state:'hidden'});
    await page.waitForSelector('.review-library-item:has-text("卡片库更新")');
    assert.equal((await snapshot()).cards.find(card=>card.id===changedId).prompt,'卡片库更新');
    await click('show-free');
    await prompt.waitFor();
    for(let i=0;i<5 && (await prompt.textContent()).trim()!=='卡片库更新';i++){
      await click('show-answer');
      await click('next');
    }
    assert.equal((await prompt.textContent()).trim(),'卡片库更新');
    await click('edit-here');
    await click('card-delete');await click('card-delete');
    await form.waitFor({state:'hidden'});
    assert.notEqual((await prompt.textContent()).trim(),'卡片库更新');
    assert(!(await snapshot()).cards.some(card=>card.id===changedId));
    await page.evaluate(()=>localStorage.setItem('canvas:reviewPreferences:v1',JSON.stringify({
      ratingMode:'advanced',requireAnswer:true,autoRevealAnswer:false
    })));
    await page.goto(url+'/index.html?view=review');
    await click('show-free');
    await page.waitForSelector('[data-review-mode=free] [data-action=review-remembered]');
    assert.equal(await page.locator('.review-rating-group button:visible').count(),2);
    const initial=await prompt.textContent();
    await page.keyboard.press('2');
    assert.notEqual(await prompt.textContent(),initial);
    await click('show-scheduled');
    await click('show-answer');
    assert.equal(await page.locator('.review-rating-group button:visible').count(),4);
    assert.deepEqual(errors,[]);console.log('PASS',root);
  }catch(e){
    console.log(root);if(page)await page.screenshot({path:path.join(root,'error.png')});throw e;
  }finally{await browser?.close();service.kill();}
})().catch(e=>{console.error(e);process.exitCode=1;});
