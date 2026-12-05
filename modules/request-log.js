export function requestLogPage({ base, el, button, messenger }) {
  const { wrap, scroll } = base('请求记录', 'settings');
  const status = el('p', 'profile-status');
  status.setAttribute('role', 'status');
  const clear = button('清除记录', () => messenger.clearRequest(), 'worldbook-source');
  scroll.append(status);
  function section(label) {
    const details = el('details', 'profile-trace'), body = el('pre', 'profile-material');
    details.append(el('summary', '', label), body);
    scroll.append(details);
    let previous;
    return value => {
      details.hidden = !value;
      if (value !== previous) { body.textContent = value || ''; previous = value; }
    };
  }
  const request = section('实际发送的请求体');
  const reasoning = section('接口返回的思考内容');
  const answer = section('接口返回的消息原文');
  const other = section('接口返回的其他字段');
  scroll.append(clear, el('p', 'profile-help', '仅保留当前存档最近一次手机聊天请求。刷新或切换存档后清空。'));
  let previousBody, formatted;
  function render() {
    const log = messenger.lastRequest();
    if (previousBody !== log?.body) {
      previousBody = log?.body;
      formatted = previousBody ? JSON.stringify(JSON.parse(previousBody), null, 2) : '';
    }
    status.textContent = log
      ? [log.person, new Date(log.time).toLocaleTimeString(), log.state, log.httpStatus && 'HTTP ' + log.httpStatus, log.finishReason].filter(Boolean).join(' · ')
      : '还没有记录。让角色回复一次，就能在这里查看。';
    clear.hidden = !log;
    request(formatted);
    let thought = '';
    if (log && 'content' in log) {
      thought = log.reasoning || (log.encryptedReasoning
        ? '接口返回了加密思考数据，此处没有可显示的文字。'
        : '这次响应中未识别到可显示的思考文字。');
      if (log.reasoningTokens !== undefined) thought += '\n\n接口报告的推理用量：' + log.reasoningTokens + ' token';
    }
    reasoning(thought);
    other(log?.otherFields);
    answer(log?.content || (log && 'content' in log ? '接口返回的消息正文为空。' : ''));
  }
  render();
  return { wrap, dispose: messenger.subscribe(render) };
}
