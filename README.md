# Yomu – selbst gehosteter Manga-Reader

![Yomu auf dem Handy](docs/screenshot.png)

Yomu ist eine moderne Web-App zum Lesen von Manga, inspiriert von Tachimanga. Die eigentliche Arbeit
übernimmt **[Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server)**: Er führt die originalen
**Tachiyomi-/Mihon-Erweiterungen** aus. Yomu ist die Oberfläche darüber, optimiert für Handy, Tablet
und Desktop, installierbar als App auf dem Homescreen.

```
Browser (Yomu PWA) ──▶ Yomu-Server (Node, Port 8080) ──▶ Suwayomi-Server (intern, Port 4567) ──▶ Manga-Quellen
                       · liefert die Oberfläche aus       · lädt Erweiterungen aus deinem Repo
                       · optionaler Passwortschutz        · Bibliothek, Fortschritt, Updates
                       · leitet nur API + Bilder weiter
```

## Funktionen

- **Bibliothek** mit „Continue reading“, Filtern (Unread / Started / Kategorien), Suche und Sortierung
- **Updates**: neue Kapitel nach Tag gruppiert, „Check now“ mit Fortschrittsanzeige, automatische Prüfung im Hintergrund
- **Verlauf** mit Weiterlesen per Tipp
- **Browse**: Quellen nach Sprache gruppiert, Popular / Latest / Suche mit Endlos-Scrollen, globale Suche über alle Quellen
- **Erweiterungen**: installieren, aktualisieren, entfernen, Sprachfilter
- **Repositories**: Tachiyomi-Repo per GitHub-URL oder `index.min.json` hinzufügen
- **Reader**: unendliches vertikales Scrollen, das nächste Kapitel wird nahtlos angehängt.
  Fortschritt wird laufend gespeichert, Kapitel werden automatisch als gelesen markiert,
  Seitenbreite und Seitenabstand sind einstellbar.
- Synchronisiert über alle Geräte, weil alles auf dem Server gespeichert wird

## Installation (Docker)

Voraussetzung: Docker mit Compose (z. B. auf NAS, Heimserver oder VPS).

```bash
git clone <dein-repo> yomu && cd yomu
cp .env.example .env      # Passwort usw. eintragen
docker compose up -d --build
```

Danach `http://<server-ip>:8080` öffnen. Beim ersten Start braucht Suwayomi etwa eine Minute.

### Repository mit Quellen hinterlegen

1. In Yomu **More → Repositories** öffnen.
2. Die URL deines Erweiterungs-Repos einfügen, z. B. `https://github.com/<owner>/<repo>`.
   Yomu macht daraus automatisch `https://raw.githubusercontent.com/<owner>/<repo>/repo/index.min.json`.
   Du kannst auch direkt eine `index.min.json`-URL angeben, oder für einen anderen Branch
   `https://github.com/<owner>/<repo>/tree/<branch>`.
3. Unter **Browse → Extensions** die gewünschten Erweiterungen installieren. Sie erscheinen dann unter **Sources**.

Alternativ kannst du die Repos fest in der `.env` setzen (`EXTENSION_REPOS=[...]`). Diese Liste ersetzt
dann bei jedem Neustart die in der App gepflegte Liste.

> **Sicherheit:** Erweiterungen sind ausführbarer Code und laufen auf deinem Server. Füge nur
> Repositories hinzu, denen du vertraust. Welche Quellen du nutzt und ob das rechtlich in Ordnung ist,
> liegt in deiner Verantwortung.

### Eigene Dateien lesen (Local source)

Ordner mit Bildern oder `.cbz`-Dateien nach `data/suwayomi/local/<Titel>/<Kapitel>/` legen. Sie erscheinen
unter **Browse → Local source**.

## Konfiguration (`.env`)

| Variable | Bedeutung |
|---|---|
| `PORT` | Port, auf dem Yomu erreichbar ist (Standard 8080) |
| `APP_PASSWORD` | Passwort für die App. **Unbedingt setzen**, wenn sie aus dem Internet erreichbar ist |
| `SESSION_SECRET` | Zufälliger Schlüssel, damit Logins Neustarts überleben (`openssl rand -hex 32`) |
| `COOKIE_SECURE`, `TRUST_PROXY` | Beide auf `true`, wenn Yomu hinter einem HTTPS-Reverse-Proxy läuft |
| `EXTENSION_REPOS` | Optional: feste Repo-Liste als JSON-Array |
| `UPDATE_INTERVAL` | Automatische Update-Prüfung in Stunden (`0` = aus) |

Seiten, die durch Cloudflare geschützt sind, brauchen eventuell FlareSolverr. Ein auskommentierter
Service dafür steht in der `docker-compose.yml`.

## Entwicklung ohne Docker

```bash
# Suwayomi separat starten (Jar von den GitHub-Releases, Java 21):
java -jar Suwayomi-Server-<version>.jar

npm install
SUWAYOMI_URL=http://localhost:4567 npm run dev
```

Das Frontend ist reines JavaScript mit ES-Modulen, es gibt keinen Build-Schritt. Struktur:

```
server/index.js        Express: statische Dateien, Login, Proxy zu Suwayomi (/api/graphql, GET /api/v1/*)
public/css/app.css     Design-System (Tokens, Komponenten, Reader)
public/js/api.js       GraphQL-Client für Suwayomi
public/js/router.js    Hash-Router mit Scroll-Wiederherstellung
public/js/views/*.js   Library, Updates, History, Browse, Source, Manga, Reader, More
```

## Design

Das Design-System wurde mit dem Skill *UI UX Pro Max* erarbeitet:

- dunkle OLED-Basis, Leisten aus Milchglas, Akzentfarbe Zinnober
- Schriften Outfit (Überschriften) und Inter (Text), lokal eingebunden, ohne externe Requests
- Touch-Ziele mindestens 44 px, sichtbare Fokusrahmen, `prefers-reduced-motion` wird beachtet
- Safe Areas für iPhones mit Notch werden berücksichtigt
