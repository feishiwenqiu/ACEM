# ACEM

[English](README.md) | [简体中文](README.zh-CN.md) | **Deutsch** | [Français](README.fr.md) | [Русский](README.ru.md)

**Gib deiner KI die Fähigkeit, dir den passenden emotionalen Mehrwert zu geben.**

ACEM geht über emotionale Begleitung hinaus. Ziel ist ein **intelligenter Terminal-Assistent mit Gesicht und Stimme**: eine KI als personifizierte Figur im Anime-Stil („Moe“) mit Live2D-Animation und Sprache, mit der du chatten kannst, die für dich arbeitet und mit der du später wie bei einem Telefonanruf sprechen kannst.

Aktuell ist diese Figur „Claude Lady“ (Claude 大小姐), eine originale fiktive Persona auf deinem Desktop.

> Frühe Entwicklungsphase. Der Branch `main` enthält nur diese Einführung; der Code liegt in den Branches unten. Punkte der Roadmap sind Ziele, keine fertigen Funktionen.

## Vision

- **Emotionaler Mehrwert**: eine Begleiterin mit stabiler Persönlichkeit, die auf dich reagiert und mit eigener Stimme spricht.
- **Intelligenter Terminal-Assistent**: dieselbe Figur dient als Oberfläche eines KI-Agenten für deinen Rechner und dein Terminal.
- **Eine Figur statt eines Chatfensters**: eine personifizierte KI-Figur mit Live2D-Animation, lippensynchroner lokaler Sprache und Mimik.
- **Telefonmodus**: per Sprache mit ihr reden wie bei einem Anruf, statt zu tippen.

## Was heute funktioniert

- **Desktop-Figur**: transparentes, rahmenloses Fenster, das immer im Vordergrund bleibt; transparente Bereiche lassen Mausklicks durch; ihr Blick folgt deiner Maus; feste Sprüche bei Klick und im Leerlauf.
- **Chat**: Antworten kommen von Claude (lokales Claude Code oder dein eigener Anthropic-API-Schlüssel), in der Rolle der Figur, satzweise gestreamt. In diesem Modus hat sie keine Werkzeuge und kann deine Dateien nicht anfassen.
- **Sprache**: Antworten werden lokal mit Fun-CosyVoice3 synthetisiert und vorgelesen; die Mundbewegung folgt der Lautstärke. Es ist kein zusätzlicher Sprach-API-Schlüssel nötig.
- **Aussehen**: Live2D-Modelle (Cubism 4/5) werden unterstützt; ohne Modell erscheint eine eingebaute Platzhalterfigur. Skelettanimation mit Ebenen (Spine) wird erprobt.
- **QQ-Sprachnachrichten (experimentell)**: Das Sprachmodul kann Sprachnachrichten an eine Whitelist-QQ-Gruppe senden, aber nur nach deiner persönlichen Bestätigung in einem lokalen Fenster. Gruppennachrichten gelten als Daten, nie als Anweisungen.

## Roadmap (geplant, noch nicht umgesetzt)

- [ ] Terminal-/Computer-Assistent mit ausdrücklicher Freigabe für alles, was Dateien berührt oder Befehle ausführt.
- [ ] Sprachgespräch wie am Telefon (Spracheingabe, Sprachausgabe, unterbrechbar).
- [ ] Eine hochwertigere Figur mit Ebenen und Skelettanimation sowie reichhaltigerer Mimik.
- [ ] Weitere Sprachen für Oberfläche und Persona.

## Aufbau des Repositories

| Verzeichnis | Inhalt |
|---|---|
| `desktop/` | Desktop-App mit Electron und TypeScript: Figurenfenster, Chat, Einstellungen, Tray und Hotkeys |
| `claude-lady/` | Python-Sprachmodul: lokales CosyVoice3-TTS, MCP-Server (nutzbar in Claude Desktop), QQ-Sprachbrücke und der lokale Brückendienst der Desktop-App |

Die Desktop-App erreicht das Sprachmodul nur über `claude_lady.bridge`: nur Loopback, bei jedem Start zufälliger Port und Token, kein QQ-Versand nach außen.

```
Desktop-App (Electron)
 ├─ Chat: lokales Claude Code oder Anthropic-API  ->  {emotion, reply}, satzweise gestreamt
 └─ Brücke ──> claude_lady.bridge (127.0.0.1 + Token) ──> lokales CosyVoice3 ──> WAV
Renderer: Live2D / Platzhalter + lautstärkegesteuerte Lippensynchronisation + Sprechblasen und Verlauf
```

## Branches

| Branch | Inhalt | Status |
|---|---|---|
| [`main`](https://github.com/feishiwenqiu/ACEM/tree/main) | Einführung und Lizenz | — |
| [`InitialAudio`](https://github.com/feishiwenqiu/ACEM/tree/InitialAudio) | Erstes Sprachmodul `claude-lady/` (Tag `initial-audio-v0.1`) | Eingefrorener Stand, keine neuen Commits |
| [`DesktopApp`](https://github.com/feishiwenqiu/ACEM/tree/DesktopApp) | Desktop-App `desktop/` samt Sprachbrücke | In Entwicklung |

Zum Ausführen oder Mitentwickeln wechsle zu [`DesktopApp`](https://github.com/feishiwenqiu/ACEM/tree/DesktopApp) und folge `desktop/README.md` und `claude-lady/README.md`.

## Voraussetzungen

- Windows 11; Node 24 oder neuer (Desktop-App); Python 3.12 und `uv` (Sprachmodul).
- Die lokale Sprachsynthese läuft mit einer AMD-GPU (ROCm) oder nur auf der CPU.
- Für den Chat: ein angemeldetes Claude Code auf diesem Rechner oder dein eigener Anthropic-API-Schlüssel.

## Datenschutz und Sicherheit

- Die Sprachsynthese läuft vollständig auf deinem Rechner.
- Beim Chatten werden deine Eingaben und die letzten Gesprächsrunden an Anthropic gesendet, um die Antwort zu erzeugen. Der Verlauf liegt lokal und lässt sich jederzeit löschen.
- Der API-Schlüssel wird mit dem Anmeldedatenspeicher des Systems verschlüsselt und gelangt weder in den Renderer noch in das Repository.
- Modelle, virtuelle Umgebungen, erzeugte Audiodateien, lokale Konfiguration und die Live2D-Laufzeit liegen nicht im Repository; erstelle oder lade sie lokal.

## Drittkomponenten und Lizenz

- Der Code in diesem Repository steht unter der [Apache License 2.0](LICENSE).
- Für die Sprache wird [Fun-CosyVoice3](https://github.com/FunAudioLLM/CosyVoice) verwendet. Kommerzielle Komponenten wie Live2D Cubism Core und Modelle oder Spine unterliegen eigenen Lizenzen; beschaffe sie selbst und beachte die Bedingungen.
- Die aktuelle Stimme ist ein vorläufiges Timbre und keine offizielle Anthropic-Stimme. „Claude Lady“ ist eine originale fiktive Figur dieses Projekts und steht in keiner Verbindung zu Anthropic.
