import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {syncInlineBook} from '../modules/bundled-worldbook.js';

const name = '灰玻璃小手机·正文气泡世界书';
const legacy = 'yui-inline-chat-worldbook';
const bundle = JSON.parse(readFileSync(new URL('../extras/灰玻璃小手机·正文气泡世界书.json',import.meta.url)));
function library(books = {}) {
  return {books,writes:0,refreshes:0,list:()=>Object.keys(books),read:key=>structuredClone(books[key]),
    save(key,value){books[key]=structuredClone(value);this.writes++;},refresh(){this.refreshes++;}};
}
function nextBundle() {
  const next = structuredClone(bundle);
  next.entries[0].content += '\n新版格式要求';
  return next;
}

test('first load installs once, no duplicate after reload, retry verifies storage',async()=>{
  const io=library();
  assert.equal(await syncInlineBook(io,bundle,'0.20.0'),name);
  await syncInlineBook(io,bundle,'0.20.0');
  assert.equal(io.writes,1);
  const failed={...io,save(){}};
  await assert.rejects(syncInlineBook(failed,nextBundle(),'0.21.0'),/未确认/);
  await syncInlineBook(io,nextBundle(),'0.21.0');
  await syncInlineBook(io,bundle,'0.20.0');
  assert.equal(io.writes,2);
  assert.equal(io.books[name].entries[0].content,nextBundle().entries[0].content);
});

test('legacy migration preserves name, appended stickers, independent entries and local settings',async()=>{
  const old=structuredClone(bundle), next=nextBundle();
  old.entries[0].content+='\n我的表情：猫猫点头';
  old.entries[0].disable=true;
  old.entries[0].depth=8;
  old.entries[1]={uid:1,content:'自定义',comment:'我的条目'};
  const io=library({[legacy]:old});
  next.entries[1]={uid:1,comment:'新版配套',content:'新版配套规则'};
  await syncInlineBook(io,next,'0.21.0');
  const saved=io.books[legacy];
  assert.deepEqual(Object.keys(io.books),[legacy]);
  assert.equal(saved.entries[0].disable,true);
  assert.equal(saved.entries[0].depth,8);
  assert.equal(saved.entries[0].content,next.entries[0].content+'\n我的表情：猫猫点头');
  assert.deepEqual(saved.entries[1],old.entries[1]);
  assert.equal(saved.entries[2].content,'新版配套规则');
  await syncInlineBook(io,bundle,'0.22.0');
  assert.deepEqual(io.books[legacy].entries[1],old.entries[1]);
  assert.equal(io.books[legacy].entries[2],undefined);
});

test('conflicting edits get a disabled backup while unrelated same-name books are left alone',async()=>{
  const io=library();
  await syncInlineBook(io,bundle,'0.20.0');
  io.books[name].entries[0].content='我的规则';
  await syncInlineBook(io,bundle,'0.20.0');
  assert.equal(io.books[name].entries[0].content,'我的规则');
  const note=await syncInlineBook(io,nextBundle(),'0.21.0');
  assert.match(note,/备份/);
  assert.equal(io.books[name].entries[1].content,'我的规则');
  assert.equal(io.books[name].entries[1].disable,true);
  assert.equal(io.books[name].entries[0].content,nextBundle().entries[0].content);
  const other=library({[name]:{entries:{0:{uid:0,comment:'别的书',content:'私人内容'}}}});
  await assert.rejects(syncInlineBook(other,bundle,'0.20.0'),/同名/);
  assert.equal(other.writes,0);
});
