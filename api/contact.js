import nodemailer from 'nodemailer';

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
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASSWORD) {
    console.error('SMTP_HOST, SMTP_USER or SMTP_PASSWORD is missing');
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
  const smtpHost = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 465);
  const user = process.env.SMTP_USER;
  if (![465, 587].includes(port)) {
    console.error('Unsupported SMTP_PORT');
    return reply(false, 'Configurare email invalidă.', 500);
  }
  try {
    const transport = nodemailer.createTransport({
      host: smtpHost, port, secure: port === 465, requireTLS: port === 587,
      auth: { user, pass: process.env.SMTP_PASSWORD },
      tls: { servername: smtpHost },
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    });
    await transport.sendMail({
      from: process.env.SMTP_FROM || `NEBO SAFETY <${user}>`,
      to: process.env.CONTACT_TO || 'office@nebo.ro', replyTo: fields.email,
      subject: 'Solicitare nouă de pe nebo.ro', text: lines.join('\n'),
    });
    return reply(true);
  } catch (error) {
    console.error('SMTP send failed:', error);
    return reply(false, 'Trimitere email eșuată. Te rugăm să ne contactezi telefonic.', 502);
  }
}
