# NEBO SAFETY

Exportul static final se află în `public/`. Configurația Vercel este în `vercel.json`, iar formularul folosește `api/contact.js`.

## Configurare Vercel

- Framework Preset: Other
- Root Directory: rădăcina repository-ului
- Build Command: gol (fără build)
- Output Directory: `public`
- Variabilă de mediu: `RESEND_API_KEY` (Production și Preview)
- Opțional: `CONTACT_FROM` pentru un expeditor verificat diferit de `NEBO SAFETY <website@nebo.ro>`
- Verificați domeniul `nebo.ro` pentru expeditorul `website@nebo.ro` în Resend înainte de testul formularului.

Nu schimbați înregistrările MX ale domeniului când mutați site-ul.
