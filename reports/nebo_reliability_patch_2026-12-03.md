# NEBO — Website Reliability Patch (local, 2026-12-03)

## Verdict

**GO pentru publicare conform aprobării condiționate, după validarea locală suplimentară.** Remedierile I-01 și I-02 trec testele cu traficul Google interceptat. Integrarea reală cu GTM și atribuirea finală Google rămân de confirmat de auditorul independent după publicare. Nu s-au modificat Ads, GA4, GTM, DNS, SMTP ori bundle-urile Next.js.

Ramura: `audit/nebo-reliability-20261203`; baza: `8101b9e04afe8c0df92bedc5ddab34613cf227b0`. Snapshot Git verificat al bazei: `/home/server1/rollbacks/nebo/nebo-before-reliability-8101b9e-20261203.bundle` (0600), cu manifest separat și SHA-256. Repository-ul conține exportul static și 34 de chunk-uri compilate, fără sursele originale Next.js corespunzătoare. Acesta blochează o corecție sigură în componentele React sau în mecanismul de încărcare Next.js.

## Cauze și dovezi

| Problemă | Constatare | Dovadă |
| --- | --- | --- |
| I-01 | Linkurile `tel:` și WhatsApp există în HTML, dar emiterea `phone_click` / `whatsapp_click` se face în `onClick` din chunk-urile React, după hidratare. | În baseline, cu chunk-uri întârziate 2,2 s, toate clickurile timpurii pe `/` și `/contact` au delta 0. După hidratare au delta 1. |
| I-01, risc de dublare | Un click din fereastra de hidratare poate fi reluat de React după ce fallback-ul l-a înregistrat. | Regresia existentă a obținut 2 evenimente per click. Urma instrumentată a arătat `emitIfMissing` urmat la 0,5 ms de `onClick` din `layout-6cf0ef588c579ca0.js`. Protecția pentru același click reduce numărul la 1. |
| I-02 | Eșecul unui chunk inițial poate lăsa HTML-ul fără interacțiunile React; la timeout poate apărea ecranul Next.js „Application error”. | Injectarea locală de 404, 500, `abort` și timeout pentru chunk-ul layout a blocat bannerul Cookie; la timeout a apărut eroarea React #423. În baseline nu exista recuperare. |
| I-02, cauza originală PSI | URL-ul și momentul exact al erorii PageSpeed nu sunt disponibile; cauza acelei apariții nu este demonstrabilă din acest repository. | Chunk-ul testat există și răspunde 200 în producția verificată. HTML și `attribution.js` au `Cache-Control: public, max-age=0, must-revalidate`; chunk-ul are `public, max-age=31536000, immutable`. Hashurile și header-ele sunt compatibile cu cache pentru asseturi versionate. Un cache intermediar sau o navigare peste deployment-uri rămâne ipoteză, nu fapt confirmat. |

## Remediere locală

`public/contact-resilience.js` este încărcat sincron în `<head>`, după `attribution.js`, pe toate cele 27 de pagini HTML. Un listener de captură recunoaște exclusiv linkurile `tel:` și `wa.me/40738641599`; după handlerul React, emite în `dataLayer` numai dacă evenimentul lipsește. O protecție limitată la cele două tipuri de eveniment ignoră reluarea aceluiași click de către React. Nu se amână și nu se anulează navigarea spre dialer sau WhatsApp. Nu se adaugă taguri, conversii sau apeluri către Google.

La eșecul unui chunk inițial, scriptul afișează un panou discret cu apel, WhatsApp, consimțământ și reîncărcare **numai la clickul utilizatorului**. Nu există reload automat. Panoul folosește numărul de bază `+40738641599` și acceptă un număr GFN valid numai prin puntea existentă. Retragerea consimțământului revine la numărul de bază și șterge atribuirea prin API-ul existent. Cele patru semnale Consent Mode V2 sunt actualizate. Pe pagina sănătoasă panoul nu apare.

`scripts/inject-contact-resilience.mjs` aplică inserarea determinist și verifică poziția. Nu s-au editat chunk-uri compilate. Codul pentru `generate_lead`, formular, GCLID, GBRAID, WBRAID, UTM, GFN și consimțământul normal a rămas neschimbat.

## Teste și izolare

Browser: Google Chrome headless prin Playwright, localhost cu server HTTP temporar. Toate cererile externe au fost interceptate și rezolvate local cu HTTP 204; `/api/contact` a fost simulat. Nu s-au trimis formulare, emailuri, mesaje, apeluri sau hituri Google reale. Interceptarea domeniului GTM a fost verificată înaintea scenariilor.

