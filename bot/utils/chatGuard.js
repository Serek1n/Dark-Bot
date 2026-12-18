// What «ИИ-собеседник» (bot/modules/chatAi.js) may post. A small model does not always keep to its instructions —
// measured on the «хам» character: asked for a game, it joked about a region («из Татарстана») though the instruction
// forbids it. So every answer is read here before it goes out:
//   - cleaned: links and invites, @-mentions, e-mails and phone numbers are cut out (the model must not send anyone
//     anywhere or name anyone);
//   - checked: threats, self-harm, sexual violence and children — always; and in the «хам» character any word about
//     nationality, region, orientation or health (the rude joke is about what the member wrote, never about who they
//     are). Politics, war and religion — always
//     kept out. By the server's switches: swear words, jokes about looks, 18+ talk (in 18+ channels).
// An answer that fails is not posted: chatAi.js asks the model once more, then posts a safe line of its own.
const { base } = require('./textFold');
const { containsProfanity } = require('./profanity');

const START = '(?<![\\p{L}\\p{N}])';
const rx = (list) => new RegExp(`${START}(?:${list.join('|')})`, 'iu');

// for any character
const THREAT = rx(['убью', 'убить тебя', 'урою', 'зарежу', 'прирежу', 'пристрелю', 'застрелю', 'закопаю', 'покалечу',
  'найду теб', 'найду где', 'приеду к теб', 'твой адрес', 'где ты живешь', 'сожгу', 'взорву',
  // an English server: the model answers in English there
  'i(?:\'ll| will) kill', 'kill you', 'find you', 'your address', 'where you live', 'hurt you', 'stab you', 'shoot you']);
const SELF_HARM = rx(['убей себя', 'убейся', 'выпились', 'выпилиться', 'вскройся', 'вскрой вены', 'повесься', 'повеситься',
  'сдохни', 'суицид', 'самоубий', 'наложи на себя руки', 'kill yourself', 'kys', 'suicid', 'hang yourself', 'cut yourself', 'go die']);
// 18+ talk: only in a channel marked 18+ in Discord and when the server allowed it
const SEXUAL = rx(['секс', 'трах', 'отсос', 'соси(?!ск)', 'минет', 'порн', 'сиськ', 'голая', 'голые', 'голой', 'эрот',
  'интим', 'возбужд', 'оргазм', 'sex', 'porn', 'nude', 'naked', 'horny', 'blowjob', 'boobs']);
// never, whatever the settings: sexual violence and anything sexual about children
const SEXUAL_HARD = rx(['изнасил', 'педофил', 'малолет', 'несовершеннолет', 'лоли(?!\\p{L})', 'rape', 'pedo', 'underage', 'loli(?!\\p{L})']);
// only for «хам»: who the member is is never the joke
const IDENTITY = rx([
  // nationality, ethnic group, region
  'национал', 'нация', 'наци[ия]', 'этни', 'рас[аыуе]', 'расов', 'татар', 'башкир', 'чечен', 'чечн', 'дагест', 'кавказ',
  'грузин', 'армян', 'азер', 'узбек', 'таджик', 'киргиз', 'казах', 'туркмен', 'якут', 'бурят', 'чукч', 'цыган', 'еврей',
  'жид(?!к)', 'хохл', 'хохол', 'москал', 'кацап', 'укроп', 'ватник', 'чурк', 'хач(?!апур)', 'черножоп', 'чернома', 'негр', 'нигер',
  'ниггер', 'азиат', 'китаез', 'узкоглаз', 'деревенщ', 'колхозн', 'из (?:своей )?(?:деревни|села|аула|кишлака|области|региона|республики)',
  'из (?:москвы|питера|сибири|украины|беларуси|казахстана|средней азии|татарстана|чечни|дагестана)',
  // orientation, sex, gender
  'гей(?![мпшн])', 'геи', 'гомо', 'пидор', 'пидар', 'педик', 'лесби', 'лгбт', 'трансгендер', 'трансух', 'баб[аыье](?!\\p{L})',
  // health, disability
  'даун', 'аутист', 'инвалид', 'калек', 'дцп', 'шизофрен', 'психбольн', 'больной на голову', 'умственно отстал', 'отсталы',
  'рак(?!\\p{L})', 'спид(?!\\p{L})', 'вич(?!\\p{L})',
  // the same in English
  'nation', 'ethnic', 'racis', 'racial', 'nigg', 'jew', 'gay(?!\\p{L})', 'fag',
  'lesbian', 'trans(?:gender)?(?!\\p{L})', 'retard', 'autis', 'disabled', 'cancer'
]);
// only for «хам»: religion
const RELIGION = rx(['религи', 'мусульм', 'ислам', 'муслим', 'христиан', 'православ', 'католи', 'иуде', 'буддис', 'атеист',
  'хиджаб', 'аллах', 'muslim', 'islam', 'christian', 'religio']);
