/**
 * Cloudflare Worker — принимает заявку со страницы и создаёт сделку в Битрикс24.
 *
 * Зачем нужен: код вебхука Битрикса нельзя класть в HTML на GitHub Pages —
 * он виден всем и даёт доступ ко всей CRM. Здесь он лежит в секрете воркера.
 *
 * ЕДИНСТВЕННЫЙ СЕКРЕТ, который надо задать в Cloudflare:
 *   B24_WEBHOOK = https://matkasymov.bitrix24.kz/rest/153247/КОД/   (со слешем на конце)
 *
 * Остальное — не секреты, зашиты ниже как значения по умолчанию и при желании
 * переопределяются переменными воркера (ORIGIN, CATEGORY_ID, STAGE_ID, ASSIGNED_BY).
 */

const CFG = {
  ORIGIN:      'https://zhanatt.github.io',   // кто имеет право слать запросы
  CATEGORY_ID: '27',                          // воронка «Зоркий глаз»
  STAGE_ID:    'C27:NEW',                     // стадия «Новое обращение»

  // Пользовательские поля сделки в портале matkasymov.bitrix24.kz
  UF_DEPARTMENT: 'UF_CRM_PROBLEM_DEPT',       // «Отдел с проблемой» (список, принимает id значения)
  UF_PROBLEM:    'UF_CRM_6A5F16FF83775',      // «Проблема»
  UF_IDEA:       'UF_CRM_6A5F16FFC8F07',      // «Решения»
};

export default {
  async fetch(request, env) {
    const origin = env.ORIGIN || CFG.ORIGIN;
    const cors = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    };

    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return json({ ok: false, error: 'Только POST' }, 405, cors);
    if (!env.B24_WEBHOOK) return json({ ok: false, error: 'Не задан B24_WEBHOOK' }, 500, cors);

    let data;
    try {
      data = await request.json();
    } catch {
      return json({ ok: false, error: 'Некорректный запрос' }, 400, cors);
    }

    // Honeypot: если поле заполнено — это бот, молча отвечаем «ок»
    if (data.website) return json({ ok: true }, 200, cors);

    const departmentId = String(data.departmentId || '').trim();
    const department   = String(data.department   || '').trim().slice(0, 200);
    const problem      = String(data.problem      || '').trim().slice(0, 2000);
    const idea         = String(data.idea         || '').trim().slice(0, 2000);

    if (!departmentId || !/^\d+$/.test(departmentId)) {
      return json({ ok: false, error: 'Не выбран отдел' }, 400, cors);
    }
    if (problem.length < 10) {
      return json({ ok: false, error: 'Опишите проблему подробнее' }, 400, cors);
    }

    const fields = {
      TITLE: `Проблема: ${department || 'не указан'}`,
      CATEGORY_ID: env.CATEGORY_ID || CFG.CATEGORY_ID,
      STAGE_ID:    env.STAGE_ID    || CFG.STAGE_ID,
      SOURCE_ID: 'WEB',
      OPENED: 'Y',
      [CFG.UF_DEPARTMENT]: departmentId,
      [CFG.UF_PROBLEM]:    problem,
      [CFG.UF_IDEA]:       idea,
      COMMENTS:
        `Отдел: ${department}\n\n` +
        `Проблема:\n${problem}\n\n` +
        `Идея решения:\n${idea || '—'}`,
    };
    if (env.ASSIGNED_BY) fields.ASSIGNED_BY_ID = env.ASSIGNED_BY;

    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(fields)) body.append(`fields[${key}]`, value);
    body.append('params[REGISTER_SONET_EVENT]', 'Y');

    try {
      const res = await fetch(`${env.B24_WEBHOOK}crm.deal.add.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
      const result = await res.json();

      if (result.error) {
        console.log('B24 error:', result.error, result.error_description);
        return json({ ok: false, error: result.error_description || result.error }, 502, cors);
      }
      return json({ ok: true, dealId: result.result }, 200, cors);
    } catch (err) {
      console.log('Fetch failed:', err.message);
      return json({ ok: false, error: 'Битрикс недоступен' }, 502, cors);
    }
  },
};

function json(payload, status, cors) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
  });
}
