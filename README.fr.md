# ACEM

[English](README.md) | [简体中文](README.zh-CN.md) | [Deutsch](README.de.md) | **Français** | [Русский](README.ru.md)

**Permettez à votre IA de vous apporter la valeur émotionnelle qui vous correspond.**

ACEM va au-delà de la compagnie émotionnelle. L'objectif est un **assistant de terminal intelligent doté d'un visage et d'une voix** : une IA incarnée par un personnage personnifié de style anime (« moe »), avec animation Live2D et synthèse vocale, avec qui l'on discute, que l'on met au travail et, à terme, à qui l'on parle comme lors d'un appel téléphonique.

Pour l'instant, ce personnage est « Claude Lady » (Claude 大小姐), une persona fictive originale qui vit sur votre bureau.

> Développement à un stade précoce. La branche `main` ne contient que cette présentation ; le code se trouve dans les branches ci-dessous. Les éléments de la feuille de route sont des objectifs, pas des fonctionnalités livrées.

## Vision

- **Valeur émotionnelle** : une compagne à la personnalité stable, qui réagit à vous et parle avec sa propre voix.
- **Assistant de terminal intelligent** : le même personnage sert d'interface à un agent IA pour votre ordinateur et votre terminal.
- **Un personnage, pas une simple fenêtre de chat** : un personnage d'IA personnifié, avec animation Live2D, voix locale synchronisée sur les lèvres et expressions.
- **Mode appel téléphonique** : lui parler à voix haute, comme lors d'un appel, au lieu de taper.

## Ce qui fonctionne aujourd'hui

- **Personnage de bureau** : fenêtre transparente, sans bordure, toujours au premier plan ; les zones transparentes laissent passer la souris ; son regard suit votre souris ; répliques fixes au clic et en veille.
- **Chat** : les réponses sont générées par Claude (Claude Code local ou votre propre clé API Anthropic), dans le rôle du personnage, diffusées phrase par phrase. Dans ce mode, elle n'a aucun outil et ne peut pas toucher à vos fichiers.
- **Voix** : les réponses sont synthétisées localement avec Fun-CosyVoice3 puis lues à voix haute ; le mouvement de la bouche suit le volume sonore. Aucune clé API vocale supplémentaire n'est nécessaire.
- **Apparence** : les modèles Live2D (Cubism 4/5) sont pris en charge ; sans modèle, un personnage de remplacement intégré s'affiche. Une animation squelettique par calques (Spine) est à l'étude.
- **Voix QQ (expérimental)** : le module vocal peut envoyer des messages vocaux à un groupe QQ autorisé, uniquement après votre confirmation personnelle dans une fenêtre locale. Les messages de groupe sont traités comme des données, jamais comme des instructions.

## Feuille de route (prévu, pas encore réalisé)

- [ ] Mode assistant de terminal / d'ordinateur, avec demande d'autorisation explicite pour tout ce qui touche aux fichiers ou exécute des commandes.
- [ ] Conversation vocale façon appel téléphonique (voix en entrée, voix en sortie, interruptible).
- [ ] Un personnage de meilleure qualité, en calques et animé par squelette, aux expressions plus riches.
- [ ] Davantage de langues pour l'interface et la persona.

## Organisation du dépôt

| Dossier | Contenu |
|---|---|
| `desktop/` | Application de bureau Electron + TypeScript : fenêtre du personnage, chat, réglages, barre d'état et raccourcis |
| `claude-lady/` | Module vocal Python : TTS CosyVoice3 local, serveur MCP (utilisable dans Claude Desktop), passerelle vocale QQ et service de passerelle local utilisé par l'application de bureau |

L'application de bureau n'accède au module vocal que par `claude_lady.bridge` : boucle locale uniquement, port et jeton aléatoires à chaque lancement, aucun envoi QQ exposé.

```
Application de bureau (Electron)
 ├─ Chat : Claude Code local ou API Anthropic  ->  {emotion, reply}, diffusé phrase par phrase
 └─ Passerelle ──> claude_lady.bridge (127.0.0.1 + jeton) ──> CosyVoice3 local ──> WAV
Rendu : Live2D / personnage de remplacement + synchro labiale sur le volume + bulles et historique
```

## Branches

| Branche | Contenu | État |
|---|---|---|
| [`main`](https://github.com/feishiwenqiu/ACEM/tree/main) | Présentation et licence | — |
| [`InitialAudio`](https://github.com/feishiwenqiu/ACEM/tree/InitialAudio) | Module vocal initial `claude-lady/` (étiquette `initial-audio-v0.1`) | Instantané figé, plus de commits |
| [`DesktopApp`](https://github.com/feishiwenqiu/ACEM/tree/DesktopApp) | Application de bureau `desktop/` et passerelle vocale | En développement |

Pour l'exécuter ou contribuer, passez sur [`DesktopApp`](https://github.com/feishiwenqiu/ACEM/tree/DesktopApp) et suivez `desktop/README.md` et `claude-lady/README.md`.

## Prérequis

- Windows 11 ; Node 24 ou plus récent (application de bureau) ; Python 3.12 et `uv` (module vocal).
- La synthèse vocale locale peut utiliser un GPU AMD (ROCm) ou tourner sur CPU seul.
- Pour le chat : un Claude Code connecté sur cette machine, ou votre propre clé API Anthropic.

## Confidentialité et sécurité

- La synthèse vocale s'exécute entièrement sur votre machine.
- Lorsque vous discutez, ce que vous saisissez et les derniers échanges sont envoyés à Anthropic pour générer la réponse. L'historique est stocké localement et peut être effacé à tout moment.
- La clé API est chiffrée avec le magasin d'identifiants du système et n'atteint jamais le moteur de rendu ni le dépôt.
- Les modèles, environnements virtuels, fichiers audio générés, configuration locale et l'environnement d'exécution Live2D ne sont pas dans le dépôt ; créez-les ou téléchargez-les localement.

## Composants tiers et licence

- Le code de ce dépôt est sous [licence Apache 2.0](LICENSE).
- La voix utilise [Fun-CosyVoice3](https://github.com/FunAudioLLM/CosyVoice). Les composants commerciaux comme Live2D Cubism Core et les modèles, ou Spine, relèvent de leurs propres licences ; procurez-vous-les vous-même et respectez leurs conditions.
- La voix actuelle est un timbre provisoire, pas une voix officielle d'Anthropic. « Claude Lady » est un personnage fictif original de ce projet, sans lien avec Anthropic.
