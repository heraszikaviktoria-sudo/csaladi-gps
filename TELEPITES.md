# Családi GPS – telepítés

**Felállás:** a gyerek telefonján (Android, pl. Redmi 12) fut a helymegosztó app, a szülő iPhone-ján pedig a szülői app a főképernyőről. Minden ingyenes.

**Előfeltétel:** egy számítógép (Windows vagy Mac), rajta a Node.js 22 vagy újabb (nodejs.org), és ez a mappa kicsomagolva.

## 1. Adatbázis (Supabase)

1. Regisztrálj a supabase.com oldalon, és hozz létre egy új projektet (régió: Frankfurt).
2. **SQL Editor** → **New query** → másold be a `supabase/schema.sql` teljes tartalmát → **Run**.
   Várt eredmény: „Success. No rows returned”.
3. **Authentication → Sign In / Providers** → kapcsold be: **Allow anonymous sign-ins** → **Save**.
4. **Project Settings → API Keys**: jegyezd fel a **Project URL**-t és a **Publishable key**-t.

## 2. Értesítések (érkezett, elindult)

1. A számítógépen, terminálban futtasd: `npx web-push generate-vapid-keys`
   Két kulcsot kapsz: Public Key és Private Key.
2. Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**.
   Név: `notify`. Tartalom: a `supabase/functions/notify/index.ts` teljes szövege → **Deploy**.
3. **Edge Functions → Secrets**: add hozzá a `VAPID_PUBLIC_KEY` és a `VAPID_PRIVATE_KEY` értéket az 1. lépésből.
4. **Database → Webhooks** (vagy **Integrations → Database Webhooks**) → **Create a new hook**:
   - Table: `place_events`, Events: **Insert**
   - Type: **Supabase Edge Functions**, function: `notify` → **Create**.

## 3. Szülői app az iPhone-ra

1. Nyisd meg a `web/config.js` fájlt egy szövegszerkesztőben, és írd be:
   - a Supabase URL-t és a Publishable key-t,
   - a `vapidPublicKey` helyére a Public Key-t.
2. Menj az app.netlify.com/drop oldalra (ingyenes regisztráció), és húzd rá a teljes `web` mappát.
   Kapsz egy címet, pl. `https://valami-nev.netlify.app`.
3. Az iPhone-on nyisd meg ezt a címet **Safariban** → **Megosztás** gomb → **Főképernyőhöz adás**.
4. Nyisd meg a főképernyőn megjelent **Családi GPS** ikont → **Új családot hozok létre**.
   Kapsz egy 6 jegyű meghívókódot (fent, a „Meghívás” gombon).
5. **Helyek** fül → **Értesítések bekapcsolása ezen a telefonon** → **Engedélyezés**.
6. **Helyek** fül → **+ Új hely** → koppints a térképen a helyre → írd be a nevét (Otthon, Iskola, Mama…).
   Helyenként kapcsolhatod az **Érkezéskor** és **Induláskor** értesítést, és állíthatod a kör méretét.

## 4. Helymegosztó app a gyerek telefonjára (Android)

1. A projekt mappájában másold le a `.env.example` fájlt `.env` néven, és írd bele a Supabase URL-t és kulcsot.
2. Terminálban, a projekt mappájában:
   ```
   npm install
   npx eas-cli@latest login
   npx eas-cli@latest build --platform android --profile preview
   ```
   Az expo.dev fiók ingyenes. A végén kapsz egy letöltési linket.
3. A gyerek telefonján nyisd meg a linket, töltsd le és telepítsd az APK-t (engedélyezd az ismeretlen forrásból telepítést).
4. Az appban: **Van meghívókódom** → kód, név → **Gyerek** → **Csatlakozás**.
5. Kapcsold be a **Helyzetem megosztása** kapcsolót:
   - helyhozzáférés: **Mindig engedélyezés** és **Pontos hely** bekapcsolva,
   - a felugró akkumulátor-ablakban: **Engedélyezés**.

### Redmi beállítások (különben a telefon leállíthatja a megosztást)

1. Az appban nyomd meg az **Automatikus indítás** gombot → kapcsold be a **Családi GPS**-t.
2. **Beállítások → Alkalmazások → Alkalmazások kezelése → Családi GPS → Akkumulátorkímélő** → **Nincs korlátozás**.
3. Nyisd meg a legutóbbi appok listáját, nyomd hosszan a Családi GPS-t → **lakat** ikon (zárolás).

Várt eredmény: a gyerek telefonján egy csendes „Családi GPS – Helymegosztás bekapcsolva” értesítés látszik (ezt az Android kötelezően kiírja, nem ad hangot), és pár másodpercen belül megjelenik a pontja az iPhone-on.

## Ha valami nem működik

- **Nincs térkép, csak üres háttér az iPhone-on:** ellenőrizd a `web/config.js` adatait, majd húzd újra a `web` mappát a Netlify oldalán (Deploys → drag and drop).
- **Nem jön értesítés:** az iPhone-on a főképernyőről megnyitott appban kell bekapcsolni (Safariban nem megy), és a Webhook-nak a `notify` függvényre kell mutatnia.
- **A gyerek pontja órák óta nem frissül:** a Redmi beállítások lépéseit kell újra ellenőrizni.
