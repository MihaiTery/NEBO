# NEBO SAFETY

Exportul static final se află în `public/`. Configurația Vercel este în `vercel.json`, iar formularul folosește `api/contact.js`.

Proiect Vercel: `thebrandforge/nebo` · adresă temporară: https://nebo-alpha.vercel.app

## Configurare Vercel

- Framework Preset: Other
- Root Directory: rădăcina repository-ului
- Build Command: gol (fără build)
- Output Directory: `public`
- Variabile de mediu obligatorii: `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` (secret), în Production și Preview.
- `SMTP_PORT` este implicit `465` (TLS); pentru STARTTLS se poate folosi `587`.
- Opțional: `SMTP_FROM` pentru un expeditor acceptat de server și `CONTACT_TO` pentru alt destinatar; implicit destinația este `office@nebo.ro`.
- Dacă se folosește Gmail existent: `SMTP_HOST=smtp.gmail.com`, `SMTP_USER=alexandrunegoitassm@gmail.com`, `SMTP_PASSWORD` = parolă de aplicație Google; expeditorul va fi adresa Gmail.
- După adăugarea variabilelor în Vercel, redeploy și test de trimitere reală înainte de schimbarea DNS.

Nu schimbați înregistrările MX ale domeniului când mutați site-ul.
