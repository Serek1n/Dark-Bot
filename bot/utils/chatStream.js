// Collect chat SSE without buffering the whole HTTP response. Only complete sentences go to the
// existing chat safety filter. Billing uses the final usage report when the provider supplies one.
const MAX_BYTES = 256 * 1024;
const MAX_TEXT = 4000;

async function readChatStream(response, { anthropic, onPartial, reportedTokens }) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let emitted = 0;
  let received = 0;
  let usage = null;
  let cut = false;
  let finished = false;

  function consume(event) {
    const data = event.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
    if (!data) return;
    if (data === '[DONE]') { finished = true; return; }
    const chunk = JSON.parse(data);
    if (chunk.error || chunk.type === 'error') throw new Error('Provider stream failed');
    const choice = chunk.choices?.[0];
    const delta = anthropic
      ? (chunk.type === 'content_block_delta' && chunk.delta?.type === 'text_delta' ? chunk.delta.text : '')
      : choice?.delta?.content;
    if (typeof delta === 'string') {
      text = (text + delta).slice(0, MAX_TEXT);
      const ends = [...text.matchAll(/[.!?…]+["»)]*\s+/gu)];
      const last = ends.at(-1);
      const end = last ? last.index + last[0].length : 0;
      if (end > emitted) {
        emitted = end;
        onPartial(text.slice(0, end).trim());
      }
    }
    const nextUsage = anthropic ? chunk.usage || chunk.message?.usage : chunk.usage;
    if (nextUsage) usage = { ...usage, ...nextUsage };
    cut ||= text.length >= MAX_TEXT || choice?.finish_reason === 'length' || chunk.delta?.stop_reason === 'max_tokens';
    if (chunk.type === 'message_stop') finished = true;
  }

  try {
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        if (buffer.trim()) consume(buffer);
        if (!finished) throw new Error('Incomplete provider stream');
        break;
      }
      received += value.byteLength;
      if (received > MAX_BYTES) throw new Error('Provider stream too large');
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop();
      for (const event of events) consume(event);
    }
    return { text, tokens: reportedTokens(usage, anthropic), cut };
  } finally { await reader.cancel().catch(() => {}); }
}

module.exports = { readChatStream };
