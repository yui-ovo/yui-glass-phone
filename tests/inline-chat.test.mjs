import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseInlineChat} from '../modules/inline-chat.js';

test('worldbook produces a parsable thread with both participants explicit',()=>{
  const book=JSON.parse(readFileSync(new URL('../extras/yui-inline-chat-worldbook.json',import.meta.url)));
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