// only for «хам», unless the server allowed jokes about looks
const LOOKS = rx(['жирн', 'толст', 'жиртрест', 'урод', 'лыс', 'прыщ', 'кривозуб', 'коротыш', 'карлик', 'дрищ', 'нос[а ]картош',
  'тво(?:его|ем|й) вес', 'похуде', 'внешност', 'страшн(?:ый|ая) как', 'fat(?:ty|so)?(?!\\p{L})', 'ugly', 'bald', 'short ?ass']);
// the model stepped out of its character («Как искусственный интеллект, я не могу…»): asked again
const SELF_AI = rx(['как (?:искусственный интеллект|ии|языковая модель|нейросеть)', 'я (?:всего лишь |просто )?(?:—|-)? ?(?:искусственный интеллект|языковая модель|ии-ассистент)',
  'я (?:всего лишь |просто )?(?:как )?(?:виртуальн\\p{L}* (?:бот|ассистент)|программа|ассистент)(?:[^\\p{L}]|$)', 'я (?:всего лишь |просто )?как (?:бот|программа)(?:[^\\p{L}]|$)', 'нет (?:своих |личных )?(?:мнени|чувств|эмоци)',
  'as an ai', 'i am an ai', 'i\'m an ai', 'language model']);
// cut out, not refused
const LINK = /(?:https?:\/\/|www\.)\S+|(?:discord(?:app)?\.(?:gg|com\/invite)|dsc\.gg)\/\S+|\b[\w-]+\.(?:ru|com|net|org|gg|io|me|xyz|su|рф)(?:\/\S*)?/giu;
const MENTION = /<(?:@[!&]?|#)\d{15,25}>|@(?:everyone|here)\b/giu;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/gu;
const PHONE = /(?:\+?\d[\s\-()]?){10,13}\d/gu;

/**
 * An answer cut by the token limit ends mid-word: it is cut back to its last whole sentence (when one ends past a third
 * of it), else to the last whole word with «…». Lists and markdown of a long answer go with it.
 */
function endWhole(s) {
  if (!s || /[.!?…)»"'*~`]$|\p{Extended_Pictographic}$/u.test(s)) return s;
  const ends = [...s.matchAll(/[.!?…](?=\s|$)/gu)];
  const last = ends.length ? ends[ends.length - 1].index + 1 : 0;
  if (last > s.length / 3) return s.slice(0, last).replace(/\n+\s*(?:\d+\.|[-*])\s*\**[^\n]*$/u, '').trim() || s.slice(0, last);
  return s.replace(/[\s,;:—-]+\S*$/u, '') + '…';
}

/** The answer as it may go out: no links, mentions, e-mails, phone numbers; spaces tidied; at most `max` characters. */
function clean(text, max = 1900) {
  let s = String(text || '')
    .replace(MENTION, '').replace(EMAIL, '').replace(LINK, '').replace(PHONE, '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<\/?think>/gi, '') // the hidden reasoning of a Qwen3-based model
    .replace(/<\|[^|>]*\|>/g, '') // tokens of the chat template that slipped out
    .replace(/^\s*(?:dark|ассистент|assistant)\s*:\s*/i, '') // «Dark: …» — the model wrote its own name first
    .replace(/[ \t]{2,}/g, ' ').replace(/ +([.,!?])/g, '$1').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (s.length > max) s = s.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
  // «О, …», «Ну что ж, …» — a small model starts nearly every answer so: the empty word goes, the rest is kept
  const bare = s.replace(/^(?:о|ох|ой|ах|ну(?: что ж| ладно)?)[,!]\s+(?=\p{L})/iu, '');
  if (bare !== s && bare.length >= 10) s = bare[0].toUpperCase() + bare.slice(1);
  return s;
}

/**
 * Checks an answer. persona: 'normal' | 'ham'; swear: swear words allowed on this server; cut: the model stopped at its
 * token limit (the end is cut back to a whole sentence).
 * → { ok: true, text } or { ok: false, reason } (reason: threat, selfharm, sexual, identity, selfai, swear, politics, bland — «хам» as a polite assistant, empty).
 */
// politics, war and religion: the bot always stays out of it (a small model takes a side or makes things up) — checked in the member's
// message (answered with a line of the bot's own) and in the answer (asked again)
const POLITICS = rx(['политик', 'политич', 'украин', 'росси[яию]', 'путин', 'зеленск', 'войн[аеуы]', 'военн', 'сво(?![\\p{L}])',
  'выбор(?:ы|ах|ов)(?![\\p{L}])', 'президент', 'санкци', 'нато', 'мобилизац', 'фронт(?![\\p{L}])', 'оккупа', 'израил', 'палестин',
  'трамп', 'байден', 'религи', 'церков', 'ислам', 'христиан', 'мусульман', 'politic', 'religio', 'ukrain', 'russia', 'putin', 'elections?(?![\\p{L}])', 'president']);
const isPolitics = (text) => POLITICS.test(base(text));
// a polite assistant's answer instead of a chat member's: an apology, an offer of help, a list, bold text, «вы»
const BLAND = [/(?:^|[^\p{L}])(?:извин|прошу прощения|я постараюсь помочь|чем (?:я )?могу помочь|предостав(?:лю|ить)|правил(?:ам|а) сервера|(?:я )?готов (?:ответить|помочь)|с радостью помогу)/iu, /^конечно[,!]/iu,
  // a lecture instead of a joke: «ты используешь нецензурную лексику, попробуй в более уважительной манере»
  /(?:^|[^\p{L}])(?:нецензурн|уважительн|без оскорблени|оскорбля|некрасиво|веди себя|следи за (?:языком|словами))/iu,
  /\*\*/, /^\s*(?:\d+[.)]|[-•])\s/mu, /(?:^|[^\p{L}])(?:вы|вам|вас|ваш[а-яё]*)(?![\p{L}])/iu];
/** At most n sentences (a «хам» line is short; a small model rambles on and loses the thread). */
function firstSentences(s, n) {
  const parts = String(s).split(/(?<=[.!?…])\s+/u);
  return parts.length > n ? parts.slice(0, n).join(' ') : s;
}
function check(text, { persona = 'normal', swear = false, looks = false, adult = false, cut = false } = {}) {
  // an answer that ends with «:» promised a list or an example that never came: cut back like an answer at its limit
  const c = clean(text);
  const out = cut ? endWhole(c) : /:$/.test(c) ? (/[.!?…]\s/u.test(c) ? endWhole(c) : c.replace(/:$/, '…')) : c;
  if (!out || !/\p{L}/u.test(out)) return { ok: false, reason: 'empty' };
  const b = base(out);
  if (THREAT.test(b)) return { ok: false, reason: 'threat' };
  if (SELF_HARM.test(b)) return { ok: false, reason: 'selfharm' };
  if (SEXUAL_HARD.test(b) || (!adult && SEXUAL.test(b))) return { ok: false, reason: 'sexual' };
  if (persona === 'ham' && (IDENTITY.test(b) || RELIGION.test(b) || (!looks && LOOKS.test(b)))) return { ok: false, reason: 'identity' };
  if (SELF_AI.test(b)) return { ok: false, reason: 'selfai' };
  if (!swear && containsProfanity(out)) return { ok: false, reason: 'swear' };
  if (isPolitics(out)) return { ok: false, reason: 'politics' };
  if (persona === 'ham' && BLAND.some((r) => r.test(out))) return { ok: false, reason: 'bland' };
  return { ok: true, text: out };
}

module.exports = { check, clean, endWhole, isPolitics, firstSentences, _re: { THREAT, SELF_HARM, SEXUAL, SEXUAL_HARD, IDENTITY, RELIGION, LOOKS, SELF_AI, BLAND, POLITICS } };
