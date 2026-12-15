# Családi GPS – telepítés

Előfeltétel: számítógép (Windows vagy Mac), rajta a Node.js 22 vagy újabb (nodejs.org). Minden alábbi szolgáltatásnak van ingyenes csomagja, kivéve az Apple fejlesztői fiókot.

## 1. Adatbázis (Supabase, ingyenes)

1. Regisztrálj a supabase.com oldalon, és hozz létre egy új projektet (régió: Frankfurt).
2. Bal menü **SQL Editor** → **New query** → másold be a `supabase/schema.sql` teljes tartalmát → **Run**.
   Várt eredmény: „Success. No rows returned”.
3. **Authentication → Sign In / Providers** → kapcsold be: **Allow anonymous sign-ins** → Save.
4. **Project Settings → API Keys**: másold ki a **Project URL**-t és a **Publishable key**-t.

## 2. Beállítások

1. A projekt mappájában másold le a `.env.example` fájlt `.env` néven.
2. Írd be a Supabase címet és kulcsot.
3. Csak Androidhoz: a console.cloud.google.com oldalon kapcsold be a **Maps SDK for Android**-ot, készíts API-kulcsot, és írd be a `GOOGLE_MAPS_ANDROID_KEY` sorba. (A mobilos térkép ingyenes, de a Google kéri egy bankkártya megadását.)

## 3. Az app elkészítése a telefonokra

Terminálban, a projekt mappájában:

```
npm install
npx eas-cli@latest login        # ingyenes expo.dev fiók kell
```

**Android (ingyenes, Play Áruház nélkül is):**

```
npx eas-cli@latest build --platform android --profile preview
```

A végén kapsz egy linket. Nyisd meg a gyerek és a saját telefonodon, töltsd le és telepítsd az APK-t (az Android rákérdez, hogy engedélyezed-e az ismeretlen forrásból telepítést: igen).

**iPhone (Apple Developer fiók kell, 99 USD/év):**

```
npx eas-cli@latest build --platform ios --profile production
npx eas-cli@latest submit --platform ios
```

Utána az App Store Connect → TestFlight alatt add hozzá a családtagok Apple ID-ját tesztelőként. Ők a TestFlight appból telepítik.

## 4. Használat

1. Szülő: **Új családot hozok létre** → kapsz egy 6 jegyű kódot.
2. Gyerek telefonján: **Van meghívókódom** → kód + név → **Gyerek**.
3. A gyerek bekapcsolja a **Helyzetem megosztása** kapcsolót, és a helyhozzáférésnél a **Mindig** lehetőséget választja.
   Várt eredmény: a gyerek telefonján megjelenik egy „Helymegosztás bekapcsolva” értesítés (Android) vagy kék jelzés (iPhone), a szülő térképén pedig a gyerek pontja.
4. Tag eltávolítása: szülőként tartsd lenyomva a nevét a listában.


## Figyelem

- A Supabase ingyenes projekt egy hét teljes inaktivitás után szünetel. Ha naponta van helymegosztás, ez nem fordul elő; ha mégis, a supabase.com-on egy gombbal visszakapcsolható.
- A Play Áruházba vagy a nyilvános App Store-ba feltöltés nem kell a családi használathoz. Ha mégis feltöltenéd, mindkét áruház külön indoklást kér a háttérben futó helymeghatározáshoz.