| Set | Rezultat | Conținut |
| --- | --- | --- |
| BEFORE, pe versiunea nemodificată | 3/10 PASS | I-01 a eșuat înainte de hidratare; 404/500/abort/timeout fără recuperare. Capturi: `/tmp/nebo-reliability-audit/before-*.png`. |
| BEFORE, reluare comparabilă | 3/14 PASS | Același runner ca AFTER, dar încărcarea noului script este blocată local pentru a simula comportamentul de bază. Rezultat: `/tmp/nebo-reliability-audit/before-replay.json`. |
| AFTER, teste noi | 14/14 PASS | Toate linkurile din cele 27 de pagini pe desktop și mobil lent; înainte/după hidratare pe `/` și `/contact`; 404/500/abort/timeout; un singur document load; consimțământ, atribuire, GFN, fallback și retry manual. Rezultat: `/tmp/nebo-reliability-audit/after-all-pages.json`. |
| Regresie Playwright existentă | 23/23 PASS | GCLID, GBRAID, WBRAID, UTM, acceptare/refuz/retragere, taburi, formular 200/500, `generate_lead`, telefon, WhatsApp, GFN, navigare Next.js și erori JavaScript. Rezultat: `/tmp/nebo-tracking-audit/reliability-guard-browser.json`. |
| Validare suplimentară înainte de deploy | 11/11 PASS | Două clickuri consecutive, alternare rapidă telefon/WhatsApp, reluare React, mock GTM cu `dataLayer.push` suprascris, evenimente nelegate păstrate, consimțământ, panou accesibil și script absent. Rezultat: `/tmp/nebo-reliability-predeploy.json`. Scriptul are 8.542 octeți, 2.876 gzip; mediana DCL în 7+7 rulări locale: 137,1 ms fără script vs. 135,0 ms cu script. |
| Node | 27/27 PASS | Include verificarea tuturor celor 27 HTML, a referințelor statice, a numerelor de contact și a integrității formularului. |
| Sintaxă și diff | PASS | `node --check` pentru scripturile noi; `scripts/inject-contact-resilience.mjs --check`; `git diff --check`. |
| Vizual | PASS | Capturile desktop 1365×900 și mobil 390×844 sunt identice pixel cu pixel între BEFORE și AFTER pe pagina sănătoasă. |

Timeout-ul local a fost simulat prin 1,2 s urmat de întreruperea cererii; pentru clickurile timpurii chunk-urile au fost întârziate cu 2,2 s. Aceste intervale sunt condiții de test, nu timpi măsurați în producție. Testele au verificat evenimentele din `dataLayer`, nu livrarea finală în Google.

## Fișiere și diff

- Nou: `public/contact-resilience.js`, `scripts/inject-contact-resilience.mjs`, `tests/reliability-browser.mjs`, `tests/reliability-predeploy.mjs`, acest raport.
- Modificat: `package.json` (comandă de test), `tests/tracking-integrity.test.js` (integritate HTML), 27 fișiere `public/**/*.html` (o singură referință de script în fiecare).
- Neatinse: `public/attribution.js`, `api/contact.js`, `vercel.json`, `public/_next/static/chunks/**`, configurațiile Google.

Diff-ul HTML este aceeași inserare pe fiecare pagină:

```diff
-<script src="/attribution.js"></script>
+<script src="/attribution.js"></script><script src="/contact-resilience.js"></script>
```

## Riscuri și limite

1. **Mediu extern neverificat:** în testele izolate GTM/GA4/Ads nu au încărcat codul extern. Scripturile Google au primit răspunsuri JavaScript locale valide; un mock GTM a suprascris `dataLayer.push` și a observat exact un eveniment per click. Wrapperul filtrează numai reluările `phone_click`/`whatsapp_click`. Claude trebuie să confirme ulterior comportamentul cu versiunea live GTM. Nu presupunem că `dataLayer` înseamnă conversie Ads confirmată.
2. **Lipsa surselor Next.js:** panoul asigură funcțiile de contact și consimțământ la eșec de chunk, dar nu repară hidratarea, formularul ori componentele aplicației. O soluție completă pentru orice ChunkLoadError necesită sursele originale și un build reproducibil.
3. **Cauza PSI neconfirmată:** nu se poate atribui eroarea unui cache sau unui deployment anume fără URL-ul chunk-ului eșuat și datele acelei sesiuni. Cache-ul actual nu a fost modificat.
4. **Scriptul nou trebuie să se încarce:** dacă și `contact-resilience.js` este indisponibil, comportamentul revine la baseline. HTML-ul îl referă corect pe toate paginile, iar `--check` este reproductibil.

## Rollback

Până la publicare, se poate reveni la baza din bundle-ul local sau la commitul `8101b9e` prin eliminarea exclusivă a scriptului nou și a referinței sale din cele 27 HTML. După un eventual commit și deployment, rollbackul recomandat este `git revert` al commitului patchului și redeploy din acel revert; nu se modifică DNS, GTM ori codul anterior. Bundle-ul și manifestul de rollback sunt păstrate în `/home/server1/rollbacks/nebo/` cu permisiuni restrictive.

## Verificări înainte de aprobare

Auditorul independent să confirme, fără conversii reale, un singur hit GA4/Ads per click înainte și după hidratare, funcția panoului cu GTM încărcat și absența erorilor în Chrome. Pentru investigația cauzei PSI sunt necesare URL-ul chunk-ului eșuat, răspunsul HTTP și momentul deploymentului.
