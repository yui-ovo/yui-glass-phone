import test from 'node:test';
import assert from 'node:assert/strict';
import {createLibrary,builtinPreset,copyPreset,textBlock,moveBlock,readPresets,savePresets,selectedPreset,importPreset,exportPreset,validateLibrary,PRESETS_KEY,PRESETS_BACKUP_KEY,presetMessages,PRESET_STYLE} from '../modules/presets.js';
import {assemblePhonePrompt} from '../modules/reply-prompt.js';
import {defaultConfig} from '../modules/ai.js';
import {newHistory} from '../modules/messages.js';
const storage=()=>{const data=new Map();return {data,localStorage:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)}};};
test('nuopreset group markers flatten in order and respect disabled groups',()=>{
 const custom=(name,enabled=true)=>({type:'custom',id:name,name,enabled,content:name});
 const blocks=[{type:'groupEnd'},custom('开头'),{type:'group',enabled:false},custom('组内'),{type:'group'},custom('嵌套'),{type:'groupEnd'},{type:'groupEnd'},custom('结尾'),custom('关闭',false)];
 const {preset}=importPreset(JSON.stringify({__nuojijiChatPreset:true,mode:'online',name:'分组',blocks}));
 assert.deepEqual(preset.blocks.map(b=>[b.name,b.enabled]),[['开头',true],['组内',false],['嵌套',false],['结尾',true],['关闭',false]]);
});
test('legacy prompts migrate in memory without touching API storage; builtin locked; export contains no credentials',()=>{
 const win=storage();win.data.set('yui-glass-phone.ai.v1','original credentials');const l=readPresets(win,{frontPrompt:'前置',prompt:'我的风格'});assert.equal(l.raw,null);assert.deepEqual(presetMessages(selectedPreset(l.library)).map(m=>m.content),['前置','我的风格']);assert.equal(win.data.size,1);
 const saved=savePresets(win,l.library,null);assert.equal(readPresets(win).library.activeId,saved.library.activeId);assert.equal(win.data.get('yui-glass-phone.ai.v1'),'original credentials');assert(!exportPreset(selectedPreset(l.library)).includes('credentials'));
 const broken=structuredClone(l.library);broken.presets[0].blocks[0].content='mutated';assert.throws(()=>validateLibrary(broken));
});
test('custom text toggles and order are honored; required context/history/protocol remain',()=>{
 const p=copyPreset(builtinPreset());p.blocks=[textBlock('一','第一'),textBlock('二','第二'),{...textBlock('关','不要发送'),enabled:false}];moveBlock(p,p.blocks[1].id,-1);
 const ctx={character:{name:'人物'},user:{name:'用户'},worldbook:[]},out=assemblePhonePrompt(ctx,newHistory('a'),'p',defaultConfig(),[],p),raw=JSON.stringify(out);
 assert.equal(out[0].content,'第二');assert.equal(out[1].content,'第一');assert(!raw.includes('不要发送'));assert(raw.includes('phoneReply'));assert(raw.includes('人物'));assert(!raw.includes('虚构 CNY'));assert(raw.includes('故事中实际发生'));
 assert.throws(()=>moveBlock(builtinPreset(),'builtin-style',1));
});
test('nuopreset imports real text, repairs IDs and quarantines unknown markers/macros/depth/regex',()=>{
 const v={__nuojijiChatPreset:true,name:'外部',mode:'online',author:'作者',blocks:[{id:'same',type:'text',content:'正常',name:'A',enabled:true,role:'system'},{id:'same',type:'text',content:'{{foreign}}',name:'B',enabled:true},{id:'c',type:'text',content:'深度',name:'C',injection:{position:'depth',depth:3}},{id:'m',key:'memoryLong',type:'marker'},{id:'f',key:'format',type:'marker'}],regexRules:[{findRegex:'.*'}],params:{apiKey:'secret'}};
 const {preset,report}=importPreset(JSON.stringify(v));assert.equal(new Set(preset.blocks.map(b=>b.id)).size,3);assert.equal(preset.unsupported.length,3);assert.deepEqual(presetMessages(preset).map(m=>m.content),['正常']);assert(report.some(x=>x.includes('重复')));assert(report.some(x=>x.includes('正则')));assert(!exportPreset(preset).includes('secret'));
 const own=importPreset(exportPreset(preset)).preset;assert.equal(own.blocks[0].content,'正常');assert.deepEqual(own.attribution,['作者：作者']);
});
test('thinking marker with supplied custom text round-trips in place with its switch',()=>{
 const blocks=[{type:'marker',key:'thinking',thinkingCustom:'给 {{char}} 的提示',enabled:true},{type:'custom',content:'后续'},{type:'marker',key:'thinking',thinkingCustom:'关闭的提示',enabled:false}];
 const p=importPreset(JSON.stringify({__nuojijiChatPreset:true,name:'思考测试',blocks})).preset;
 assert.deepEqual(presetMessages(p,{character:{name:'小晴'}}).map(m=>m.content),['给 小晴 的提示','后续']);
 assert.deepEqual(importPreset(exportPreset(p)).preset.blocks.map(b=>b.enabled),[true,true,false]);
});
test('empty marker preset is not advertised as migrated built-in text and malformed imports reject',()=>{
 const p=importPreset(JSON.stringify({__nuojijiChatPreset:true,name:'markers',blocks:[{id:'a',type:'marker',key:'soul'},{id:'a',type:'marker',key:'discipline'}]})).preset;assert.equal(p.blocks.length,0);assert.equal(p.unsupported.length,2);
 for(const raw of ['{}','{','x'.repeat(1000001),JSON.stringify({__nuojijiChatPreset:true,name:'bad',blocks:[{type:'text',content:'x',enabled:'false'}]})])assert.throws(()=>importPreset(raw));
});
test('save failure keeps previous library; conflicts rejected and previous version backed up',()=>{
 const win=storage(),l=createLibrary(),first=savePresets(win,l,null),copy=copyPreset(builtinPreset());const d=structuredClone(first.library);d.presets.push(copy);d.activeId=copy.id;
 const original=win.localStorage.setItem;win.localStorage.setItem=()=>{throw Error('quota');};assert.throws(()=>savePresets(win,d,first.raw),/草稿/);assert.equal(win.localStorage.getItem(PRESETS_KEY),first.raw);win.localStorage.setItem=original;
 const second=savePresets(win,d,first.raw);assert.equal(win.data.get(PRESETS_BACKUP_KEY),first.raw);assert.throws(()=>savePresets(win,d,first.raw),/其他窗口/);assert.equal(win.data.get(PRESETS_KEY),second.raw);
 win.data.set(PRESETS_KEY,'bad');assert.throws(()=>readPresets(win));assert.equal(win.data.get(PRESETS_KEY),'bad');
});

