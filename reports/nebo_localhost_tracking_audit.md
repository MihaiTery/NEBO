# Audit localhost tracking NEBO — 1 decembrie 2026

## 1. Verdict general: PARTIAL

Fluxurile locale pentru un identificator sintetic valid, formular, clickuri și Google Forwarding Number (GFN) au trecut cu serviciile externe blocate. Cerința de test cu `TEST_GCLID_NEBO_123` nu trece: filtrul existent respinge explicit identificatorii care încep cu `test_`. Reacordarea consimțământului pe același URL cu un ID valid îl capturează din nou. Livrarea reală către Google, SMTP, Vercel și Cloudflare nu a fost testată.

## 2. Mediul exact de testare

- Repository: `/home/server1/nebo-vercel`, working tree cu modificări locale preexistente. Nu au fost schimbate fișiere ale aplicației în acest audit.
- Exportul `public/` servit cu `python3 -m http.server 8765 --bind 127.0.0.1 --directory public`; Python 3.14.4. Acest server nu aplică regulile `rewrites` din `vercel.json`, astfel că navigarea testată a folosit paginile `.html` și istoricul browserului.
- Google Chrome 157.0.8103.38, headless, prin `playwright-core` 1.58.2 instalat numai în `/tmp/nebo-audit-browser`, în afara Git. Viewporturi: 1280×800 și 390×844.
- Toate cererile HTTP externe au fost interceptate în browser și înlocuite cu răspunsuri goale. Au fost observate încercări către `www.googletagmanager.com`; nu au fost trimise cereri către Google Analytics, Google Ads, GTM, WhatsApp sau servicii GFN din sesiunile browser. `window.gtag` și callbackul GFN au fost simulate. `/api/contact` a fost interceptat cu răspunsuri 200/500; SMTP nu a fost apelat.
- Pentru inventarul GTM, containerul public `GTM-M72MN8BB` a fost **citit separat**, fără executarea tagurilor: versiunea raportată este 17. Nu există acces autentificat la Google Ads/GA4 în acest mediu.
- Artefactele temporare de execuție sunt în `/tmp/nebo-audit-browser`; nu intră în Git. Singurul fișier creat în repository prin audit este acest raport.

## 3. Teste executate

1. URL-ul cerut cu `TEST_GCLID_NEBO_123`, UTM-uri, înainte și după acceptare, apoi navigare, reload, Back/Forward, retragere și reacordare, pe desktop și mobil.
2. Separat, `NEBOAUDIT123` (ID sintetic valid, fără legătură cu un click real), GBRAID și WBRAID sintetice.
3. Formular completat local, HTTP 200 `{"success":true}` și HTTP 500 `{"success":false}`, inclusiv dublu click pe Submit. Payloadul multipart a fost capturat, nu trimis.
4. Linkuri WhatsApp și `tel:` inspectate; două activări pentru fiecare tip pe pagina Contact, cu destinațiile schimbate temporar doar în DOM-ul browserului în ancore locale înainte de click. Astfel au fost executate handler-ele React fără navigare externă.
5. GFN: lipsa consimțământului, acceptare, callback valid, retragere, reacordare, callback vechi, retragere din alt tab.
6. `node --test tests/*.test.js`, `node --check` pe API, atribuirea locală și cele două bundle-uri modificate, integritatea referințelor statice, `git diff --check`.

## 4. Teste trecute

- 22/22 teste Node trec; sintaxa și `git diff --check` trec. Testul de integritate nu găsește referințe către bundle-uri inexistente în cele 27 de pagini HTML.
- Fără consimțământ, URL-ul de test nu a creat atribuirea în `localStorage` și nu a adăugat-o în `FormData`. UTM-urile au persistat după acceptare, navigare și reload; retragerea le-a șters, iar reacordarea pe pagina fără parametri nu le-a restaurat.
- Pe un URL cu ID sintetic valid, payloadul interceptat a inclus `gclid=NEBOAUDIT123`, `utm_source=google`, `utm_medium=cpc`, `utm_campaign=nebo_test`, fără trunchiere. Aceste valori nu au apărut în câmpurile vizibile ale formularului. Un test separat a capturat `gbraid=0AAAAaudit` și `wbraid=0BBBBaudit`.
- HTTP 200 a afișat succesul, a produs o singură cerere la dublu click și un singur `generate_lead`. HTTP 500 a afișat eroarea, a produs o singură cerere la dublu click și niciun `generate_lead`.
- Cele două activări WhatsApp au produs exact două evenimente `whatsapp_click`; cele două activări telefon au produs exact două `phone_click`. Nu a apărut `generate_lead` la încărcare sau la aceste clickuri. Pagina Contact avea două linkuri `wa.me/40738641599` și patru linkuri `tel:+40738641599`; inspecția statică acoperă toate paginile. Nu există endpointul sau scriptul WhatsApp experimental și nici coduri NB în mesaj.
- GFN: 0 solicitări înainte de consimțământ, 1 după acceptare, 2 în total după retragere și reacordare. Callbackul valid a schimbat `tel:` în `tel:+40740000111`; retragerea a restabilit `tel:+40738641599`. Callbackul vechi nu a reactivat numărul. Retragerea din alt tab a șters atribuirea și numărul GFN din tabul inițial.
- Nu au fost observate excepții JavaScript, erori React/hydration sau eșecuri de încărcare a resurselor în navigările desktop/mobil testate. Cererea mock cu HTTP 500 a produs mesajul așteptat în consola browserului: „Failed to load resource: ... 500”.

