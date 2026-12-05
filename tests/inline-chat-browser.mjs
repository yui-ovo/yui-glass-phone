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
  if(!files[pathname]){res.writeHead(404).end();return;}
  res.setHeader('Content-Type',pathname==='/'?'text/html':pathname.endsWith('.css')?'text/css':'text/javascript');
  res.end(await readFile(new URL('../'+files[pathname],import.meta.url)));
});
try {
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const page=await browser.newPage({viewport:{width:320,height:540}});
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
  assert.equal(await host.locator('header').textContent(),'云 · 海');
  await page.evaluate(()=>{phoneBook.people[0].nickname='青云';dispatchEvent(new Event('yui-phone-profiles-changed'));});
  await page.waitForFunction(()=>document.querySelector('.yui-inline-thread')?.shadowRoot?.querySelector('header')?.textContent==='青云 · 海');
  assert.equal(await host.locator('.transfer-amount').textContent(),'¥5.20');
  await page.evaluate(()=>document.querySelector('.mes_text').innerHTML='<pre><code>Yui私聊|小如|阿宁\n21:34|阿宁|表情|猫猫点头\n21:35|小如|表情|没找到</code></pre>');
  await host.locator('.sticker-bubble img[alt="猫猫点头"]').waitFor();
  assert.equal(await host.locator('[data-sticker="没找到"]').textContent(),'［表情］没找到');
  await page.evaluate(()=>restore());
  assert.equal(await host.count(),0);
  assert((await page.locator('pre code').textContent()).includes('猫猫点头'));
  console.log('PASS inline display, quote, sides, width, floor replacement and restoration');
} finally {await browser.close();server.close();}