test('nuopreset custom blocks preserve text, roles, switches and order above the old 100k limit',()=>{
 const blocks=Array.from({length:76},(_,i)=>({id:'custom-'+i,type:'custom',name:'条目'+i,content:i%2?'{{user}} 对 {{char}}：'+'字'.repeat(1800):'字'.repeat(1700),role:['system','user','assistant'][i%3],enabled:i<35,injection:{position:'relative',depth:0}}));
 const markers=Array.from({length:21},(_,i)=>({id:'marker-'+i,type:'marker',key:i===20?'format':'foreign-'+i}));
 const {preset}=importPreset(JSON.stringify({__nuojijiChatPreset:true,name:'大型格式夹具',mode:'online',blocks:[...blocks,...markers]}));
 assert(preset.blocks.reduce((n,b)=>n+b.content.length,0)>100000);assert.equal(preset.unsupported.length,20);
 const fields=b=>({name:b.name,content:b.content,role:b.role,enabled:b.enabled});assert.deepEqual(preset.blocks.map(fields),blocks.map(fields));
 const win=storage(),library=createLibrary();library.presets.push(preset);library.activeId=preset.id;savePresets(win,library,null);assert.deepEqual(readPresets(win).library.presets[1].blocks.map(fields),blocks.map(fields));assert.deepEqual(importPreset(exportPreset(preset)).preset.blocks.map(fields),blocks.map(fields));
});
test('name variables use the current context without recursive substitution or stored text changes',()=>{
 const {preset}=importPreset(JSON.stringify({__nuojijiChatPreset:true,name:'名称',blocks:[{type:'custom',content:'{{user}} / {{char}} / {{user}}',enabled:true}]}));
 assert.equal(preset.blocks[0].enabled,true);const original=preset.blocks[0].content;
 assert.equal(presetMessages(preset,{user:{name:'甲$&{{char}}'},character:{name:'乙<img>'}})[0].content,'甲$&{{char}} / 乙<img> / 甲$&{{char}}');
 assert.equal(presetMessages(preset,{user:{name:'新用户'},character:{name:'新人物'}})[0].content,'新用户 / 新人物 / 新用户');assert.equal(preset.blocks[0].content,original);
 assert.throws(()=>presetMessages(preset,{user:{name:'用户'}}),/无法确认/);
 const {preset:unknown}=importPreset(JSON.stringify({__nuojijiChatPreset:true,name:'未知',blocks:[{type:'custom',content:'{{user}} {{foreign}}',enabled:true}]}));assert.equal(unknown.blocks[0].enabled,false);
 assert.throws(()=>importPreset(JSON.stringify({yuiPhonePreset:1,name:'invalid',blocks:[{type:'custom',content:'不能冒充原生格式'}]})),/未知条目/);
});

