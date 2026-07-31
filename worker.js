/**
 * Cloudflare Worker — принимает заявку со страницы и создаёт сделку в Битрикс24.
 *
 * Зачем нужен: код вебхука Битрикса нельзя класть в HTML на GitHub Pages —
 * он виден всем и даёт доступ ко всей CRM. Здесь он лежит в секрете воркера.
 *
 * Секреты и переменные (задаются в Cloudflare, см. README):
 *   B24_WEBHOOK  — https://ВАШ-ПОРТАЛ.bitrix24.kz/rest/1/КОД_ВЕБХУКА/   (со слешем на конце)
 *   ORIGIN       — https://ВАШ-ЛОГИН.github.io                          (без слеша на конце)
 *   UF_DEPARTMENT, UF_PROBLEM, UF_IDEA — коды пользовательских полей сделки
 *   CATEGORY_ID  — id воронки (необязательно)
 *   ASSIGNED_BY  — id ответственного (необязательно)
 */

export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': env.ORIGIN || '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    };

    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return json({ ok: false, error: 'Только POST' }, 405, cors);

    let data;
    try {
      data = await request.json();
    } catch {
      return json({ ok: false, error: 'Некорректный запрос' }, 400, cors);
    }

    const department = String(data.department || '').trim().slice(0, 200);
    const problem    = String(data.problem    || '').trim().slice(0, 2000);
    const idea       = String(data.idea       || '').trim().slice(0, 2000);

    if (!department || problem.length < 10) {
      return json({ ok: false, error: 'Заполните отдел и описание проблемы' }, 400, cors);
    }

    // Простая защита от ботов: honeypot-поле, если добавите его в форму
    if (data.website) return json({ ok: true }, 200, cors);

    const fields = {
      TITLE: `Проблема: ${department}`,
      TYPE_ID: 'COMPLEX',
      SOURCE_ID: 'WEB',
      OPENED: 'Y',
      COMMENTS:
        `Отдел: ${department}\n\n` +
        `Проблема:\n${problem}\n\n` +
        `Идея решения:\n${idea || '—'}`,
    };

    // Пользовательские поля сделки — если коды заданы в переменных воркера
    if (env.UF_DEPARTMENT) fields[env.UF_DEPARTMENT] = department;
    if (env.UF_PROBLEM)    fields[env.UF_PROBLEM]    = problem;
    if (env.UF_IDEA)       fields[env.UF_IDEA]       = idea;

    if (env.CATEGORY_ID) fields.CATEGORY_ID = env.CATEGORY_ID;
    if (env.ASSIGNED_BY) fields.ASSIGNED_BY_ID = env.ASSIGNED_BY;

    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(fields)) {
      body.append(`fields[${key}]`, value);
    }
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
