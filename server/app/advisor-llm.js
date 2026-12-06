// «المستشار الذكي»: محرّك المحادثة مع Claude (أدوات قراءة فقط تنفّذها خدمة المقهى).
// خادم فقط: لا تستورده خدمات المقهى (النسخة التجريبية تُبنى منها للمتصفح)؛ يُمرَّر advisorModel من نقاط الدخول.
// الأمان: النموذج لا يرى معرّف المقهى ولا يملك إلا الأدوات التي تعطيها له خدمة المقهى (مقيّدة بقاعدة هذا المقهى).
import Anthropic from '@anthropic-ai/sdk';

export const ADVISOR_MODEL = 'claude-opus-5-5';

// أسعار تقريبية (دولار لكل مليون رمز) لعرض الكلفة في لوحة المزوّد فقط
const PRICES = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

/**
 * @param {{ apiKey: string, model?: string }} opts
 * @returns {(input: { system: string, context: string, history: {role:'user'|'assistant', text:string}[], question: string,
 *   tools: object[], runTool: (name:string, input:object) => Promise<any> }) => Promise<{ text: string, usage: object, toolCalls: string[] }>}
 */
export function createAdvisorModel({ apiKey, model = ADVISOR_MODEL }) {
  // حد دالة Vercel 60 ثانية: كل طلب ≤ 40 ثانية، والمحادثة كلها تتوقف عن الأدوات بعد ~35 ثانية
  const client = new Anthropic({ apiKey, timeout: 40_000, maxRetries: 0 });
  const price = PRICES[model] ?? PRICES[ADVISOR_MODEL];

  return async function ask({ system, context, history, question, tools, runTool }) {
    const t0 = Date.now();
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costMicroUsd: 0, model };
    const toolCalls = [];
    // الثابت أولاً (الأدوات + التعليمات، مخزّنة مؤقتاً)، ثم بيانات المقهى الحية والسؤال
    const messages = [
      ...history.map((m) => ({ role: m.role, content: m.text })),
      { role: 'user', content: `<cafe_data>\n${context}\n</cafe_data>\n\n<owner_question>\n${question}\n</owner_question>` },
    ];
    const defs = tools.map((t, i) => ({ ...t, strict: true, ...(i === tools.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}) }));
    for (let round = 0; round < 6; round++) {
      const lastRound = round === 5 || Date.now() - t0 > 35_000;
      const res = await client.beta.messages.create({
        model,
        max_tokens: 8000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low' },
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        tools: defs,
        tool_choice: lastRound ? { type: 'none' } : { type: 'auto' },
        messages,
      });
      const u = res.usage ?? {};
      usage.input += u.input_tokens ?? 0;
      usage.output += u.output_tokens ?? 0;
      usage.cacheRead += u.cache_read_input_tokens ?? 0;
      usage.cacheWrite += u.cache_creation_input_tokens ?? 0;
      if (res.stop_reason === 'refusal') return { text: 'ما أگدر أجاوب على هذا السؤال. جرّب تسأله بصيغة ثانية عن أرقام المقهى.', usage: cost(usage, price), toolCalls };
      const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      const calls = res.content.filter((b) => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !calls.length) return { text: text || 'ما طلع جواب، جرّب مرة ثانية.', usage: cost(usage, price), toolCalls };
      // المحتوى كما هو (بما فيه كتل التفكير) ثم نتائج كل الأدوات في رسالة واحدة
      messages.push({ role: 'assistant', content: res.content });
      const results = await Promise.all(calls.map(async (c) => {
        toolCalls.push(c.name);
        try {
          return { type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(await runTool(c.name, c.input ?? {})) };
        } catch (e) {
          return { type: 'tool_result', tool_use_id: c.id, is_error: true, content: String(e?.code ?? e?.message ?? 'ERROR').slice(0, 200) };
        }
      }));
      messages.push({ role: 'user', content: results });
    }
    return { text: 'طوّل التحليل أكثر من اللازم. اسأل سؤالاً أضيق (فترة أقصر أو موضوع واحد).', usage: cost(usage, price), toolCalls };
  };
}

function cost(u, p) {
  const micro = u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite;
  return { ...u, costMicroUsd: Math.round(micro) };
}
