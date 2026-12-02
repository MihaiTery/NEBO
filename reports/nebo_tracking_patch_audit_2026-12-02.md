# NEBO — audit și patch local de tracking, 2 decembrie 2026

## Verdict și domeniu

**GO pentru review în Vercel Preview; NO-GO pentru Production până la verificarea independentă.** Codul și testele au rămas exclusiv pe ramura locală `audit/nebo-tracking-patch-20261202`; nu există commit, push sau deploy. Nu au fost schimbate DNS, Cloudflare, GTM, GA4 ori Google Ads.

Repository-ul `nebo-vercel` era curat la `f3cdc33d3a898ed1e02dab2bbd179829c6cf7211`. HTML-ul, `attribution.js` și bundle-ul `layout-6cf0ef588c579ca0.js` de pe `https://nebo.ro` au fost HTTP 200, cu antet Vercel, și identice byte cu versiunea din `HEAD` înaintea patchului. Codul sursă original Next.js al componentelor și CSS-ului nu se află în repository sau în locațiile NEBO găsite pe server. `public/` este un export compilat. Nu am editat bundle-uri, componente, HTML ori CSS compilat. Snapshotul Git de dinainte este `/tmp/nebo-tracking-before-20261202.bundle` (permisiuni 0600).

Mediu: Node 22.22.1, Google Chrome 157.0.8103.38, Playwright 1.65.2, Lighthouse 13.6.0; site servit pe localhost din `public/` prin serverul de test Node sau prin serverul temporar de pe `127.0.0.1:8765`. Browserul Playwright a interceptat toate cererile externe și `/api/contact`; emailul a fost verificat prin funcția `sendMail` injectată, fără SMTP. Identificatorii folosiți au fost sintetici și nu corespund unor clickuri publicitare.

## P1 — identificatori de atribuire și formular

**Confirmat prin browser înainte de patch:** un vizitator nou intra cu GCLID și UTM, urma linkul Next.js „Politica Cookie” din banner, apoi accepta. `attribution.js` citea numai URL-ul curent, deja fără parametri, iar payloadul formularului nu mai primea GCLID/UTM. Reîncărcarea *aceleiași adrese cu GCLID încă în URL* înainte de acceptare a trecut deja înainte de patch; afirmația că orice reload pierde ID-ul este prea generală. Redirecturile publice `/contact.html` și `/servicii/ssm-bucuresti.html` au păstrat query string-ul în `Location` la răspunsul 308 (HEAD, fără execuție JavaScript).

**Modificare:** `public/attribution.js` păstrează în memoria paginii valorile valide din URL, cel mult 30 de minute, până la prima alegere. Nu le scrie în cookie, `localStorage` ori `sessionStorage` înainte de acceptare. După acceptare folosește politica existentă de 30 de zile, cu timestampul intrării pentru datele păstrate în memorie. Refuzul sau retragerea șterge atât memoria temporară, cât și atribuirea persistentă. În același document, reacordarea consimțământului nu recapturează ID-ul vechi rămas în URL; recapturarea exista în codul inițial și a fost confirmată separat prin test VM. Valorile invalide și cele de test continuă să fie respinse.

**Confirmat după patch:** GCLID, GBRAID, WBRAID și UTM valide intră în payloadul multipart numai după consimțământ; navigarea Next.js înainte de acceptare nu le pierde; refuzul/retragerea le elimină. `api/contact.js` verifică vârsta, sintaxa și câmpul de consimțământ din payload. Un mock `sendMail` a confirmat prezența GCLID/GBRAID/WBRAID/UTM în secțiunea tehnică a emailului intern. Nu a fost trimis email real. Serverul nu poate verifica independent istoricul consimțământului din browser doar din câmpul transmis de client; aceasta este limita mecanismului existent.

**Limită legitimă:** dacă vizitatorul face o navigare completă spre alt URL fără parametri sau reîncarcă pagina *după* ce URL-ul a pierdut parametrii, înainte de acceptare, memoria JS dispare. Fără o stocare înainte de consimțământ sau fără propagarea identificatorului în URL nu există date din care acesta să fie recuperat. De asemenea, după un reload complet pe URL-ul original, codul nu poate distinge sigur un ID vechi rămas în URL de un nou click fără un marker persistent; refuzul este respectat cât timp documentul rămâne deschis. Patchul repară atribuirea **internă a formularului** pentru navigarea SPA, nu dovedește atribuirea finală în Google Ads.

