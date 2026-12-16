// Source content is copied only on a deliberate save. Never execute a source as a URL.
(() => {
  if (!window.RelatumFeatureRuntime?.enabled('canvas.review')) return;
  const tr = s => window.RelatumI18n?.t(s) || s;
  const make = (parent,tag,text) => {
    const el=document.createElement(tag);
    if(text) el.textContent=tr(text);
    parent.append(el);
    return el;
  };
  async function post(url,body) {
    const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const result=await response.json();
    if(!response.ok)throw new Error(result.error);
    return result;
  }
  window.RelatumReviewCapture = entries => {
    if (!entries.length) return;
    const dialog=make(document.body,'dialog');
    dialog.className='review-tools-dialog';
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    dialog.addEventListener('keydown',e=>e.stopPropagation());
    const head=make(dialog,'header');
    const title=make(head,'strong','加入复习');
    make(head,'button','×').onclick=()=>dialog.close();
    const body=make(dialog,'section');
    const kind=make(body,'select');
    for(const [id,name] of [['basic','基础问答'],['cloze','填空题'],['reverse','双向卡'],['single','单选题']]){
      kind.add(new Option(tr(name),id));
    }
    const prompt=make(body,'textarea');prompt.rows=4;prompt.placeholder=tr('问题');
    const answer=make(body,'textarea');answer.rows=5;answer.placeholder=tr('答案');
    const choices=make(body,'textarea');choices.placeholder=tr('每行一个选项');
    const deck=make(body,'input');deck.placeholder=tr('卡组（可选）');
    const notice=make(body,'small');
    const ai=make(body,'button','发送题目和答案给 AI 辅助制卡');
    ai.hidden=!window.RelatumFeatureRuntime.enabled('editor.ai');
    const save=make(body,'button','保存卡片');
    let index=0;
    const update=()=>{
      const entry=entries[index];
      title.textContent=tr('加入复习')+'　'+(index+1)+' / '+entries.length;
      kind.value=entry.type||'basic';prompt.value=entry.prompt||'';answer.value=entry.answer||'';
      choices.value=entry.options||'';kind.onchange();prompt.focus();
    };
    kind.onchange=()=>{
      choices.hidden=kind.value!=='single';
      notice.textContent=kind.value==='cloze'?tr('用 {{c1::内容}} 标出填空'):entries[index].source?.path||'';
    };
    ai.onclick=async()=>{
      save.disabled=ai.disabled=true;
      try {
        const result=await post('/api/ai-chat',{messages:[
          {role:'system',content:'把材料拆成 1 到 5 张简洁的自测问答卡，每张只考一个知识点。只返回 JSON 数组，每项只有 prompt 和 answer 两个字符串字段。'},
          {role:'user',content:prompt.value+'\n'+answer.value}]});
        const drafts=JSON.parse(result.reply.replace(/^```(?:json)?\s*|\s*```$/g,''));
        if(!Array.isArray(drafts)||!drafts.length||drafts.length>5||
          !drafts.every(d=>typeof d?.prompt==='string'&&typeof d.answer==='string'))throw new Error(tr('请检查生成内容'));
        const source=entries[index].source;
        entries.splice(index,1,...drafts.map(({prompt,answer})=>({prompt,answer,source})));
        if(dialog.open)update();
      } catch(e){notice.textContent=e.message;}
      finally {save.disabled=ai.disabled=false;}
    };
    save.onclick=async()=>{
      save.disabled=ai.disabled=true;
      try {
        await post('/api/review-card-create',{type:kind.value,prompt:prompt.value,answer:answer.value,
          options:choices.value,deckName:deck.value,source:JSON.stringify(entries[index].source)});
        window.CanvasReview?.invalidate?.();
        if(++index===entries.length)dialog.close();else update();
      }catch(e){notice.textContent=e.message;}
      finally{save.disabled=ai.disabled=false;}
    };
    dialog.showModal();update();
  };
})();
