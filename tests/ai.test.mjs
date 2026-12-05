import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultConfig, validateConfig, saveConfig, readConfig, apiRequest, replyContext, buildPrompt, currentPersona, materialSnapshot, worldEntries, materialKey } from '../modules/ai.js';
import { newBook, newPerson, clone, validateBook } from '../modules/contacts.js';
import { createMessage, createReply, appendMessage, newHistory, validateHistory, createChange, applyChange, changeFingerprint } from '../modules/messages.js';
const config = () => ({ ...defaultConfig(), baseUrl: 'https://api.example.test/v1/', apiKey: 'fixture-secret', model: 'fixture-model' });
test('independent config rejects malformed input and storage failures; secret never passed through URL', async () => {
  assert.equal(validateConfig(config()).baseUrl, 'https://api.example.test/v1');
  for (const change of [{ baseUrl: 'javascript:alert(1)' }, { baseUrl: 'https://secret@host/v1' }, { baseUrl: 'https://host/v1?k=secret' }, { model: '' }, { temperature: 3 }, { maxTokens: 0 }, { historyCount: 0 }]) assert.throws(() => validateConfig({ ...config(), ...change }));
  const values = new Map(), win = { localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) } };
  assert.deepEqual(readConfig(win), defaultConfig()); saveConfig(win, config()); assert.equal(readConfig(win).model, 'fixture-model');
  win.localStorage.setItem = () => { throw Error('quota'); }; assert.throws(() => saveConfig(win, config()), /保存失败/);
  let request;
  const reply = await apiRequest({ fetch: async (url, options) => { request = { url, options }; return Response.json({ choices: [{ message: { content: '中文🙂\n<img onerror=evil()>' }, finish_reason: 'stop' }] }); } }, config(), 'reply', [{ role: 'user', content: '测试' }]);
  assert(reply.includes('<img')); assert.equal(request.options.credentials, 'omit'); assert.equal(request.options.redirect, 'error'); assert.equal(request.options.headers.Authorization, 'Bearer fixture-secret'); assert(!request.url.includes('secret'));
  assert.equal(JSON.parse(request.options.body).stream, false);
});
test('only visible reply content reaches phone messages and actions', async () => {
  const reply = content => apiRequest({fetch:async()=>Response.json({choices:[{message:{content,reasoning_content:'internal'}}]})},config(),'reply',[]);
  const action = '{"phoneReply":1,"messages":[{"type":"text","text":"到了"}],"settlements":[]}';
  assert.equal(await reply('<THINK>'+ 'x'.repeat(12000) +'</THINK>\n'+action),action);
  assert.equal(await reply('早呀<thinking>internal<reasoning>nested</reasoning></thinking>！'),'早呀！');
  assert.equal(await reply('internal</think>到了'),'到了');
  assert.equal(await reply('晚安<think>unfinished'),'晚安');
  assert.equal(await reply('我想了想，还是去吧。'),'我想了想，还是去吧。');
  for (const content of [null,'','<think>unfinished','<think>x</think>','<think>x</reasoning>'])
    await assert.rejects(reply(content),/没有返回可显示/);
});
test('request log recognizes readable reasoning and distinguishes usage from text',async()=>{
  async function run(message,count){
    const log={};
    const response={choices:[{message}],usage:{completion_tokens_details:{reasoning_tokens:count}}};
    const reply=await apiRequest({fetch:async()=>Response.json(response)},config(),'reply',[],undefined,update=>Object.assign(log,update));
    return {log,reply};
  }
  const {log,reply}=await run({content:'<THINK>标签</THINK>到了',reasoning:'独立',reasoning_details:[
    {type:'reasoning.text',text:'独立',signature:'opaque'},{type:'reasoning.summary',summary:'摘要'},
    {type:'reasoning.encrypted',data:'sealed'}]},23);
  assert.equal(reply,'到了');assert.equal(log.reasoning,'独立\n\n思考摘要\n摘要\n\n标签');
  assert.equal(log.reasoningTokens,23);assert.equal(log.encryptedReasoning,true);assert.doesNotMatch(JSON.stringify(log),/opaque|sealed/);
  for(const count of [0,15,undefined]){
    const {log}=await run({content:'只有正文'},count);
    assert.equal(log.reasoning,'');assert.equal(log.reasoningTokens,count);
  }
});
test('unclassified response fields stay separate from thoughts and out of chat',async()=>{
 const log={},data={model:'fixture-model',choices:[{message:{content:'你好',role:'assistant',analysis:'思考文字',vendor_extra:{note:'其他信息',token_example:'fixture-secret'},reasoning_details:[{type:'vendor.note',text:'额外备注'}]},finish_reason:'stop'}]};
 const reply=await apiRequest({fetch:async()=>Response.json(data)},config(),'reply',[],undefined,update=>Object.assign(log,update));
 assert.equal(reply,'你好');assert.equal(log.reasoning,'思考文字');assert.match(log.otherFields,/其他信息/);assert.match(log.otherFields,/额外备注/);assert.doesNotMatch(log.otherFields,/你好|思考文字|fixture-secret/);
});
test('historical reasoning is excluded from model replies, quotes and story while user and preset text survive',()=>{
  const history=newHistory('a');
  const reply=createReply('a','p','<thinking>旧思考</thinking>我到楼下了',1);
  const user=createMessage('a','p','我写的 <think>文字</think>',2);user.replyTo=reply.messageId;
  history.messages.push(reply,user,createReply('a','p','<reasoning>没有正文</reasoning>',3));
  const win={SillyTavern:{getContext:()=>({name1:'我',powerUserSettings:{persona_description:''},chatId:'剧情',chat:[
    {is_user:false,mes:'<THINK>'+ '旧思考'.repeat(10000) +'</THINK>进门'},
    {is_user:true,mes:'<thinking>我的正文</thinking>'}
  ]})}};
  const book=newBook(),person=newPerson();person.storyContext={readStory:true,storyCount:2,sharePhone:false,phoneCount:1};
  const context=replyContext(win,book,person), before=clone(history);
  const instructions='格式 <thinking>当前预设</thinking>';
  const messages=buildPrompt(context,history,'p',10,instructions);
  assert.deepEqual(messages.filter(m=>m.role==='assistant').map(m=>m.content),['我到楼下了']);
  assert(messages.some(m=>m.content.includes('人物的消息：我到楼下了')&&m.content.includes(user.text)));
  assert(messages.some(m=>m.content===instructions));assert(!JSON.stringify(messages).includes('旧思考'));
  assert.deepEqual(context.story.messages.map(m=>m.text),['进门','<thinking>我的正文</thinking>']);
  assert.deepEqual(history,before);
});
test('API models, HTTP failure, bad JSON, truncated and tool responses are explicit errors', async () => {
  const win = body => ({ fetch: async () => Response.json(body) });
  assert.deepEqual(await apiRequest(win({data:[{id:'b'},{id:'a'},{id:'a'}]}), {...config(),model:''}, 'models'), ['a','b']);
  for (const body of [{}, { choices:[{message:{content:' '}}] }, { choices:[{message:{content:'abc'},finish_reason:'length'}] }, { choices:[{message:{content:'abc',tool_calls:[{}]}}] }]) await assert.rejects(apiRequest(win(body), config(), 'reply', []));
  await assert.rejects(apiRequest({fetch:async()=>new Response('SECRET-DO-NOT-ECHO',{status:401})},config(),'reply',[]), e=>e.message.includes('401')&&!e.message.includes('SECRET'));
  await assert.rejects(apiRequest({fetch:async()=>new Response('bad')},config(),'reply',[]), /JSON/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(apiRequest({fetch:async()=>{throw Error('network secret');}},config(),'reply',[],controller.signal), /已停止/);
});
test('context selects only active persona, source card, chosen materials and one phone conversation', async () => {
  const book = newBook(), person = newPerson({kind:'card',name:'卡标题',avatarFile:'source.png'},'人物');
  person.relation={friend:true,known:true,accountKnown:true};book.people.push(person);person.description='线上习惯';
  const entries={1:{uid:1,comment:'相关',content:'选中内容'},2:{uid:2,comment:'无关',content:'不得发出'}};
  const ctx={name1:'当前我',powerUserSettings:{persona_description:'当前我的人设'},characters:{9:{avatar:'source.png',data:{name:'卡标题',description:'指定卡内容'}},0:{avatar:'other.png',description:'不得读取的卡'}},getWorldInfoNames:()=>['书'],loadWorldInfo:async()=>({entries})};
  Object.defineProperty(ctx,'chat',{get(){throw Error('不能读取宿主历史');}});Object.defineProperty(ctx.powerUserSettings,'personas',{get(){throw Error('不能遍历其他人设');}});
  const win={SillyTavern:{getContext:()=>ctx},crypto};
  person.roleplayMaterials=await Promise.all((await worldEntries(win,'书')).map(entry=>materialSnapshot(win,entry)));
  person.aiExcludedMaterials=[materialKey(person.roleplayMaterials[1])];validateBook(book);
  const before=clone(book),context=replyContext(win,book,person);
  assert.equal(context.user.description,'当前我的人设');assert.equal(context.character.card.description,'指定卡内容');assert.equal(context.worldbook.length,1);
  let history=newHistory(book.id);history=appendMessage(history,createMessage(book.id,person.id,'自己的消息',1),0);history=appendMessage(history,createReply(book.id,person.id,'对方回复',2),1);history=appendMessage(history,createMessage(book.id,'else','其他人的消息',3),2);
  const prompt=buildPrompt(context,history,person.id,1);assert(prompt.some(m=>m.role==='assistant'&&m.content==='对方回复'));assert(!JSON.stringify(prompt).includes('不得发出'));assert(!JSON.stringify(prompt).includes('其他人的消息'));assert(!JSON.stringify(prompt).includes('自己的消息'));assert.deepEqual(book,before);
  delete ctx.name1;assert.throws(()=>currentPersona(win),/当前用户人设/);
});
test('incoming records share old history safely and cannot spoof direction or source', () => {
  let history=appendMessage(newHistory('book'),createMessage('book','person','用户',1),0);
  const incoming=createReply('book','person','回复',2);history=appendMessage(history,incoming,1);
  assert.equal(history.messages[1].sender.id,'person');assert.equal(history.messages[1].recipient.id,'self:book');assert.deepEqual(appendMessage(history,incoming,0),history);
  for(const patch of [{source:'phone-manual'},{conversationId:'direct:wrong'},{recipient:{kind:'self',id:'self:other'}}]) assert.throws(()=>validateHistory({...history,messages:[history.messages[0],{...incoming,...patch}]},'book'));
});
test('old API settings get prompt/timeout defaults without losing credentials and custom prompt reaches request',()=>{
  const old=config();delete old.prompt;delete old.timeoutSeconds;const value=validateConfig(old);assert.equal(value.timeoutSeconds,120);assert(value.prompt.includes('手机'));assert.equal(value.apiKey,old.apiKey);
  assert.throws(()=>validateConfig({...value,prompt:' '}));assert.throws(()=>validateConfig({...value,timeoutSeconds:5}));
  const prompt=buildPrompt({},newHistory('b'),'p',40,'只用短句，少写旁白');assert.equal(prompt[0].content,'只用短句，少写旁白');
});
test('edited/deleted quoted content resolves from current records in AI context',async()=>{
  const first=createMessage('b','p','原来的秘密',1),second=createMessage('b','p','引用回复',2);second.replyTo=first.messageId;
  let history=appendMessage(appendMessage(newHistory('b'),first,0),second,1);
  const edit=createChange(history,'p','edit',[first.messageId],'最新文字');history=applyChange(history,edit,await changeFingerprint(edit));let prompt=JSON.stringify(buildPrompt({},history,'p',1));assert(prompt.includes('最新文字'));assert(!prompt.includes('原来的秘密'));
  const remove=createChange(history,'p','delete',[first.messageId]);history=applyChange(history,remove,await changeFingerprint(remove));prompt=JSON.stringify(buildPrompt({},history,'p',40));assert(!prompt.includes('最新文字'));assert(prompt.includes('原消息已删除'));
});