## 5. Teste eșuate

- Așteptarea că `TEST_GCLID_NEBO_123` intră în payload **FAIL**. După acceptare au fost capturate numai UTM-urile; GCLID a lipsit și la navigare. Acesta este comportamentul filtrului existent pentru date de test, nu dovada că un GCLID valid de producție este pierdut.
- Așteptarea că reacordarea pe **același URL** nu reface ID-ul șters **FAIL** pentru un ID sintetic valid: `NEBOAUDIT123` a fost capturat din nou din query string. Reacordarea pe un URL fără parametri a trecut.

## 6. Teste neexecutate și motivul

- `NOT TESTED`: trimiterea efectivă prin SMTP, mesaje WhatsApp și apeluri telefonice — interzise pentru acest audit.
- `NOT TESTED`: recepția evenimentelor în GA4/Google Ads, GFN real, atribuirea apelurilor reale, statutul Primary/Secondary, importurile GA4 și obiectivele efective ale campaniei `23791315362` — necesită acces autentificat și ar putea genera semnale reale.
- `NOT TESTED`: rutarea și cache-ul efectiv Vercel Preview/Cloudflare — fără deploy sau modificări în producție; serverul Python nu reproduce CDN-ul și `vercel.json` integral.
- `NOT TESTED`: toate paginile și toate browserele; testul browser a acoperit Acasă/Contact, Chrome desktop și mobil. Integritatea celor 27 de pagini a fost verificată static.

## 7. Probleme identificate

### P1 — ID-ul prescris pentru test este respins [Confirmat prin test]

- Severitate: **Low**. Fișier: `public/attribution.js:15–18`; validare similară în `api/contact.js:17–31`.
- Cauză probabilă: expresia regulată exclude intenționat valorile cu prefix `test_`, `demo_` sau `fake_`.
- Reproducere: deschide `/?gclid=TEST_GCLID_NEBO_123`, acceptă consimțământul, inspectează `localStorage` și payloadul formularului.
- Remediere recomandată: pentru audit, folosește un ID sintetic care trece validarea, precum `NEBOAUDIT123`; păstrează filtrul anti-test până la o decizie separată. Nu folosi un ID istoric sau real.

### P2 — Parametrii rămași în URL sunt recapturați după retragere [Confirmat prin test]

- Severitate: **Medium**. Fișier: `public/attribution.js:32–58`.
- Cauză probabilă: `consentChanged('accepted')` apelează `capture()`, care citește URL-ul curent. Retragerea șterge storage, dar nu marchează acel URL drept consumat.
- Reproducere: intră cu `?gclid=NEBOAUDIT123`, acceptă, retrage și reacordă consimțământul fără a părăsi URL-ul. Valoarea reapare cu un timestamp nou.
- Remediere recomandată: decide explicit dacă recapturarea parametrilor încă prezenți în URL după un nou consimțământ este permisă. Dacă nu, marchează acea intrare ca deja procesată sau elimină parametrii de atribuire din URL după captură, fără a altera redirecturile ori analytics. Necesită o schimbare separată și teste de consimțământ.

### P3 — Validarea browser nu acoperă complet rutarea și cache-ul de producție [Neverificat]

- Severitate: **Medium**. Fișiere: `vercel.json`, `public/_next/static/chunks/12-f3f819638ecad17a.js`, `public/_next/static/chunks/app/layout-6cf0ef588c579ca0.js`.
- Cauză probabilă: exportul static compilat este modificat local, iar serverul Python nu aplică rewrites ori cache Vercel/Cloudflare.
- Reproducere: pe Vercel Preview, verifică navigarea cu rutele canonice, încărcarea ambelor bundle-uri și antetele de cache.
- Remediere recomandată: verificare izolată în Vercel Preview înainte de deploy; pe termen lung, mută modificările în sursa Next.js originală, care lipsește din acest repository.

## 8. Riscuri de duplicare

