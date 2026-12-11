# Presidencia Py Simulator

> **Dificultad: Paraguay.** Te dejaron encargado un ratito nomás.

A mobile-first, real-time crisis management comedy set in a stylized Greater Asunción. You play a fictional president trying to keep the city running while storms, outages, fires, floods and endless meetings pile up, all at the same time.

**Fictional satire. Not affiliated with any government body or institution.** All dialogue, characters' lines and events are invented and labelled as fiction in-game.

Version `0.1.0-alpha`. Fully playable, with placeholder art.

---

## Features

- **One continuous simulation.** Incidents worsen, spread to neighbouring sectors and knock out dependent services (no power → no water → no signal).
- **Seven response fleets:** ANDE, ESSAP, Bomberos, Ambulancia, Municipalidad, Policía and SEN. Units travel, work and return; some incidents need more than one fleet.
- **River and floods:** the Paraguay River rises, storms speed it up, low-lying neighbourhoods flood, and families must be evacuated to shelters with limited space and supplies.
- **Interruptions that never pause the game:** cabinet meetings, urgent calls and requests block your orders while the city keeps running underneath.
- **Discontent and protests:** neglected sectors protest. Tomatoes may land on your screen (tap to clean).
- **Escalating difficulty**, from *Tranquilopa* to *Ñandejára*, and ten end-of-game ranks.
- **Shareable result card:** a downloadable 1080×1920 image (Instagram Story format), plus Web Share where supported.
- Spanish / Jopara interface.

## Play locally

No build step and no dependencies. Any static file server works:

```sh
python3 -m http.server 8080
```

Then open <http://localhost:8080>.

### Controls

| Action | Touch / mouse | Keyboard |
|---|---|---|
| Dispatch a unit | Drag a resource onto an incident, **or** tap the resource then tap the incident | `1`–`7` selects a resource |
| Evacuate families | Drag the 👪 marker onto a shelter ⛺ | — |
| Inspect in person | Drag 🚶 onto a sector (lowers discontent there for a while, fixes nothing) | `C` |
| Sector details / recall units | Tap a sector | — |
| Cancel selection | Tap the resource again | `Esc` |

### URL options

| Parameter | Effect |
|---|---|
| `?seed=123` | Play a reproducible game |
| `?autostart=1` | Skip the title screen |
| `?debug=1` | Developer panel (spawn incidents, force events, adjust river). Debug games don't save a best score. |

## Tests

The tests run in the browser with no dependencies. With the local server running, open:

- <http://localhost:8080/tests/>: full suite (game engine + interface)
- <http://localhost:8080/tests/viewport.html?w=360&h=640>: interface suite in a 360×640 phone viewport

## Project structure

```
index.html
src/
  main.js          entry point
  engine/          simulation (no DOM): state, seeded RNG, fixed-step clock,
                   incidents, units, river & floods, evacuation, interruptions, scoring
  ui/              rendering and Pointer Events input
  data/            all game content and tuning as JSON (texts, incidents, difficulty, ranks)
  styles/          CSS organised with cascade layers
assets/            map and effect artwork
tests/             browser test suites
deploy/            example Nginx configuration
```

Content and balance live in `src/data/*.json`, so texts, incidents, difficulty and ranks can be changed without touching the code.

## Deployment

The game is fully static. Publish only `index.html`, `src/` and `assets/` behind any web server. See `deploy/nginx.example.conf` for a starting configuration.

## Disclaimer

This is a work of fictional satire made for entertainment. It makes no factual claims about real people or institutions, and it is not endorsed by, affiliated with or representative of any government body, public company or official.
