import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inlineIdentityPrompt, inlineView, resolveParticipant} from '../modules/inline-identity.js';
import {parseInlineChat} from '../modules/inline-chat.js';
import {matchInlineSticker} from '../modules/inline-stickers.js';

test('inline stickers respect sender identity, archive bindings, hidden images and duplicate descriptions',()=>{
  const book={id:'one',self:{name:'我'},people:[{id:'p',name:'阿宁'}]};
  const asset={description:'猫猫点头',categoryId:'c'};
  const snapshot={assets:[asset],categories:[{id:'c',bindings:[{personId:'p',archiveId:'one'}]}]};
  const find=(sender)=>matchInlineSticker(book,snapshot,sender,'猫猫点头');
  assert.equal(find('阿宁'),asset);
  assert.equal(find('陌生人'),undefined);
  book.id='other';
  assert.equal(find('阿宁'),undefined);
  assert.equal(find('我'),asset);
  snapshot.assets.push({...asset});
  assert.equal(find('我'),undefined);
  snapshot.assets[1].hidden=true;
  assert.equal(find('我'),asset);
});

test('viewpoint controls labels, sides and identity even after renaming a profile',()=>{
  const self={name:'我',account:'mine',nickname:'小雨'};
  const actor={id:'a',name:'周树生',nickname:'海盐',remark:'我的同桌',account:'salt'};
  const npc={id:'b',name:'秦远',nickname:'早八',account:'qinyuan'};
  const book={self,people:[actor,npc]};
  const view=(right,left)=>inlineView(book,{right,left},'林钰如');
  assert.equal(inlineIdentityPrompt(book,'林钰如'),'');
  self.shareInlineProfiles=true;
  const prompt=inlineIdentityPrompt(book,'林钰如');
  assert(prompt.includes('周树生') && prompt.includes('@a') && prompt.includes('林钰如'));
  assert(!prompt.includes('我的同桌'));
  assert.equal(view('@a','@self').right,'@self');
  assert.equal(view('林钰如','周树生').label('周树生'),'我的同桌');
  assert.equal(view('@a','@b').label('@a'),'海盐');
  assert.equal(view('@a','@b').label('@b'),'早八');
  const card={name:'卡标题',avatarFile:'active.png'};
  actor.source={kind:'card',avatarFile:'active.png'};
  assert.equal(inlineView(book,{right:'秦远',left:'海盐'},'林钰如',card).right,'海盐');
  assert.equal(inlineView(book,{right:'@a',left:'@self'},'林钰如',card).right,'@self');
  assert.equal(inlineView(book,{right:'路人',left:'@b'},'林钰如',card).knownViewpoint,false);
  assert.equal(inlineView(book,{right:'路人',left:'卡标题'},'林钰如',card).right,'卡标题');
  assert(inlineIdentityPrompt(book,'林钰如',card).includes('"当前角色卡标识":"@a"'));
  actor.nickname='十一';actor.account='new_salt';
  assert.equal(view('@a','@b').label('@a'),'十一');
  assert.equal(resolveParticipant(book,'NEW_SALT'),actor);
  npc.nickname='十一';
  assert.equal(resolveParticipant(book,'十一'),undefined);
  actor.deletedAt='yesterday';
  assert.equal(resolveParticipant(book,'@a'),undefined);
  assert(!inlineIdentityPrompt(book,'林钰如').includes('周树生'));
});

test('worldbook produces a parsable thread with both participants explicit',()=>{
  const book=JSON.parse(readFileSync(new URL('../extras/灰玻璃小手机·正文气泡世界书.json',import.meta.url)));
  const example=/```yui-phone\n([\s\S]*?)\n```/.exec(book.entries[0].content)[1];
  const thread=parseInlineChat(example);
  assert.equal(thread.left,thread.messages[0].sender);
  assert.equal(thread.right,'小如');
});
test('malformed or unrelated blocks remain untouched',()=>{
  for(const row of ['22:70|甲|文字|晚点','22:00|丙|文字|嗯','22:00|甲|红包|201|晚安','22:00|乙|文字|多|字段'])
    assert.equal(parseInlineChat('Yui私聊|甲|乙\n'+row),null);
  assert.equal(parseInlineChat('const x = 1;'),null);
});
