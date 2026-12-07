import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const {chromium,webkit}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const engine=process.env.BROWSER_ENGINE==='webkit'?webkit:chromium;
const browser=await engine.launch({headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{})});
const server=createServer(async(req,res)=>{
  const pathname=new URL(req.url,'http://local').pathname;
  const files={'/':'preview.html','/style.css':'style.css','/modules/inline-chat.js':'modules/inline-chat.js','/modules/inline-identity.js':'modules/inline-identity.js'};
  if(/^\/modules\/[\w-]+\.js$/.test(pathname))files[pathname]=pathname.slice(1);
  if(!files[pathname]){res.writeHead(404).end();return;}
  res.setHeader('Content-Type',pathname==='/'?'text/html':pathname.endsWith('.css')?'text/css':'text/javascript');
  res.end(await readFile(new URL('../'+files[pathname],import.meta.url)));
});
try {
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const page=await browser.newPage({viewport:{width:320,height:540}});
  await page.route('**/api/users/me',route=>route.fulfill({json:{handle:'test'}}));
  await page.route('**/scripts/extensions/tts/minimax.js', route => route.fulfill({contentType:'text/javascript',body:`
    export class MiniMaxTtsProvider {
      defaultSettings = {format:'mp3', model:'test', customVoices:[]};
      async getVoice(name) { return {voice_id:name}; }
      async generateTts(line, voice) {
        voiceCalls.push([voice, line]);
        await new Promise(resolve => setTimeout(resolve, 30));
        if (window.failGeneration) throw Error('重录失败');
        return new Response(new Blob([String(voiceCalls.length)], {type:'audio/mpeg'}));
      }
    }`}));
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.evaluate(async()=>{
    document.body.innerHTML='<div id="chat"><section class="mes_text"><p>手机亮了一下。</p><pre><code></code></pre><p>她收起了手机。</p></section></div>';
    document.querySelector('code').textContent='Yui私聊|小如|阿宁\n21:30|阿宁|文字|到楼下了。\n21:31|小如|引用|这就来|阿宁：到楼下了。';
    const {installInlineChat}=await import('/modules/inline-chat.js');
    const {inlineView}=await import('/modules/inline-identity.js');
    const book={self:{name:'小如',nickname:'小雨'},people:[{id:'a',name:'阿宁',nickname:'云',remark:'同桌'},{id:'b',name:'小林',nickname:'海'}]};
    window.phoneBook=book;
    window.restore=installInlineChat(document,'/style.css',async()=>({
      avatar:()=>undefined,view:thread=>inlineView(book,thread),
      sticker:async(sender,description)=>sender==='阿宁'&&description==='猫猫点头'
        ? {description,data:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'} : undefined,
    }));
  });
  const host=page.locator('.yui-inline-thread');
  await page.waitForFunction(()=>document.querySelector('.yui-inline-thread')?.shadowRoot?.querySelector('link').sheet);
  assert.equal(await host.locator('.sp-message-cv2').count(),2);
  assert.equal(await host.locator('.message-quote').textContent(),'同桌：到楼下了。');
  assert(await host.evaluate(h=>getComputedStyle(h).position==='static'&&h.offsetWidth<=320));
  assert.deepEqual(await page.locator('.mes_text p').allTextContents(),['手机亮了一下。','她收起了手机。']);
  await page.evaluate(()=>document.querySelector('.mes_text').innerHTML='<pre><code>Yui私聊|阿宁|小林\n21:33|阿宁|转账|5.20|车费</code></pre>');
  await host.locator('.self.transfer-bubble').waitFor();
  assert.equal(await host.locator('header').count(),0);
  assert.equal(await host.locator('.avatar').getAttribute('title'),'云');
  assert(await host.locator('section').evaluate(el=>{const s=getComputedStyle(el);return s.backgroundImage==='none'&&s.backgroundColor==='rgba(0, 0, 0, 0)'&&s.borderTopWidth==='0px'&&s.paddingLeft==='0px';}));
  await page.evaluate(()=>{phoneBook.people[0].nickname='青云';dispatchEvent(new Event('yui-phone-profiles-changed'));});
  await page.waitForFunction(()=>document.querySelector('.yui-inline-thread')?.shadowRoot?.querySelector('.avatar')?.title==='青云');
  assert.equal(await host.locator('.transfer-amount').textContent(),'¥5.20');
  await page.evaluate(()=>document.querySelector('.mes_text').innerHTML='<pre><code>Yui私聊|小如|阿宁\n21:34|阿宁|表情|猫猫点头\n21:35|小如|表情|没找到</code></pre>');
  await host.locator('.sticker-bubble img[alt="猫猫点头"]').waitFor();
  assert.equal(await host.locator('[data-sticker="没找到"]').textContent(),'［表情］没找到');
  await page.evaluate(()=>restore());
  assert.equal(await host.count(),0);
  assert((await page.locator('pre code').textContent()).includes('猫猫点头'));
  await page.evaluate(async()=>{
    const ctx={chatId:'test-inline',characterId:0,name1:'玩家',characters:[{name:'苏雨豪',avatar:'su.png'}],chatMetadata:{},eventSource:{on(){},removeListener(){}},eventTypes:{CHAT_CHANGED:'changed'},getRequestHeaders:()=>({})};
    window.SillyTavern={getContext:()=>ctx};
    const {createDirectory}=await import('/modules/directory.js');
    const {installInlineChat}=await import('/modules/inline-chat.js');
    const directory=createDirectory({window,document,navigate(){},notify(){},icon:()=>''});
    window.testDirectory=directory;
    window.testCard=ctx;
    window.floor=receiver=>{const pre=document.createElement('pre'),code=document.createElement('code');code.textContent='Yui私聊|沈子泓|'+receiver+'\n22:10|沈子泓|文字|别忘了球拍\n22:11|沈子泓|文字|记得集合';pre.append(code);document.querySelector('.mes_text').replaceChildren(pre);};
    floor('十二月的雨');
    window.finish=installInlineChat(document,'/style.css',directory.inlineAssets);
  });
  await host.getByRole('button',{name:/沈子泓/}).first().waitFor();
  await host.getByRole('button',{name:/沈子泓/}).first().click();
  await host.locator('.sp-message-cv2:not(.self)').first().waitFor();
  assert.equal(await host.locator('.sp-message-cv2.self').count(),0);
  await page.evaluate(()=>floor('十二月的雨'));
  await host.locator('.sp-message-cv2:not(.self)').first().waitFor();
  await page.evaluate(()=>floor('苏雨豪'));
  await host.locator('.sp-message-cv2:not(.self)').first().waitFor();
  assert.equal(await host.locator('button.side-toggle').count(),0);
  await page.evaluate(async()=>{
    const {installStoryVoice}=await import('/modules/story-voice.js');
    const raw='<think>“内部”</think><content>他看着我：“到家了。”<br>“早点睡。” 再问「明天见？」</content><options>“选项”</options>';
    window.voiceCalls=[]; window.plays=[];
    HTMLMediaElement.prototype.play = async function () {
      if (this.src.startsWith('blob:')) plays.push(await (await fetch(this.src)).text());
    };
    window.toastr={warning:message=>window.voiceError=message};
    testCard.extensionSettings={tts:{enabled:true,currentProvider:'MiniMax',MiniMax:{voiceMap:{'苏雨豪':'voice1'}}}};
    testCard.chat=[{name:'苏雨豪',is_user:false,mes:raw}];
    testCard.SlashCommandParser={commands:{speak:{callback:async(args,text)=>voiceCalls.push([args.voice,text])}}};
    const floor=document.createElement('div');floor.className='mes';floor.setAttribute('mesid','0');
    floor.innerHTML='<div class="mes_text"><p><q>“到<strong>家</strong>了。”</q><br>“早点睡。” 再问「明天见？」</p><options><q>“选项”</q></options><pre><code></code></pre></div>';
    floor.querySelector('code').textContent='Yui私聊|沈子泓|苏雨豪\n21:00|苏雨豪|语音|3|早点睡。';
    document.querySelector('#chat').replaceChildren(floor);
    window.stopVoice=installStoryVoice(document, testDirectory);
  });
  const speakers=page.getByRole('button',{name:'朗读这句台词',exact:true});
  await speakers.nth(2).waitFor();
  assert.equal(await speakers.count(),3);
  assert.deepEqual(await page.evaluate(()=>voiceCalls),[]);
  assert.equal(await speakers.first().evaluate(button=>button.previousSibling.tagName),'Q');
  await speakers.nth(1).click();
  await page.waitForFunction(()=>plays.length===1 || window.voiceError);
  assert.equal(await page.evaluate(()=>window.voiceError),undefined);
  await speakers.first().click();
  await page.waitForFunction(()=>plays.length===2);
  await speakers.nth(1).click();
  await page.waitForFunction(()=>plays.length===3);
  assert.deepEqual(await page.evaluate(()=>plays),['1','2','1']);
  const redo=page.getByRole('button',{name:/重新生成并替换录音/});
  await redo.nth(1).waitFor();
  assert(await redo.nth(1).evaluate(b=>Math.abs(b.querySelector('svg').getBoundingClientRect().y-b.previousSibling.querySelector('svg').getBoundingClientRect().y)<1));
  await redo.nth(1).click();
  await page.waitForFunction(()=>plays.length===4);
  assert.deepEqual(await page.evaluate(()=>plays.at(-1)),'3');
  await page.evaluate(()=>window.failGeneration=true);
  await redo.nth(1).click();
  await page.waitForFunction(()=>window.voiceError==='重录失败');
  await speakers.nth(1).click();
  await page.waitForFunction(()=>plays.length===5);
  assert.equal(await page.evaluate(()=>plays.at(-1)),'3');
  await page.evaluate(()=>window.failGeneration=false);
  await host.getByRole('button',{name:'▷ 3″'}).click();
  assert.deepEqual(await page.evaluate(()=>voiceCalls),[['voice1','早点睡。'],['voice1','到家了。'],['voice1','早点睡。'],['voice1','早点睡。'],['苏雨豪','早点睡。']]);
  await page.evaluate(()=>{
    testCard.chat[0].mes='他回答：“Stay here.” *（你就待在这儿。）*';
    testCard.chat.push({name:'苏雨豪',is_user:false,mes:'“早点睡。”（早些休息。）'});
    document.querySelector('.mes_text').innerHTML='<p>他回答：<q>“Stay here.”</q> <em>（你就待在这儿。）</em></p>';
  });
  await speakers.first().click();
  assert.equal(await speakers.count(),1);
  await page.waitForFunction(()=>plays.length===6);
  assert.deepEqual(await page.evaluate(()=>voiceCalls.at(-1)),['voice1','Stay here.']);
  await page.evaluate(async()=>{
    window.testDirectory.render('me');
    await new Promise(resolve=>setTimeout(resolve,200));
    document.body.append(testDirectory.render('quote-collection'));
  });
  const library=page.locator('.quote-recordings');
  await library.getByRole('button',{name:'播放：Stay here.'}).waitFor();
  assert.equal(await library.locator('article').count(),3);
  assert.equal(await library.locator('.quote-translation').count(),2);
  await page.getByRole('searchbox',{name:'搜索台词或角色'}).fill('待在这儿');
  assert.equal(await library.locator('article').count(),1);
  assert.equal(await library.locator('.quote-translation').textContent(),'（你就待在这儿。）');
  await page.getByRole('searchbox',{name:'搜索台词或角色'}).fill('早些休息');
  assert.equal(await library.locator('article').count(),1);
  await library.getByRole('button',{name:'播放：早点睡。'}).click();
  await page.waitForFunction(()=>plays.length===7);
  assert.equal(await page.evaluate(()=>plays.at(-1)),'3');
  assert.equal(await page.evaluate(()=>voiceCalls.length),6);
  await page.evaluate(()=>stopVoice());
  assert.equal(await speakers.count(),0);
  const archive=await page.evaluate(async()=>(await testDirectory.quoteScope()).archive);
  await page.reload();
  const persisted=await page.evaluate(async archive=>{
    const {createQuoteLibrary}=await import('/modules/quote-library.js');
    const lib=createQuoteLibrary(window);
    const bytes=[];
    HTMLMediaElement.prototype.play=async function(){bytes.push(await (await fetch(this.src)).text());};
    const entries=await lib.list(archive);
    const other=await lib.list(archive+'-different');
    await lib.listen(archive,'苏雨豪','早点睡。',{onlySaved:true,signal:new AbortController().signal});
    lib.dispose();
    return {count:entries.length, other:other.length, bytes, translations:entries.map(e=>e.translation).filter(Boolean).sort()};
  },archive);
  assert.deepEqual(persisted,{count:3,other:0,bytes:['3'],translations:['（你就待在这儿。）','（早些休息。）']});
  console.log('PASS inline quotes, original audio playback, replacement, failure recovery, collection, search and reload');
} finally {await browser.close();server.close();}
