// The talking model of «ИИ-собеседник» (bot/modules/chatAi.js) in a process of its own: llama.cpp (node-llama-cpp, MIT)
// on the CPU only. A separate process, not a thread: the model takes 1.5–5 GB outside the JS heap, a crash in native code
// must not take the bot down, and when nobody talks for a while the whole process goes and its memory with it.
// In (process.send): { id, modelPath, threads, system, history: [{ role: 'user'|'assistant', text }], text, remind (a
//   reminder of the character after the message), maxTokens, temperature, sentences (stop after so many whole
//   sentences: the bot sends no more anyway), warm (only load the model and read the instructions and talk, no answer) }.
// Out: { id, loaded } once the model is loaded for a job; { id, partial } — the text so far, each time a sentence is
// complete (the bot shows the answer while it is written); then { id, text, ms, cut } (cut: stopped by maxTokens,
// mid-sentence) or { id, error }. Jobs are done one after another, in the order they came.
import { getLlama, LlamaChatSession } from 'node-llama-cpp';

let llama = null; let model = null; let modelPath = null; let context = null; let sequence = null;

async function load(path, threads) {
  if (model && modelPath === path) return;
  if (context) { await context.dispose().catch(() => {}); context = null; sequence = null; }
  if (model) { await model.dispose().catch(() => {}); model = null; }
  // gpu: false — the CPU build only; build: 'never' — never compile llama.cpp here when no prebuilt binary fits
  if (!llama) llama = await getLlama({ gpu: false, build: 'never', logLevel: 'error' });
  model = await llama.loadModel({ modelPath: path });
  modelPath = path;
  // one answer at a time (the queue is in chatAi.js): one sequence; 2048 tokens hold the prompt, the short history and the answer
  context = await model.createContext({ contextSize: 2048, sequences: 1, threads });
  // one sequence kept for every answer: what it has read stays in it, and the next answer reads only what differs
  // (measured: the instructions, examples and talk took 4–7 s of a 9–12 s answer on 4 cores when read anew each time)
  sequence = context.getSequence();
}

// whole sentences in a text being written: an end mark followed by a space and the start of the next one
const SENTENCE_END = /[.!?…]+["»)]*\s+(?=\S)/gu;
const sentencesIn = (text) => (text.match(SENTENCE_END) || []).length;
function wholeSentences(text) {
  let end = 0;
  for (const m of text.matchAll(SENTENCE_END)) end = m.index + m[0].length;
  return (end ? text.slice(0, end) : text).trim();
}

// one job at a time on the one sequence, whatever comes over the channel (an answer, a warm-up)
let chain = Promise.resolve();
process.on('message', (job) => { chain = chain.then(() => run(job)); });

async function run(job) {
  const { id } = job || {};
  try {
    const t0 = Date.now();
    const fresh = !model || modelPath !== job.modelPath;
    await load(job.modelPath, job.threads);
    // the model was loaded for this answer (a minute and more for the smart one from a cold disk): the bot starts the
    // answer's own time limit now
    if (fresh) process.send({ id, loaded: true });
    if (!job.system) { process.send({ id, text: '', ms: Date.now() - t0 }); return; } // a warm-up of the model alone
    const session = new LlamaChatSession({ contextSequence: sequence, systemPrompt: job.system, autoDisposeSequence: false });
    try {
      if (job.history?.length) {
        session.setChatHistory([
          { type: 'system', text: job.system },
          ...job.history.map((m) => (m.role === 'assistant' ? { type: 'model', response: [m.text] } : { type: 'user', text: m.text }))
        ]);
      }
      if (job.warm) {
        // read the instructions, examples and talk now: the next answer in this channel reads only the new message
        await session.preloadPrompt('');
        process.send({ id, text: '', ms: Date.now() - t0 });
        return;
      }
      // the text as it is written: each whole sentence goes to the bot; after `sentences` of them the model is stopped
      const stop = new AbortController();
      const timer = job.deadline ? setTimeout(() => stop.abort(), Math.max(0, job.deadline - Date.now())) : null;
      let sofar = ''; let shown = 0;
      const { responseText, stopReason } = await session.promptWithMeta(job.text + (job.remind || ''), {
        signal: stop.signal,
        stopOnAbortSignal: true,
        onTextChunk(chunk) {
          sofar += chunk;
          const n = sentencesIn(sofar);
          if (n <= shown) return;
          shown = n;
          if (job.sentences && n >= job.sentences) { stop.abort(); return; }
          process.send({ id, partial: wholeSentences(sofar) });
        },
        maxTokens: job.maxTokens,
        temperature: job.temperature,
        topP: 0.9,
        repeatPenalty: { penalty: 1.1, frequencyPenalty: 0.2, presencePenalty: 0.2 },
        // DRY: a sequence of words already in the talk (its own earlier answers included) is less likely again — a small
        // model likes to copy them; chatAi.js also asks again when it does
        dryRepeatPenalty: { strength: 0.8, allowedLength: 3 },
        budgets: { thoughtTokens: 0 } // Qwen3-based models: answer at once, no hidden reasoning
      }).finally(() => clearTimeout(timer));
      if (job.deadline && Date.now() >= job.deadline) { process.send({ id, text: '' }); return; }
      // stopped after enough sentences: without the first letters of the next one
      const text = stopReason === 'abort' ? wholeSentences(responseText) : responseText;
      process.send({ id, text, ms: Date.now() - t0, cut: stopReason === 'maxTokens' });
    } finally { session.dispose({ disposeSequence: false }); }
  } catch (err) {
    process.send({ id, error: String(err?.message || err).slice(0, 300) });
  }
}
process.on('disconnect', () => process.exit(0)); // the bot went away: so does the model
