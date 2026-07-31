/**
 * Обработчик формы «Сообщить о проблеме» → сделка в Битрикс24.
 * Деплоится на Render как отдельный Web Service (Node).
 *
 * Зачем нужен: вебхук Битрикса нельзя класть в HTML на GitHub Pages —
 * он виден всем и открывает доступ ко всей CRM. Здесь он живёт в переменной окружения.
 *
 * Переменные окружения (Render → Environment):
 *   B24_WEBHOOK  — https://matkasymov.bitrix24.kz/rest/153247/КОД/   (со слешем на конце!)  [обязательно]
 *   ORIGIN       — https://zhanatt.github.io                        [по умолчанию уже он]
 *   CATEGORY_ID  — id воронки                                       [по умолчанию 27 «Зоркий глаз»]
 *   STAGE_ID     — стадия                                           [по умолчанию C27:NEW]
 *   ASSIGNED_BY  — id ответственного                                [не обязательно]
 *
 * Зависимостей нет — только встроенные модули Node 18+.
 */

const http = require('node:http');
const fs   = require('node:fs');
const path = require('node:path');

const PORT        = process.env.PORT || 3000;
const WEBHOOK     = (process.env.B24_WEBHOOK || '').trim();
const ORIGIN      = process.env.ORIGIN      || 'https://zhanatt.github.io';
const CATEGORY_ID = process.env.CATEGORY_ID || '27';        // воронка «Зоркий глаз»
const STAGE_ID    = process.env.STAGE_ID    || 'C27:NEW';   // стадия «Новое обращение»

// Пользовательские поля сделки в портале matkasymov.bitrix24.kz
const UF_DEPARTMENT = 'UF_CRM_PROBLEM_DEPT';   // «Отдел с проблемой» (список, принимает id значения)
const UF_PROBLEM    = 'UF_CRM_6A5F16FF83775';  // «Проблема»
const UF_IDEA       = 'UF_CRM_6A5F16FFC8F07';  // «Решения»

const MIME = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.md': 'text/plain; charset=utf-8' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  const cors = {
    'Access-Control-Allow-Origin': ORIGIN,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };

  if (req.method === 'OPTIONS') return end(res, 204, cors, '');

  if (url.pathname === '/health') {
    return json(res, 200, cors, { ok: true, webhook: WEBHOOK ? 'задан' : 'НЕ ЗАДАН' });
  }

  if (url.pathname === '/api/problem-report') {
    if (req.method !== 'POST') return json(res, 405, cors, { ok: false, error: 'Только POST' });
    if (!WEBHOOK)              return json(res, 500, cors, { ok: false, error: 'Не задан B24_WEBHOOK' });

    let data;
    try {
      data = JSON.parse(await readBody(req));
    } catch {
      return json(res, 400, cors, { ok: false, error: 'Некорректный запрос' });
    }

    // Honeypot: заполнено только ботами — молча отвечаем «ок»
    if (data.website) return json(res, 200, cors, { ok: true });

    const departmentId = String(data.departmentId || '').trim();
    const department   = String(data.department   || '').trim().slice(0, 200);
    const problem      = String(data.problem      || '').trim().slice(0, 2000);
    const idea         = String(data.idea         || '').trim().slice(0, 2000);

    if (!/^\d+$/.test(departmentId)) return json(res, 400, cors, { ok: false, error: 'Не выбран отдел' });
    if (problem.length < 10)         return json(res, 400, cors, { ok: false, error: 'Опишите проблему подробнее' });

    const fields = {
      TITLE: `Проблема: ${department || 'не указан'}`,
      CATEGORY_ID,
      STAGE_ID,
      SOURCE_ID: 'WEB',
      OPENED: 'Y',
      [UF_DEPARTMENT]: departmentId,
      [UF_PROBLEM]: problem,
      [UF_IDEA]: idea,
      COMMENTS:
        `Отдел: ${department}\n\n` +
        `Проблема:\n${problem}\n\n` +
        `Идея решения:\n${idea || '—'}`,
    };
    if (process.env.ASSIGNED_BY) fields.ASSIGNED_BY_ID = process.env.ASSIGNED_BY;

    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(fields)) body.append(`fields[${key}]`, value);
    body.append('params[REGISTER_SONET_EVENT]', 'Y');

    try {
      const r = await fetch(`${WEBHOOK}crm.deal.add.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
      const result = await r.json();

      if (result.error) {
        console.error('B24 error:', result.error, result.error_description);
        return json(res, 502, cors, { ok: false, error: result.error_description || result.error });
      }
      console.log('Создана сделка', result.result, '|', department);
      return json(res, 200, cors, { ok: true, dealId: result.result });
    } catch (err) {
      console.error('Fetch failed:', err.message);
      return json(res, 502, cors, { ok: false, error: 'Битрикс недоступен' });
    }
  }

  // Статика: тот же сайт доступен и по адресу сервиса на Render
  const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const full = path.join(__dirname, path.normalize(file).replace(/^(\.\.[/\\])+/, ''));
  fs.readFile(full, (err, buf) => {
    if (err) return end(res, 404, {}, 'Not found');
    end(res, 200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' }, buf);
  });
});

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 100_000) { req.destroy(); reject(new Error('too large')); }
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

function json(res, status, headers, payload) {
  end(res, status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' }, JSON.stringify(payload));
}
function end(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body);
}

server.listen(PORT, () => console.log('Слушаю порт', PORT, '| ORIGIN:', ORIGIN, '| воронка:', CATEGORY_ID));
