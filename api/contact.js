const reply = (success, message, status = 200) =>
  Response.json(message ? { success, message } : { success }, { status });

const clean = (value, max) => String(value ?? '')
  .replace(/<[^>]*>/g, '')
  .replace(/[\x00-\x1f\x7f]/g, '')
  .trim()
  .slice(0, max);

export async function POST(request) {
  const origin = request.headers.get('origin');
  const host = new URL(request.url).host;
  if (origin && origin !== `https://${host}`) {
    return reply(false, 'Solicitarea nu poate fi procesată din această sursă.', 403);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return reply(false, 'Datele trimise nu au putut fi procesate.', 400);
  }
  if (clean(form.get('company_website'), 200)) return reply(false, 'Solicitarea nu a putut fi trimisă.', 400);

  const fields = Object.fromEntries([
    ['name', 120], ['company', 160], ['phone', 60], ['email', 180],
    ['employees', 20], ['workplaces', 20], ['activity', 240],
    ['requested_services', 80], ['message', 3000],
  ].map(([key, max]) => [key, clean(form.get(key), max)]));
  const missing = [['name', 'nume'], ['phone', 'telefon'], ['email', 'email'], ['message', 'mesaj']]
    .filter(([key]) => !fields[key]).map(([, label]) => label);
  if (missing.length) return reply(false, `Câmpuri obligatorii lipsă: ${missing.join(', ')}.`, 422);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) return reply(false, 'Email invalid.', 422);
  if (!['true', 'on', '1'].includes(String(form.get('gdprConsent') ?? '').toLowerCase())) {
    return reply(false, 'Consimțământ GDPR lipsă.', 422);
  }
  if (!process.env.RESEND_API_KEY) {
    console.error('RESEND_API_KEY is missing');
    return reply(false, 'Trimitere email indisponibilă momentan.', 500);
  }

  const lines = [
    'Solicitare nouă de pe nebo.ro', '',
    `Nume: ${fields.name}`, `Companie: ${fields.company || '-'}`,
    `Telefon: ${fields.phone}`, `Email: ${fields.email}`,
    `Număr de angajați: ${fields.employees || '-'}`,
    `Număr de puncte de lucru: ${fields.workplaces || '-'}`,
    `Activitatea firmei: ${fields.activity || '-'}`,
    `Servicii solicitate: ${fields.requested_services || '-'}`,
    '', 'Mesaj:', fields.message, '', `Data solicitării: ${new Date().toISOString()}`,
  ];
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.CONTACT_FROM || 'NEBO SAFETY <website@nebo.ro>', to: ['office@nebo.ro'],
        reply_to: fields.email, subject: 'Solicitare nouă de pe nebo.ro',
        text: lines.join('\n'),
      }),
    });
    if (!response.ok) {
      console.error('Email provider rejected request:', response.status);
      return reply(false, 'Trimitere email eșuată. Te rugăm să ne contactezi telefonic.', 502);
    }
    return reply(true);
  } catch (error) {
    console.error('Email provider unavailable:', error);
    return reply(false, 'Trimitere email eșuată. Te rugăm să ne contactezi telefonic.', 502);
  }
}