## P2 — consimțământ

**Infirmat parțial prin browser:** butonul existent „Cookie” este vizibil și funcționează pe desktop și pe mobil. Acceptarea, refuzul și retragerea în același tab actualizează cele patru semnale Consent Mode V2 (`ad_storage`, `analytics_storage`, `ad_user_data`, `ad_personalization`). Nu a fost creat un alt buton.

**Confirmat înainte de patch:** acceptarea în primul tab lăsa al doilea tab pe `data-analytics-consent=denied` și cu bannerul inițial. Scriptul de atribuire ștergea datele la retragerea din alt tab, dar nu sincroniza toate semnalele și interfața. **După patch**, listenerul `storage` actualizează cele patru semnale, starea din DOM, datele de atribuire și mecanismul GFN. Pentru un tab care are încă bannerul primei vizite, face un reload local ca să afișeze butonul „Cookie” deja existent în componenta compilată. Testul cu două taburi a trecut pentru acceptare și retragere. Un asemenea reload poate genera o vizualizare de pagină nouă în tabul secundar; este un risc de măsurare distinct de emiterea dublă în aceeași încărcare. O sincronizare React fără reload cere sursele originale ale componentelor.

## P3 — hituri Ads și GFN

**Confirmat prin inspecție statică și browser cu servicii blocate:** fiecare dintre cele 27 de pagini HTML conține o singură configurare GA4 `G-KMQNCCCB3N`, un singur loader GTM și puntea GFN. Codul cere o singură configurare `AW-631641660/_of3CLSAl8EdELysmK0C` după acceptare. În lipsa consimțământului nu cere GFN; fallbackul telefonic este `+40738641599`. Callbackul GFN simulat schimbă numărul și retragerea restaurează fallbackul. Fallbackul Google tag menține `dataLayer` când încărcarea scriptului eșuează. Nu am eliminat niciun apel `gtag config`, deoarece nu am demonstrat redundanță.

În primele runde Lighthouse, blocarea externă prin regula DNS Chrome a fost **ineficientă**. Cele cinci încărcări locale neizolate au încărcat scripturile Google și au emis, conform jurnalului Lighthouse, numai cereri cu `en=page_view`: câte una GA4 și două `ccm/collect` Ads pe încărcare. Nu s-au observat cereri de conversie, submit, click telefonic ori WhatsApp în acele runde. Am oprit rulările și am folosit ulterior un proxy local care a respins conexiunile externe înainte de a repeta testele. Acest incident încalcă intenția inițială de izolare a traficului de page view și trebuie cunoscut de auditor. Nu a fost folosit un API Google autentificat.

Cele două cereri Ads de tip page view **nu dovedesc conversii duplicate**. Ele au apărut și pe un profil proaspăt, în timp ce testele locale arată că GFN nu e cerut fără consimțământ; ipoteza că GFN este singura cauză nu este susținută. Originea exactă a fiecărei cereri (Google tag sau tag din GTM v17), necesitatea lor și eventualele efecte în obiectivele Ads cer verificarea auditorului în mediul Google. Niciun tag sau obiectiv extern nu a fost modificat.

## P4 — date trimise de website

**Confirmat prin Playwright cu date fictive:** formularul HTTP 200 cu `{"success":true}` emite un singur `generate_lead`; HTTP 500 nu emite niciunul. Două submituri cât prima cerere este în curs produc un singur POST și un singur eveniment. Clickurile telefon și WhatsApp emit câte un eveniment local, fără navigare externă efectivă. Numele, emailul și telefonul fictive au fost prezente numai în POST-ul către `/api/contact`, nu în URL ori în `dataLayer`; nu au fost observate în logurile JavaScript. Nu există un obiect `user_data` cu PII pus explicit în `dataLayer` de codul inspectat. Numele `ad_user_data` din Consent Mode este o stare de permisiune, nu datele clientului.

Colectarea automată Enhanced Conversions este configurată în afara website-ului și **nu poate fi validată complet** cu scripturile Google blocate. Browserul local nu a trimis PII către GA4; aceasta nu este o garanție pentru comportamentul tagurilor Google live. Nu am adăugat colectare de date.

## P5 — Lighthouse, accesibilitate și SEO

