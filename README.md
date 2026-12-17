# todo-hotbar

Mod per Claude Code: un pannello laterale che legge di continuo i TODO del progetto e il work state di [claude-mem](https://github.com/thedotmack/claude-mem), e per ogni voce propone un prompt ottimizzato pronto da usare.

## Cosa fa

- **Fonti**: `TODO`, `TODOS`, `TASKS`, `BACKLOG`, `ROADMAP` (`.md`, `.txt` o senza estensione) nella root, in `docs/` e `.claude/`, letti ogni 4s. Righe `- [ ]`, o elenchi puntati se il file non ha checkbox. Le sezioni "Done/Fatto" sono saltate.
- **claude-mem**: voci `[todo]` e `[doing]` del work state, lette ogni 30s e a fine turno.
- **Tab Selected / Tutti**: Selected mostra solo ciò che riguarda il progetto aperto (file del progetto, voci claude-mem che citano il nome della cartella, voci fissate con 📌).
- **Pulsanti per voce**:
  - **Inserisci**: mette il prompt nella casella.
  - **Esegui**: lo invia.
  - **✨**: lo riscrive con Haiku leggendo il contesto (token solo al click).
  - **⧉ Nuova sessione**: apre una nuova finestra di Terminal.app nel progetto con `claude` e il prompt (solo macOS).
  - **📌**: fissa una voce claude-mem in Selected (salvato per progetto).
  - **✓**: spunta la voce nel file.
- Comando `/todo` per riaprire il pannello; conteggio nella status line.

Il pannello si apre da solo nei terminali larghi almeno 144 colonne; altrimenti usa `/todo`.

## Installazione

Al prompt di una sessione Claude Code nel terminale:

```
/plugin install todo-hotbar --marketplace Maximilione/todo-hotbar
```

Rispondi `y` per aggiungere il marketplace, poi scegli lo scope (user = in ogni sessione).

Da shell:

```
claude plugin install todo-hotbar --marketplace Maximilione/todo-hotbar
```

Nell'app desktop: + accanto al prompt → Plugins → Add marketplace con `Maximilione/todo-hotbar` → Add plugin.

## Sviluppo

```
claude plugin validate .
claude plugin test .
claude --plugin-dir .
```

## Licenza

MIT
