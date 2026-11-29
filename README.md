# NEBO SAFETY

Exportul static final se află în `public/`. Configurația Vercel este în `vercel.json`, iar formularul folosește `api/contact.js`.

Proiect Vercel: `thebrandforge/nebo` · adresă temporară: https://nebo-alpha.vercel.app

## Configurare Vercel

- Framework Preset: Other
- Root Directory: rădăcina repository-ului
- Build Command: gol (fără build)
- Output Directory: `public`
- Variabilă secretă: `SMTP_PASSWORD`, parola căsuței `office@nebo.ro` sau o parolă de aplicație, în Production și Preview.
- Implicit: `SMTP_HOST=mail.nebo.ro`, `SMTP_PORT=465`, `SMTP_USER=office@nebo.ro`. Aceste variabile pot fi suprascrise dacă furnizorul indică alte valori.
- Opțional: `SMTP_FROM` pentru un expeditor acceptat de server.
- După adăugarea variabilelor în Vercel, redeploy și test de trimitere reală înainte de schimbarea DNS.

Nu schimbați înregistrările MX ale domeniului când mutați site-ul.