test('large online presets can be imported, edited, saved and exported at the same limits',()=>{
 const blocks=Array.from({length:106},(_,i)=>({type:'custom',name:'项目'+i,id:'c'+i,
  role:'system',enabled:i<42,content:'x'.repeat(i===0?20888:3100)}));
 const markers=Array.from({length:21},(_,i)=>({type:'marker',id:'m'+i,key:'m'+i}));
 const external={__nuojijiChatPreset:true,name:'大型线上',mode:'online',blocks:[...blocks,...markers],randomHeader:{variants:[{},{}]}};
 const {preset,report}=importPreset(JSON.stringify(external));
 assert.equal(preset.blocks.length,106);assert.equal(preset.unsupported.length,21);
 assert(report.some(line=>line.includes('随机开头')));assert(report.some(line=>line.includes('开启 42 条')));
 const win=storage(),library=createLibrary();library.presets.push(preset);savePresets(win,library,null);
 assert.deepEqual(importPreset(exportPreset(readPresets(win).library.presets[1])).preset.blocks.map(b=>b.content),blocks.map(b=>b.content));
 assert.throws(()=>importPreset(JSON.stringify({...external,blocks:Array(257).fill(markers[0])})),/257.*256/);
 assert.throws(()=>importPreset(JSON.stringify({...external,blocks:[{...blocks[0],content:'文'.repeat(60001)}]})),/60000/);
});
test('large requests reach the model intact and preset storage keeps its distinct limit',()=>{
 const p=copyPreset(builtinPreset());p.blocks=Array.from({length:20},()=>textBlock('正文','字'.repeat(10000)));const library=createLibrary();library.presets.push(p);validateLibrary(library);
 const messages=assemblePhonePrompt({character:{name:'人物'},user:{name:'用户'}},newHistory('a'),'p',defaultConfig(),[],p);
 assert.equal(messages.filter(m=>m.content==='字'.repeat(10000)).length,20);
 p.blocks.push(...Array.from({length:30},()=>textBlock('关闭','字'.repeat(10000))));p.blocks[0].content+='字';assert.throws(()=>validateLibrary(library),/50 万/);assert.equal(p.blocks[0].content.length,10001);
});