Trei runde comparabile pentru fiecare viewport, cu profil nou, banner de consimțământ vizibil și proxy extern verificat:

| Mediu | Performance | Accessibility | Best Practices | SEO |
|---|---:|---:|---:|---:|
| Desktop, rundele 1/2/3 | 98 / 98 / 98 | 96 / 96 / 96 | 96 / 96 / 96 | 100 / 100 / 100 |
| Mobil, rundele 1/2/3 | 100 / 100 / 100 | 93 / 93 / 93 | 96 / 96 / 96 | 100 / 100 / 100 |

**Nu s-a reprodus** scorul extern desktop Accessibility 54 sau SEO 82. Aceste măsurători nu identifică singure cauza diferenței PageSpeed; variațiile de rețea, consimțământ și configurație de test sunt explicații posibile, neverificate. Lighthouse local a confirmat 20 de elemente desktop și 18 mobile cu contrast insuficient; pe mobil, un `summary` din FAQ are țintă tactilă prea mică. Metadatele SEO, canonical și `robots` au trecut. Best Practices 96 provine din cele două erori de încărcare a scripturilor Google **blocate intenționat** de proxy, nu dintr-o eroare JavaScript a aplicației. Nu am modificat designul sau CSS-ul compilat. Capturile Playwright desktop și mobil înainte/după patch sunt identice la nivel de pixel.

## Rezultate, fișiere și rollback

- Teste Node: **27/27 PASS** (`npm test`), incluzând validarea serverului și emailul cu SMTP simulat.
- Playwright: **15/17 PASS înainte**, **17/17 pe aceleași scenarii după**, **23/23 PASS în suita finală extinsă** (`npm run test:browser -- --phase=release-check`). Cererile externe și POST-ul real au fost interceptate.
- JavaScript syntax și `git diff --check`: PASS. Testul existent verifică referințele statice ale celor 27 de pagini. Erorile de consolă observate au fost numai cele induse în scenariile HTTP 500 și loader Google blocat. Nu au fost observate erori React/hydration.
- Fișiere schimbate: `public/attribution.js`, `tests/attribution.test.js`, `tests/browser-tracking.mjs`, `package.json`, `package-lock.json`, acest raport. `api/contact.js`, bundle-urile Next.js și HTML-ul nu au fost modificate.
- Diff review: `/tmp/nebo-tracking-patch-20261202.diff` (0600). Rezultatele JSON, capturile și rapoartele Lighthouse rămân în `/tmp/nebo-tracking-audit/`, în afara Git.
- Rollback verificat prin `git apply --reverse --check /tmp/nebo-tracking-patch-20261202.diff`. Dacă se decide renunțarea la patch, din ramura de audit se poate rula `git apply --reverse /tmp/nebo-tracking-patch-20261202.diff`; raportul poate fi păstrat ca dovadă. Snapshotul Git complet este `/tmp/nebo-tracking-before-20261202.bundle`.

## Riscuri și pașii înainte de Production

1. **High — surse originale lipsă:** sincronizarea bannerului într-un tab cu prima vizită necesită reload. Obțineți sursele Next.js potrivite exact exportului actual înainte de orice refactorizare React sau remediere a contrastului.
2. **Medium — limită de atribuire fără consimțământ:** după navigare completă care elimină query string-ul, identificatorii nu pot fi recuperați legitim. Nu introduceți stocare persistentă înainte de consimțământ pentru a acoperi artificial cazul.
3. **Medium — Google Ads neverificat:** auditorul să identifice cele două pinguri Ads de page view, să distingă remarketingul de GFN și să verifice că nu există conversii duplicate sau PII transmis de colectarea automată. Nu schimbați obiectivele Ads pe baza acestui audit local.
4. **Medium — accesibilitate existentă:** contrastul și ținta tactilă FAQ necesită sursele originale și o intervenție separată, justificată prin accesibilitate, nu prin scor.
5. **Low — tab secundar la prima alegere:** reloadul de sincronizare poate crea încă un page view; verificați această situație în Vercel Preview cu tagurile live înainte de Production.

Recomandare: publicați întâi **numai în Vercel Preview după aprobare**, apoi auditorul independent să repete scenariile P1–P4 și să inspecteze hiturile Google reale fără a genera leaduri de test. Production rămâne **NO-GO** până la reviewul acestor limite și la verificarea live a consimțământului și a absenței conversiilor duplicate.