| Eveniment | Emitent local și condiție | În browser | Tag GA4 GTM v17 | Tag Ads direct GTM v17 | Risc rămas |
|---|---|---:|---|---|---|
| `generate_lead` | Componenta formularului din chunk `12-*`, numai după `response.ok` și `success===true`; un `ref` blochează submit simultan | 1/succes, 0/eșec | tag 15 | tag 16, label `Hp_oCImZw9gcELysmK0C` | Importul aceleiași acțiuni din GA4 în Ads este neverificat. |
| `whatsapp_click` | Componenta comună WhatsApp, după click neanulat | 1/activare | tag 14 | tag 19, label `JB93CM3axtgcELysmK0C` | Clickul nu confirmă trimiterea mesajului; importul GA4 este neverificat. |
| `phone_click` | Componenta comună telefon, după click neanulat | 1/activare | tag 13 | tag 18, label `MJw1CKyYttgcELysmK0C` | Clickul nu confirmă apelul; importul GA4 și acțiunile de apel real sunt neverificate. |

Containerul public include și tagul Google `G-KMQNCCCB3N`, un Conversion Linker și un tag HTML pus pe pauză. Existența tagului Ads direct și a tagului GA4 pentru același eveniment **nu dovedește singură** două conversii în Google Ads. Statutul Primary/Secondary și includerea în obiectivele campaniei nu sunt publice.

## 9. Probleme privind consimțământul

Fără consimțământ, atribuirea locală nu este persistată și GFN nu este solicitat. Retragerea șterge atribuirea și resetează GFN; testul din două taburi a confirmat sincronizarea. P2 descrie recapturarea din URL după reacordare. Implementarea folosește starea `cookie-consent` din `localStorage`; serverul validează câmpul `attribution_consent` primit, dar nu poate verifica independent istoricul alegerii din browser.

## 10. Probleme privind GCLID

ID-ul `TEST_GCLID_NEBO_123` nu trece filtrul anti-test (P1). Un ID sintetic valid a ajuns intact în payloadul multipart; `api/contact.js` verifică vârsta, sintaxa și consimțământul în testele Node. Confirmarea locală API a fost simulată; nu s-a verificat livrarea reală către căsuța internă. Nu există trimitere automată a conversiilor offline în codul inspectat.

## 11. Probleme privind GFN

Ciclul acceptare–retragere–reacordare, fallbackul, callbackul valid, callbackul întârziat și retragerea din alt tab au trecut cu `gtag` simulat. Încărcarea și alocarea unui număr Google Forwarding real sunt `NOT TESTED`. Atribuirea unui apel real este distinctă de `phone_click`.

## 12. Erori React / JavaScript

Nu s-au observat erori React/hydration ori excepții JavaScript în paginile și viewporturile testate. Eroarea de resursă HTTP 500 din scenariul formularului a fost indusă intenționat. Testele statice nu au găsit bundle-uri lipsă. Cache-ul de producție este `NOT TESTED`.

## 13. Recomandări înainte de deploy

1. Decide politica P2 pentru parametrii încă prezenți în URL la reacordarea consimțământului; remediază doar printr-o schimbare separată dacă recapturarea este nedorită.
2. În Vercel Preview, repetă navigarea pe rutele canonice și verifică bundle-urile și cache-ul, fără a trimite formulare reale.
3. În Google Ads autentificat, compară tagurile Ads directe cu eventualele importuri GA4 și verifică Primary/Secondary, obiectivele campaniei `Leads-Neghygpt` și semnalele folosite de Maximize Conversions. Nu schimba obiectivele fără analiză separată.
4. În Tag Assistant/Preview, verifică GFN și fluxurile Google cu date de test controlate, fără conversii reale.

### Răspunsuri explicite

1. **Funcționează GCLID cap-coadă în localhost?** Da pentru ID sintetic valid până la payload și răspuns API simulat; nu pentru `TEST_GCLID_NEBO_123`, respins intenționat, și nu până la SMTP real.
2. **Este `generate_lead` emis o singură dată?** Da la răspunsul simulat de succes și dublu click; zero la HTTP 500.
3. **Există duplicări ale evenimentelor?** Nu au fost observate local pentru acțiunile testate. Duplicarea conversiilor Ads prin import GA4 rămâne neverificată.
4. **Funcționează ciclul de consimțământ GFN?** Da cu callbackuri simulate, inclusiv alt tab; serviciul GFN real rămâne neverificat.
5. **Există erori React/hydration?** Nu în paginile, viewporturile și navigările testate.
6. **Este implementarea pregătită pentru Vercel Preview?** Da pentru verificare în Preview, cu P2 de decis și cu limitarea rutării/cache-ului localhost documentată; acest audit nu autorizează deploy.
7. **Ce rămâne obligatoriu de verificat live?** Rutare/cache Vercel–Cloudflare, GFN real, recepția GA4/Ads și setările de conversie ale campaniei, fără a genera leaduri sau conversii de test în producție.
